import assert from "node:assert/strict";
import { test } from "vitest";
import { batteryRuntime } from "../../src/domain/battery-runtime.js";
import type { Device, Snapshot } from "../../src/domain/types.js";
import { fake } from "../helpers/fakes.js";
const now = new Date("2026-10-13T00:00:00Z");
const devices = fake<Device[]>([
  { id: "a", deviceSn: "i1", deviceType: "OG", alias: "Lights" },
  { id: "b", deviceSn: "i2", deviceType: "OG", alias: "AC" },
  { deviceSn: "b1", deviceType: "BP", parentId: "a", deviceModel: "FLA48500" },
  { deviceSn: "b2", deviceType: "BP", parentId: "b", deviceModel: "FLA48500" },
]);
const snap = (sn: string, soc: number | null, load: number | null, time = "2026-10-13 01:00:00") =>
  fake<Snapshot>({
    device: { deviceSn: sn },
    snapshot: { emsSoc: soc, acTotalOutActPower: load, dataTimeStr: time },
  });
test("Separate batteries use their own charge and load; first bank reserve limits backup", () => {
  const r = batteryRuntime(devices, [snap("i2", 80, 3000), snap("i1", 60, 1000)], now);
  assert.ok(Math.abs(r.banks[0]!.hours! - 13.275) < 1e-9);
  assert.ok(Math.abs(r.banks[1]!.hours! - 5.925) < 1e-9);
  assert.ok(Math.abs(r.hours! - 5.925) < 1e-9);
  assert.equal(r.reservePercent, 1);
});
test("Missing, stale, unknown capacity and invalid data never produce optimistic runtime", () => {
  for (const snaps of [
    [snap("i1", 60, 1000)],
    [snap("i1", 60, 1000), snap("i2", 80, 3000, "2026-10-13 00:30:00")],
    [snap("i1", 101, 1000), snap("i2", 80, 3000)],
    [snap("i1", 60, -1), snap("i2", 80, 3000)],
  ])
    assert.equal(batteryRuntime(devices, snaps, now).hours, null);
  assert.equal(
    batteryRuntime(
      devices.map((d) => (d.deviceType === "BP" ? { ...d, deviceModel: "UNKNOWN" } : d)),
      [snap("i1", 60, 1000), snap("i2", 80, 3000)],
      now,
    ).hours,
    null,
  );
});
test("Reserve and zero load have explicit states instead of infinity", () => {
  let r = batteryRuntime(devices, [snap("i1", 1, 1000), snap("i2", 80, 3000)], now);
  assert.equal(r.hours, 0);
  assert.equal(r.status, "reserve");
  r = batteryRuntime(devices, [snap("i1", 60, 0), snap("i2", 80, 0)], now);
  assert.equal(r.hours, null);
  assert.equal(r.status, "idle");
});
