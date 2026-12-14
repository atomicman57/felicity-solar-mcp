import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ValidationError } from "../src/lib/errors.js";

export interface PreflightOptions {
  listSecrets: () => unknown;
}
/** Secret names only. Never read values or echo Wrangler diagnostics. Fail closed. */
export function checkNoUtilitySecret({ listSecrets }: PreflightOptions): void {
  let secrets: unknown;
  try {
    secrets = listSecrets();
  } catch {
    throw new ValidationError(
      "Cannot verify Worker secret names. Check Wrangler authentication and wrangler.local.jsonc, then retry.",
    );
  }
  if (
    !Array.isArray(secrets) ||
    !secrets.every(
      (s: unknown) =>
        s !== null && typeof s === "object" && "name" in s && typeof s.name === "string",
    )
  )
    throw new ValidationError("Unexpected Wrangler secret list response; deployment blocked.");
  if (!secrets.some((s: { name: string }) => s.name === "FELICITY_NO_UTILITY_DAYS"))
    throw new ValidationError(
      "Deployment blocked: set FELICITY_NO_UTILITY_DAYS as a Worker SECRET with wrangler secret bulk --config wrangler.local.jsonc using the same secret-manager path as Felicity credentials. Do not use wrangler.jsonc vars or dashboard vars. If this plant has no exceptions, run python3 scripts/deploy-cloud.py --no-exceptions for this deployment.",
    );
}

export function listWorkerSecrets(
  run: (args: string[]) => string = (args) =>
    execFileSync(process.execPath, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
): unknown {
  return JSON.parse(
    run([
      "node_modules/wrangler/bin/wrangler.js",
      "secret",
      "list",
      "--format",
      "json",
      "--config",
      "wrangler.local.jsonc",
    ]),
  ) as unknown;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    checkNoUtilitySecret({
      listSecrets: listWorkerSecrets,
    });
  } catch (error) {
    console.error(
      error instanceof ValidationError
        ? error.message
        : "Secret preflight failed; deployment blocked.",
    );
    process.exitCode = 1;
  }
}
