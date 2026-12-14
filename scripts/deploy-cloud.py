#!/usr/bin/env python3
"""Deploy using the central credential store and an explicit exception preflight."""
import argparse
import importlib.util
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent.parent


def load_credentials():
    helper = Path(os.environ.get(
        "AGENT_CREDENTIAL_HELPER",
        str(Path.home() / "Documents/Agents/credentials/credential_store.py"),
    ))
    spec = importlib.util.spec_from_file_location("store", helper)
    if spec is None or spec.loader is None:
        raise SystemExit("Cannot load central credential helper")
    store = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(store)
    credentials = store.read_document("cloudflare-deploy")
    if not credentials.get("apiKey") or not credentials.get("email"):
        raise SystemExit("Cloudflare deployment credential is incomplete")
    return credentials


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--no-exceptions", action="store_true",
                        help="explicitly bypass the exception-secret check for this deployment")
    args = parser.parse_args(argv)
    credentials = load_credentials()
    env = os.environ.copy()
    env.pop("CLOUDFLARE_API_TOKEN", None)
    env["CLOUDFLARE_API_KEY"] = credentials["apiKey"]
    env["CLOUDFLARE_EMAIL"] = credentials["email"]
    if args.no_exceptions:
        print("BYPASS: --no-exceptions disables the private exception-secret preflight for THIS deployment.", flush=True)
    else:
        preflight = subprocess.run(
            ["node", "--import", "tsx", "scripts/deploy-preflight.ts"], cwd=ROOT, env=env,
        )
        if preflight.returncode:
            return preflight.returncode
    build = subprocess.run(["npm", "run", "build:browser"], cwd=ROOT, env=env)
    if build.returncode:
        return build.returncode
    result = subprocess.run(
        ["node", "node_modules/wrangler/bin/wrangler.js", "deploy", "--config", "wrangler.local.jsonc"],
        cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    output = result.stdout
    for value in (credentials["apiKey"], credentials["email"]):
        output = output.replace(value, "[redacted]")
    print(output[-6500:])
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
