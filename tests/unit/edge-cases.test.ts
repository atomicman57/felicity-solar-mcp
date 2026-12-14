import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, test } from "vitest";
import { summarize, analyze } from "../../src/domain/analytics.js";
import type { Device, Sample, SolarClient, SettingsSnapshot } from "../../src/domain/types.js";
import { createServer } from "../../src/tools/server.js";
import { fake } from "../helpers/fakes.js";

test("missing optional energy readings are skipped while zero remains a reading", () => {
  const samples = [0, 5].map((minute) =>
    fake<Sample>({
      date: "2026-11-02",
      time: "00:00",
      minute,
      pv: 0,
      grid: null,
      load: 0,
      soc: 50,
      gridOn: false,
    }),
  );
  const day = summarize("2026-11-02", samples, undefined);
  expect(day.chargeKwh).toBe(0);
  expect(day.dischargeKwh).toBe(0);
  expect(day.loadKwh).toBe(0);
  const weeks = analyze([day]).weeks;
  expect(weeks[0]?.pvKwh).toBe(0);
  expect(analyze([{ ...day, pvKwh: undefined } as unknown as typeof day]).weeks[0]?.pvKwh).toBe(0);
  expect(JSON.stringify({ day, weeks })).not.toContain("NaN");
});
test("configured charging limits add numeric values, and string limits remain incomplete", async () => {
  let limits: (number | string)[] = [60, 20];
  const devices = fake<Device[]>([
    { deviceSn: "a", deviceType: "OG" },
    { deviceSn: "b", deviceType: "OG" },
  ]);
  const c = fake<SolarClient>({ devices: async () => ({ items: devices }) });
  const server = createServer(c, {
    get_inverter_settings: async ({ deviceSn }) =>
      fake<SettingsSnapshot>({
        settings: [{ key: "max_charging_current", current: limits[deviceSn === "a" ? 0 : 1] }],
      }),
  });
  const client = new Client({ name: "edge-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  try {
    const call = async () => {
      const result = await client.callTool({
        name: "get_battery_charging",
        arguments: { plantId: "fixture" },
      });
      const content = result.content as { text: string }[];
      return JSON.parse(content[0]!.text) as { totalConfiguredChargingAmps: number | null };
    };
    expect((await call()).totalConfiguredChargingAmps).toBe(80);
    limits = ["60", "20"];
    expect((await call()).totalConfiguredChargingAmps).toBeNull();
  } finally {
    await client.close();
    await server.close();
  }
});
