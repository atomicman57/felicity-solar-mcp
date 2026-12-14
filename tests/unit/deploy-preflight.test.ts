import { describe, expect, test } from "vitest";
import { checkNoUtilitySecret, listWorkerSecrets } from "../../scripts/deploy-preflight.js";
describe("deploy preflight (no real Wrangler calls)", () => {
  test("allows a configured Worker secret by name only", () => {
    expect(() =>
      checkNoUtilitySecret({
        listSecrets: () => [{ name: "FELICITY_NO_UTILITY_DAYS", type: "secret_text" }],
      }),
    ).not.toThrow();
  });
  test("blocks absent secrets with operator recovery instructions", () => {
    expect(() => checkNoUtilitySecret({ listSecrets: () => [] })).toThrow(
      "wrangler secret bulk --config wrangler.local.jsonc",
    );
  });
  test.each([null, {}, [{ name: 1 }], "not json"])("blocks malformed output: %j", (output) => {
    expect(() => checkNoUtilitySecret({ listSecrets: () => output })).toThrow("deployment blocked");
  });
  test("list failures do not expose diagnostics", () => {
    expect(() =>
      checkNoUtilitySecret({
        listSecrets: () => {
          throw new Error("private-provider-response");
        },
      }),
    ).toThrow("Cannot verify Worker secret names");
  });
});

test("deployment wrapper enforces the explicit flag and gates subprocesses offline", async () => {
  const { execFileSync } = await import("node:child_process");
  expect(() =>
    execFileSync("python3", ["tests/scripts/test_deploy_cloud.py"], {
      stdio: "pipe",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    }),
  ).not.toThrow();
});

test("Wrangler names are requested as JSON and parsed before validation", () => {
  checkNoUtilitySecret({
    listSecrets: () =>
      listWorkerSecrets((args) => {
        expect(args).toEqual([
          "node_modules/wrangler/bin/wrangler.js",
          "secret",
          "list",
          "--format",
          "json",
          "--config",
          "wrangler.local.jsonc",
        ]);
        return JSON.stringify([{ name: "FELICITY_NO_UTILITY_DAYS" }]);
      }),
  });
  expect(() =>
    checkNoUtilitySecret({
      listSecrets: () => listWorkerSecrets(() => "private malformed output"),
    }),
  ).toThrow("Cannot verify Worker secret names");
});
