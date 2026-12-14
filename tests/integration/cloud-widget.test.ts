import type { SolarStore } from "../../src/storage/solar-store.js";
import assert from "node:assert/strict";
import { test } from "vitest";

import { cloudFixture } from "../helpers/cloud.js";

test("native callback widget scope and measured supply response", { timeout: 120000 }, async () => {
  const f = await cloudFixture();
  const { call, tokenFor } = f;
  try {
    const widget = await tokenFor(
      ["widget:read", "offline_access"],
      "com.example.felicitysolar://oauth/callback",
    );
    const w = await call("/api/widget", {
      headers: { Authorization: "Bearer " + widget.access_token },
    });
    assert.equal(w.status, 200);
    const widgetData = (await w.json()) as Awaited<ReturnType<SolarStore["widget"]>>;
    assert.ok(widgetData.supply);
    assert.equal(widgetData.supply.solarKw, 0.5);
    assert.equal(widgetData.supply.gridKw, 0.1);
    assert.equal(widgetData.supply.totalKw, 0.6);
    assert.equal(widgetData.gridOn, true);
    assert.equal(widgetData.loadWatts, 200);
    assert.equal(widgetData.batteryRuntime.status, "unavailable");
    assert.equal(widgetData.batteryRuntime.reservePercent, 1);
    assert.equal(widgetData.batteryCharge.status, "unavailable");
    assert.equal(widgetData.inverterLoads.length, 1);
    assert.equal(widgetData.inverterLoads[0]!.loadWatts, 200);
    assert.equal(
      (
        await call("/mcp", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + widget.access_token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/list",
          }),
        })
      ).status,
      403,
    );
  } finally {
    await f.dispose();
  }
});
