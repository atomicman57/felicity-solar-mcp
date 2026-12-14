import { describe, expect, test, vi } from "vitest";
import { getNoUtilityDays, readConfig } from "../../src/config.js";
import { summarize } from "../../src/domain/analytics.js";
describe("private correction config", () => {
  test("empty configuration, surrounding spaces and leap days", () => {
    expect([...getNoUtilityDays("")]).toEqual([]);
    expect([...getNoUtilityDays("  plant-demo:2024-02-29 , second:2026-10-21 ")]).toEqual([
      "plant-demo:2024-02-29",
      "second:2026-10-21",
    ]);
  });
  test("rejects malformed entries with one value-free warning, cached by raw input", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const raw = "private-demo:2026-02-30,missing-colon, ,white space:2026-01-01,ok:2026-01-01";
      const days = getNoUtilityDays(raw);
      expect([...days]).toEqual(["ok:2026-01-01"]);
      expect(getNoUtilityDays(raw)).toBe(days);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(warn.mock.calls[0]![0])).toEqual({
        event: "invalid_no_utility_days",
        rejectedCount: 4,
        positions: [1, 2, 3, 4],
      });
      expect(warn.mock.calls.flat().join()).not.toContain("private-demo");
      expect(getNoUtilityDays("changed:2026-01-01")).not.toBe(days);
    } finally {
      warn.mockRestore();
    }
  });
  test("Worker bindings and Node env use the same validated config without global env reads", () => {
    const config = readConfig({
      FELICITY_NO_UTILITY_DAYS: "demo:2026-10-20",
      FELICITY_TIMEZONE: "Africa/Lagos",
    });
    expect(config.noUtilityDays.has("demo:2026-10-20")).toBe(true);
    expect(
      summarize(
        "2026-10-20",
        [
          {
            date: "2026-10-20",
            time: "00:00",
            minute: 0,
            pv: 0,
            grid: 100,
            load: 600,
            soc: 50,
            gridOn: true,
          },
        ],
        null,
        new Date("2026-10-22T12:00:00Z"),
        { ...config, plantId: "demo" },
      ).gridHours,
    ).toBe(0);
    expect(() => readConfig({ FELICITY_TIMEZONE: "invalid" })).toThrow("FELICITY_TIMEZONE");
    expect(() => readConfig({ FELICITY_MCP_PORT: "0" })).toThrow("FELICITY_MCP_PORT");
  });
});

test("unset exceptions warn once without values; empty explicitly configures no exceptions", async () => {
  vi.resetModules();
  const { readConfig: freshConfig } = await import("../../src/config.js");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(freshConfig({}).exceptionsConfigured).toBe(false);
    expect(freshConfig({}).noUtilityDays.size).toBe(0);
    expect(freshConfig({ FELICITY_NO_UTILITY_DAYS: "" }).exceptionsConfigured).toBe(true);
    expect(freshConfig({ FELICITY_NO_UTILITY_DAYS: "" }).noUtilityDays.size).toBe(0);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ event: "no_utility_days_unset" })]]);
  } finally {
    warn.mockRestore();
  }
});
