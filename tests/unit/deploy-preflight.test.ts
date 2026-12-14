import { describe, expect, test, vi } from "vitest";
import { checkNoUtilitySecret } from "../../scripts/deploy-preflight.js";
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
  test("only the explicit opt-out bypasses verification", () => {
    const listSecrets = vi.fn(() => []);
    checkNoUtilitySecret({ none: "1", listSecrets });
    expect(listSecrets).not.toHaveBeenCalled();
    expect(() => checkNoUtilitySecret({ none: "true", listSecrets })).toThrow("Deployment blocked");
  });
});
