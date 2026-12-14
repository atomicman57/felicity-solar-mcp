import assert from "node:assert/strict";
import { test } from "vitest";

import type { SolarStore } from "../../src/storage/solar-store.js";
type Dashboard = Awaited<ReturnType<SolarStore["dashboard"]>>;
import { cloudFixture, origin } from "../helpers/cloud.js";

test("collection, date ranges and imported generator history", { timeout: 120000 }, async () => {
  const f = await cloudFixture();
  const { call, ownerCookie } = f;
  try {
    const dashboard = (await (
      await call("/api/dashboard", { headers: { Cookie: ownerCookie } })
    ).json()) as Dashboard;
    assert.equal(dashboard.plant.name, "Example house");
    assert.equal(dashboard.current!.gridOn, true);
    assert.equal(dashboard.inverterLoads[0]!.loadWatts, 200);
    assert.equal(dashboard.batteryRuntime.status, "unavailable");
    assert.equal(dashboard.batteryRuntime.hours, null);
    assert.equal(dashboard.batteryCharge.status, "unavailable");
    assert.equal(dashboard.batteryCharge.charging, false);
    const custom = (await (
      await call("/api/dashboard?start=2024-02-28&end=2024-03-01", {
        headers: { Cookie: ownerCookie },
      })
    ).json()) as Dashboard;
    assert.equal(custom.range.start, "2024-02-28");
    assert.equal(custom.range.end, "2024-03-01");
    assert.equal(custom.days.length, 3);
    const importedGenerator = await call("/api/import", {
      method: "POST",
      headers: { Cookie: ownerCookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        plantId: "test-plant",
        days: [
          {
            date: "2024-02-29",
            samples: [
              {
                date: "2024-02-29",
                time: "06:40",
                minute: 400,
                gridOn: false,
                load: 0,
                pv: 0,
                grid: 0,
                soc: 4,
              },
              {
                date: "2024-02-29",
                time: "06:45",
                minute: 405,
                gridOn: null,
                load: 0,
                pv: 0,
                grid: 0,
                soc: 3,
              },
              {
                date: "2024-02-29",
                time: "06:50",
                minute: 410,
                gridOn: false,
                load: 0,
                pv: 0,
                grid: 0,
                soc: 3,
              },
              {
                date: "2024-02-29",
                time: "06:55",
                minute: 415,
                gridOn: true,
                load: 1500,
                pv: 0,
                grid: 1000,
                soc: 3,
              },
              {
                date: "2024-02-29",
                time: "12:00",
                minute: 720,
                gridOn: true,
                load: 1500,
                pv: 500,
                charge: 300,
                grid: 1000,
                soc: 30,
              },
            ],
          },
        ],
      }),
    });
    assert.equal(importedGenerator.status, 200);
    const generatorDay = (await (
      await call("/api/dashboard?start=2024-02-29&end=2024-02-29", {
        headers: { Cookie: ownerCookie },
      })
    ).json()) as Dashboard;
    assert.equal(generatorDay.days[0]!.generatorHours, 15 / 60);
    assert.equal(generatorDay.days[0]!.generatorInferredHours, 5 / 60);
    assert.deepEqual(generatorDay.days[0]!.generatorWindows, [
      { start: 400, end: 415, inferredMinutes: 5 },
    ]);
    assert.equal(generatorDay.days[0]!.samples![1]!.generatorOn, true);
    assert.equal(generatorDay.days[0]!.samples![1]!.generatorInferred, true);
    const reversed = await call("/api/dashboard?start=2024-03-01&end=2024-02-28", {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(reversed.status, 400);
  } finally {
    await f.dispose();
  }
});
