import assert from "node:assert/strict";
import { test } from "vitest";
import { gridTiming } from "../src/domain/grid-timing.js";
import type { VendorData } from "../src/domain/types.js";
const point = (time: string, gridOn: boolean | null): VendorData => ({
  observedAt: "2026-10-12T" + time + ":00+01:00",
  gridOn,
});
test("onset starts after confirmed off; last seen on remains available during outage", () => {
  const history = [point("10:00", false), point("10:05", true), point("10:10", true)];
  assert.equal(gridTiming(history, point("10:12", true)).onSince, point("10:05", true).observedAt);
  const off = gridTiming(history, point("10:15", false));
  assert.equal(off.onSince, null);
  assert.equal(off.lastSeenOnAt, point("10:10", true).observedAt);
});
test("telemetry gap prevents claiming continuous grid supply", () => {
  assert.equal(
    gridTiming([point("10:00", true)], point("11:00", true)).onSince,
    point("11:00", true).observedAt,
  );
});
test("persisted live onset survives restart but does not bridge a new outage", () => {
  const previous = {
    ...point("10:10", true),
    onSince: point("09:00", true).observedAt,
    lastSeenOnAt: point("10:10", true).observedAt,
  };
  assert.equal(gridTiming([], point("10:15", true), previous).onSince, previous.onSince);
  assert.equal(
    gridTiming([point("10:12", false)], point("10:15", true), previous).onSince,
    point("10:15", true).observedAt,
  );
});
