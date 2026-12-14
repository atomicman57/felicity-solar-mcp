import { expect, test } from "vitest";
import { controlSchema, importSchema, rpcSchema } from "../../src/http/store-input.js";
test("private store input rejects malformed control values and unknown RPC methods", () => {
  expect(
    controlSchema.safeParse({
      action: "setChargingCurrent",
      args: { deviceSn: "demo", setting: "max_charging_current", value: { private: "hidden" } },
    }).success,
  ).toBe(false);
  expect(
    controlSchema.safeParse({
      action: "confirmChange",
      args: {
        changeId: "33333333-3333-4333-8333-333333333333",
        deviceSn: "demo",
        setting: "x",
        before: 1,
        value: 2,
        confirmed: false,
      },
    }).success,
  ).toBe(false);
  expect(rpcSchema.safeParse({ method: "arbitraryHardwareWrite", args: [] }).success).toBe(false);
  expect(
    importSchema.safeParse({ plantId: "demo", days: [{ date: "2026-02-30", samples: [] }] })
      .success,
  ).toBe(false);
});

test("old exports accept missing and null observations while preserving zero and false", async () => {
  const { default: archive } = await import("../fixtures/old-export.json", {
    with: { type: "json" },
  });
  const parsed = importSchema.parse(archive);
  for (const sample of parsed.days[0]!.samples.slice(0, 2)) {
    expect(sample).toMatchObject({ pv: null, grid: null, load: null, soc: null, gridOn: null });
  }
  expect(parsed.days[0]!.samples[2]).toMatchObject({
    pv: 0,
    grid: 0,
    load: 0,
    soc: 0,
    gridOn: false,
  });
  expect(() =>
    importSchema.parse({
      ...archive,
      days: [{ date: "2024-02-29", samples: [{ ...archive.days[0]!.samples[0], pv: "bad" }] }],
    }),
  ).toThrow();
});
