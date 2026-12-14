import assert from "node:assert/strict";
import { test } from "vitest";
import { batteryCharge } from "../../src/domain/battery-charge.js";
import type { Device, Snapshot } from "../../src/domain/types.js";
import { fake } from "../helpers/fakes.js";
const now = new Date("2026-10-13T11:00:00Z");
const devices = fake<Device[]>([
  { deviceSn: "b1", deviceType: "BP", deviceModel: "FLA48500" },
  { deviceSn: "b2", deviceType: "BP", deviceModel: "FLA48500" },
]);
const snap = (
  sn: string,
  soc: number | null,
  power: number,
  state = 1,
  time = "2026-10-13 12:00:00",
) =>
  fake<Snapshot & { snapshot: NonNullable<Snapshot["snapshot"]> }>({
    device: { deviceSn: sn },
    snapshot: { dataTimeStr: time, battSoc: soc, bmsPower: power, bmsChargingState: state },
  });
test("Full time uses the slowest battery, each pack SOC and measured positive charging power", () => {
  const r = batteryCharge(devices, [snap("b2", 90, 2500), snap("b1", 50, 2500)], now);
  assert.ok(Math.abs(r.hours! - 5 / 0.9) < 1e-9);
  assert.equal(r.status, "charging");
  assert.equal(r.banks[1]!.hours, 1 / 0.9);
});
test("Discharge, zero rate and inconsistent charging state do not generate a full-time estimate", () => {
  for (const [power, state] of [
    [-2000, 1],
    [0, 1],
    [2000, 2],
  ]) {
    const r = batteryCharge(devices, [snap("b1", 50, power!, state!), snap("b2", 90, 2500)], now);
    assert.equal(r.hours, null);
    assert.equal(r.status, "partial");
  }
});
test("Full batteries need no charging; stale, missing or invalid inputs remain unknown", () => {
  assert.equal(
    batteryCharge(devices, [snap("b1", 100, 0, 2), snap("b2", 100, 0, 2)], now).hours,
    0,
  );
  for (const snapshots of [
    [snap("b1", 50, 2500)],
    [snap("b1", 50, 2500), snap("b2", 50, 2500, 1, "2026-10-13 11:30:00")],
    [snap("b1", 101, 2500), snap("b2", 50, 2500)],
  ]) {
    const r = batteryCharge(devices, snapshots, now);
    assert.equal(r.hours, null);
    assert.equal(r.status, "unavailable");
  }
});
test("Charging amps and BMS limits are per battery; totals require complete fresh readings", () => {
  const a = snap("b1", 50, 2500),
    b = snap("b2", 60, 2000);
  Object.assign(a.snapshot, { battCurr: "50", battVolt: "50", BMSLCCurr: "200" });
  Object.assign(b.snapshot, { battCurr: "40", battVolt: "50", bmslccurr: "180" });
  let r = batteryCharge(devices, [b, a], now);
  assert.equal(r.totalChargingAmps, 90);
  assert.equal(r.totalMaxChargingAmps, 380);
  assert.equal(r.banks[0]!.chargingAmps, 50);
  delete b.snapshot.battCurr;
  r = batteryCharge(devices, [a, b], now);
  assert.equal(r.totalChargingAmps, null);
  assert.equal(r.banks[0]!.chargingAmps, 50);
  b.snapshot.dataTimeStr = "2026-10-13 10:00:00";
  r = batteryCharge(devices, [a, b], now);
  assert.equal(r.totalMaxChargingAmps, null);
});
