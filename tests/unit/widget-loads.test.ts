import assert from "node:assert/strict";
import { test } from "vitest";
import type { Device, VendorData } from "../../src/domain/types.js";
import { widgetLoads } from "../../src/domain/widget-loads.js";
import { fake } from "../helpers/fakes.js";
const now = new Date("2026-10-12T12:10:00Z");
const devices = fake<Device[]>([
  { deviceType: "OG", deviceSn: "a", alias: "Light inverter" },
  { deviceType: "OG", deviceSn: "b", alias: "AC inverter" },
  { deviceType: "BP", deviceSn: "battery", alias: "Battery" },
]);
const row = (sn: string, watts: VendorData, stamp = "2026-10-12 13:05:00") => ({
  device: { deviceSn: sn, deviceType: "OG", deviceModel: "Fixture" },
  snapshot: { dataTimeStr: stamp, acTotalOutActPower: watts },
});

test("Reports each inverter, matches reordered snapshots, excludes batteries and sums only complete load", () => {
  const result = widgetLoads(
    devices,
    [row("b", "1475"), row("battery", "9000"), row("a", "2491")],
    now,
  );
  assert.equal(result.loadWatts, 3966);
  assert.deepEqual(
    result.inverterLoads.map((x) => [x.id, x.loadWatts]),
    [
      ["a", 2491],
      ["b", 1475],
    ],
  );
});
test("A missing or stale inverter is unknown, and cannot produce an understated total", () => {
  for (const snapshots of [
    [row("a", "100")],
    [row("a", "100"), row("b", "200", "2026-10-12 12:00:00")],
  ]) {
    const result = widgetLoads(devices, snapshots, now);
    assert.equal(result.loadWatts, null);
    assert.equal(result.inverterLoads[1]!.loadWatts, null);
    assert.equal(result.inverterLoads[0]!.loadWatts, 100);
  }
});
test("Zero is a real load; empty, malformed, future and negative readings are unknown", () => {
  assert.equal(widgetLoads(devices, [row("a", "0"), row("b", 0)], now).loadWatts, 0);
  for (const rowB of [
    row("b", ""),
    row("b", "oops"),
    row("b", -20),
    row("b", 200, "2026-10-12 13:30:00"),
  ]) {
    assert.equal(widgetLoads(devices, [row("a", 100), rowB], now).loadWatts, null);
  }
});

test("Null and undefined snapshot slots are ignored before matching devices", () => {
  const result = widgetLoads(devices, [null, undefined, row("a", 100), row("b", 200)], now);
  assert.equal(result.loadWatts, 300);
});
