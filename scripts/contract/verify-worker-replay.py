#!/usr/bin/env python3
"""Verify the committed replay against the pinned JavaScript base, offline.

Does not record or replace fixtures. Requires npm ci in the current checkout.
Wrangler is used only to bundle (--dry-run); Miniflare intercepts vendor traffic.
"""
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
BASE = "0b289840365365df9d8cb5afdd6becf06d92b669"


def main():
    env = {**os.environ, "WRANGLER_SEND_METRICS": "false"}
    env.pop("RECORD_LEGACY_WORKER", None)
    with tempfile.TemporaryDirectory(prefix="solar-replay-") as directory:
        work = Path(directory)
        archive = subprocess.run(["git", "archive", BASE], cwd=ROOT, check=True, stdout=subprocess.PIPE).stdout
        subprocess.run(["tar", "-x", "-C", str(work)], input=archive, check=True)
        (work / "node_modules").symlink_to(ROOT / "node_modules", target_is_directory=True)
        bundle = work / "bundle"
        subprocess.run([
            "node", str(ROOT / "node_modules/wrangler/bin/wrangler.js"),
            "deploy", "--dry-run", "--outdir", str(bundle), "--config", "wrangler.jsonc",
        ], cwd=work, env=env, check=True)
        env.update(SKIP_WORKER_BUILD="1", LEGACY_WORKER_BUNDLE=str(bundle))
        subprocess.run([
            "node", "node_modules/vitest/vitest.mjs", "run", "tests/contract/legacy-worker.test.ts",
        ], cwd=ROOT, env=env, check=True)
    print(f"Worker replay matches JavaScript base {BASE}.")


if __name__ == "__main__":
    main()
