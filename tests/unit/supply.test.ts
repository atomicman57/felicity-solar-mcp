import assert from "node:assert/strict";
import { test } from "vitest";
import { supplySummary } from "../../cloud/public/supply.js";
const now = new Date("2026-10-25T11:02:00Z");
const fixture = (): {
  current: {
    live: boolean;
    observedAt: string;
    pv: number | null;
    grid: number;
    sourceCoverage?: { pv: boolean; grid: boolean };
  };
  days: { date: string; pvKwh: number; samples: unknown[] }[];
  batteryCharge: { banks: { chargingWatts: number | null; chargingAmps: number | null }[] };
} => ({
  current: { live: true, observedAt: "2026-10-25T11:00:00Z", pv: 5400, grid: 1600 },
  days: [
    {
      date: "2026-10-25",
      pvKwh: 20,
      samples: [
        { minute: 715, grid: 6000 },
        { minute: 720, grid: 3000 },
        { minute: 725, grid: 9000 },
      ],
    },
  ],
  batteryCharge: {
    banks: [
      { chargingAmps: 50, chargingWatts: 2500 },
      { chargingAmps: 0, chargingWatts: null },
    ],
  },
});
test("Supply combines kW separately from recorded kWh and caps today at elapsed time", () => {
  const s = supplySummary(fixture(), now);
  assert.equal(s.totalKw, 7);
  assert.equal(s.solarKwh, 20);
  assert.equal(s.gridKwh, 0.6);
  assert.equal(s.totalKwh, 20.6);
  assert.equal(s.batteryKw, 2.5);
});
test("Missing sources, stale readings and incomplete batteries never masquerade as totals", () => {
  const d = fixture();
  d.current.sourceCoverage = { pv: false, grid: true };
  assert.equal(supplySummary(d, now).totalKw, null);
  d.current.observedAt = "2026-10-24T00:00:00Z";
  assert.equal(supplySummary(d, now).gridKw, null);
  d.days = [];
  assert.equal(supplySummary(d, now).totalKwh, null);
  d.batteryCharge.banks[1]!.chargingAmps = null;
  assert.equal(supplySummary(d, now).batteryKw, null);
});
