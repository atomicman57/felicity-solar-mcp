import { describe, expect, test } from "vitest";
import { commandReceiptsSchema, envelopeSchema, parseVendor } from "../../src/vendor/validation.js";
import { readSettings } from "../../src/vendor/settings.js";
import { InverterControls } from "../../src/domain/controls.js";
import type { Plan, SolarClient } from "../../src/domain/types.js";
import { fake } from "../helpers/fakes.js";
import { mcpError } from "../../src/tools/errors.js";
import { ValidationError } from "../../src/lib/errors.js";

describe("vendor boundaries", () => {
  test.each([null, {}, { code: "200" }, { code: 200, message: { private: "hidden" } }])(
    "rejects malformed envelopes without echoing input",
    (input) => {
      expect(() => parseVendor(envelopeSchema, input, "API")).toThrow(
        "Unexpected Felicity API response.",
      );
    },
  );
  test.each([null, [], [null], [{}], [{ id: { private: "hidden" } }], [{ id: "" }]])(
    "rejects malformed command receipts",
    (input) => {
      expect(() => parseVendor(commandReceiptsSchema, input, "command receipt")).toThrow(
        "Unexpected Felicity command receipt response.",
      );
    },
  );
  test("malformed settings cannot authorize a write", async () => {
    let writes = 0;
    const client = fake<SolarClient>({
      device: async () => ({ deviceType: "OG" }),
      request: async (path: string) => {
        if (path.includes("create_setting_command")) {
          writes++;
          return [{ id: 1 }];
        }
        return {
          mapping: { fieldName: "f" },
          compressMetadataList: [{ f: { private: "hidden" } }],
        };
      },
    });
    const records = new Map<string, Plan>();
    const controls = new InverterControls(client, {
      get: (key) => records.get(key) ?? null,
      put: (key, value) => {
        if (value && typeof value === "object") records.set(key, value);
      },
    });
    await expect(
      controls.prepare({ deviceSn: "demo", setting: "max_charging_current", value: 50 }),
    ).rejects.toThrow("Unexpected Felicity");
    expect(writes).toBe(0);
    await expect(readSettings(client, "demo")).rejects.toThrow("Unexpected Felicity");
  });
  test("unexpected MCP errors are generic; typed validation messages remain useful", () => {
    expect(JSON.stringify(mcpError(new Error("private-value")))).not.toContain("private-value");
    expect(JSON.stringify(mcpError(new ValidationError("Choose a listed option.")))).toContain(
      "Choose a listed option.",
    );
  });
});
