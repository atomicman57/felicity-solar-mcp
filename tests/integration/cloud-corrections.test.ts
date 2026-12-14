import { expect, test } from "vitest";
import { cloudFixture, origin } from "../helpers/cloud.js";
test("Worker binding corrections flow through import and historical queries", async () => {
  const f = await cloudFixture({ FELICITY_NO_UTILITY_DAYS: "test-plant:2024-02-29" });
  try {
    expect(await (await f.call("/health")).json()).toMatchObject({ exceptionsConfigured: true });
    const imported = await f.call("/api/import", {
      method: "POST",
      headers: { Cookie: f.ownerCookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        plantId: "test-plant",
        days: [
          {
            date: "2024-02-29",
            samples: [
              {
                date: "2024-02-29",
                time: "12:00",
                minute: 720,
                gridOn: true,
                load: 700,
                pv: 500,
                grid: 1000,
                soc: 60,
                charge: 200,
              },
            ],
          },
        ],
      }),
    });
    expect(imported.status).toBe(200);
    const response = await f.call("/api/dashboard?start=2024-02-29&end=2024-02-29", {
      headers: { Cookie: f.ownerCookie },
    });
    const data = (await response.json()) as {
      days: {
        gridHours: number;
        sourceNote: string | null;
        samples: { rawGrid: number; gridOn: boolean }[];
      }[];
    };
    expect(data.days[0]?.gridHours).toBe(0);
    expect(data.days[0]?.sourceNote).toContain("Owner confirmed");
    expect(data.days[0]?.samples[0]?.rawGrid).toBe(1000);
    expect(data.days[0]?.samples[0]?.gridOn).toBe(false);
  } finally {
    await f.dispose();
  }
});

test("older exported samples survive the authenticated import and storage path", async () => {
  const { default: archive } = await import("../fixtures/old-export.json", {
    with: { type: "json" },
  });
  const f = await cloudFixture({ FELICITY_NO_UTILITY_DAYS: "" });
  try {
    expect(await (await f.call("/health")).json()).toMatchObject({ exceptionsConfigured: true });
    const response = await f.call("/api/import", {
      method: "POST",
      headers: { Cookie: f.ownerCookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(archive),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ imported: 1 });
    const dashboard = await f.call("/api/dashboard?start=2024-02-29&end=2024-02-29", {
      headers: { Cookie: f.ownerCookie },
    });
    expect(dashboard.status).toBe(200);
    const data = (await dashboard.json()) as { days: { samples: unknown[] }[] };
    expect(data.days[0]?.samples).toHaveLength(3);
    expect(data.days[0]?.samples[0]).toMatchObject({
      pv: null,
      grid: null,
      load: null,
      soc: null,
      gridOn: null,
    });
  } finally {
    await f.dispose();
  }
});
