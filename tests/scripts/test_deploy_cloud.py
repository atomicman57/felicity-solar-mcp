"""Offline wrapper tests: no credential store or Wrangler execution."""
import contextlib
import importlib.util
import io
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("deploy_cloud", ROOT / "scripts/deploy-cloud.py")
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.credentials = patch.object(deploy, "load_credentials", return_value={
            "apiKey": "synthetic-key", "email": "synthetic-account",
        })
        self.credentials.start()
        self.addCleanup(self.credentials.stop)

    def test_preflight_failure_blocks_build_and_deploy_even_with_legacy_env(self):
        with patch.dict(os.environ, {"FELICITY_NO_UTILITY_DAYS_NONE": "1"}), patch.object(
            deploy.subprocess, "run", return_value=SimpleNamespace(returncode=1),
        ) as run:
            self.assertEqual(deploy.main([]), 1)
            self.assertEqual(run.call_count, 1)
            self.assertIn("scripts/deploy-preflight.ts", run.call_args.args[0])
            self.assertEqual(run.call_args.kwargs["cwd"], ROOT)

    def test_explicit_bypass_is_loud_and_redacts_output(self):
        output = io.StringIO()
        with patch.object(deploy.subprocess, "run", side_effect=[
            SimpleNamespace(returncode=0),
            SimpleNamespace(returncode=0, stdout="synthetic-key synthetic-account"),
        ]) as run, contextlib.redirect_stdout(output):
            self.assertEqual(deploy.main(["--no-exceptions"]), 0)
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args_list[0].args[0], ["npm", "run", "build:browser"])
            self.assertIn("deploy", run.call_args.args[0])
        self.assertIn("BYPASS: --no-exceptions", output.getvalue())
        self.assertNotIn("synthetic-key", output.getvalue())
        self.assertNotIn("synthetic-account", output.getvalue())

    def test_abbreviated_bypass_is_rejected_before_credentials_or_commands(self):
        with patch.object(deploy, "load_credentials") as credentials, patch.object(
            deploy.subprocess, "run",
        ) as run, contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as error:
                deploy.main(["--no-except"])
            self.assertEqual(error.exception.code, 2)
            credentials.assert_not_called()
            run.assert_not_called()

    def test_build_failure_blocks_deploy(self):
        with patch.object(deploy.subprocess, "run", side_effect=[
            SimpleNamespace(returncode=0), SimpleNamespace(returncode=2),
        ]) as run:
            self.assertEqual(deploy.main([]), 2)
            self.assertEqual(run.call_count, 2)

    def test_success_runs_preflight_build_deploy_in_order(self):
        with patch.object(deploy.subprocess, "run", side_effect=[
            SimpleNamespace(returncode=0), SimpleNamespace(returncode=0),
            SimpleNamespace(returncode=0, stdout="ok"),
        ]) as run, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(deploy.main([]), 0)
            self.assertEqual(run.call_count, 3)
            for call in run.call_args_list:
                self.assertEqual(call.kwargs["cwd"], ROOT)
                self.assertNotIn("CLOUDFLARE_API_TOKEN", call.kwargs["env"])


if __name__ == "__main__":
    unittest.main()
