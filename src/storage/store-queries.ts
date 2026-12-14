import { parseInput } from "../lib/validation.js";
import {
  chartQuerySchema,
  requestOptionsSchema,
  stringArgSchema,
  deviceArgSchema,
} from "../http/store-input.js";
import { READ_METHODS } from "../domain/types.js";

import { ValidationError } from "../lib/errors.js";

import { supplySummary } from "../domain/supply.js";

import {
  analyze,
  normalizeLiveSnapshots,
  summarize,
  summarizeHistory,
} from "../domain/analytics.js";
import { batteryCharge } from "../domain/battery-charge.js";
import { batteryRuntime } from "../domain/battery-runtime.js";

import { gridTiming } from "../domain/grid-timing.js";

import type { Snapshot } from "../domain/types.js";
import { widgetLoads } from "../domain/widget-loads.js";

import type { SolarStore, StoredValue } from "./solar-store.js";
import { dates, unpack } from "./store-codec.js";

export async function rpc(this: SolarStore, method: string, args: StoredValue[]) {
  if (!READ_METHODS.some((name) => name === method))
    throw new ValidationError("Unknown read method.");
  if (method === "plants") return this.plants();
  if (method === "devices")
    return {
      ...this.devices(),
      items: this.devices().items.filter((d) => !args[0] || String(d.plantId) === args[0]),
    };
  if (method === "snapshot") {
    const v = this.get<Snapshot | null>("snapshot:" + args[0]);
    if (v && Date.now() - Date.parse(v.fetchedAt!) < 90000) return v;
    const fresh = await this.client.snapshot(parseInput(stringArgSchema, args[0]));
    await this.saveSnapshot(fresh);
    return fresh;
  }
  if (method === "plant") {
    const id = parseInput(stringArgSchema, args[0]);
    if (!this.plants().items.some((p) => String(p.id) === id))
      throw new ValidationError("Plant is not accessible to this account.");
    return this.client.plant(id);
  }
  if (method === "chart") return this.client.chart(parseInput(chartQuerySchema, args[0]));
  if (method === "device") return this.client.device(parseInput(deviceArgSchema, args[0]));
  if (method === "request") {
    const path = new URL(
      parseInput(stringArgSchema, args[0]),
      "https://shine-api.felicitysolar.com",
    ).pathname;
    const allowed = [
      "/storageRealtimeData/display",
      "/storageRealtimeData/list_storageRealtimeData_new",
      "/device/device_warring_list",
      "/device/warring/group",
      "/device/get_energy_flow2",
    ];
    if (!allowed.includes(path)) throw new ValidationError("Read endpoint is not supported.");
    return this.client.request(
      parseInput(stringArgSchema, args[0]),
      args[1],
      args[2] === undefined ? undefined : parseInput(requestOptionsSchema, args[2]),
    );
  }
  throw new ValidationError("Unknown read method.");
}

export async function dashboard(this: SolarStore, plant: string, n = 30, end = this.today()) {
  const p = this.plants().items.find((p) => String(p.id) === plant);
  if (!p) throw new ValidationError("Select an accessible plant.");
  const key = "generator-solar-bracketed-v2:" + plant + ":" + n + ":" + end,
    revision = this.get("dailyRevision"),
    cached = this.analysisCache.get(key);
  let result;
  if (cached && cached.revision === revision && Date.now() - cached.at < 300000)
    result = cached.result;
  else {
    const records = [];
    for (const date of dates(n + 1, end)) {
      const row = this.sql
        .exec("SELECT data FROM daily WHERE plant=? AND date=?", plant, date)
        .toArray()[0];
      const stored = row ? await unpack(row.data as ArrayBuffer) : null;
      records.push({ date, samples: stored?.samples || [], pvKwh: stored?.pvKwh });
    }
    const days = summarizeHistory(records, new Date(), { ...this.config, plantId: plant }).slice(1);
    const predictionDays = [];
    for (const row of this.sql
      .exec("SELECT data FROM daily WHERE plant=? ORDER BY date DESC LIMIT 90", plant)
      .toArray()) {
      const stored = await unpack(row.data as ArrayBuffer);
      if (stored)
        predictionDays.push(
          summarize(stored.date, stored.samples || [], stored.pvKwh, new Date(), {
            ...this.config,
            plantId: plant,
          }),
        );
    }
    result = analyze(days, new Date(), predictionDays);
    this.analysisCache.set(key, { revision, at: Date.now(), result });
    if (this.analysisCache.size > 4)
      this.analysisCache.delete(this.analysisCache.keys().next().value!);
  }
  const days = result.days.map((d) => ({ ...d }));
  const current = this.get<ReturnType<typeof normalizeLiveSnapshots> | null>("current:" + plant),
    timing = this.get<{ lastGridAt?: string; gridOnSince?: string | null }>("timing:" + plant, {});
  const devices = this.devices().items.filter((d) => String(d.plantId) === plant);
  const loads = widgetLoads(
    devices,
    devices.map((device) => this.get<Snapshot | null>("snapshot:" + device.deviceSn)),
  );
  let latestSamples = days.flatMap((d) => d.samples ?? []);
  if (end !== this.today()) {
    latestSamples = [];
    for (const row of this.sql
      .exec("SELECT data FROM daily WHERE plant=? ORDER BY date DESC LIMIT 30", plant)
      .toArray()) {
      const record = await unpack(row.data as ArrayBuffer);
      latestSamples = record?.samples ?? [];
      if (latestSamples.some((s) => s.gridOn === true)) break;
    }
  }
  const historicalTiming = gridTiming(latestSamples, current);
  const lastGridAt = timing.lastGridAt ?? historicalTiming.lastSeenOnAt;
  const gridOnSince = timing.gridOnSince ?? historicalTiming.onSince;
  return {
    batteryCharge: batteryCharge(
      devices,
      devices.map((device) => this.get<Snapshot | null>("snapshot:" + device.deviceSn)),
    ),
    batteryRuntime: batteryRuntime(
      devices,
      devices.map((device) => this.get<Snapshot | null>("snapshot:" + device.deviceSn)),
    ),
    inverterLoads: loads.inverterLoads,
    lastGridAt,
    plant: { id: plant, name: p.plantName },
    updated: this.get<string>("lastSync"),
    devices: this.devices().items.filter((d) => String(d.plantId) === plant),
    ...result,
    days,
    current: current
      ? { ...current, ...timing, lastGridAt, gridOnSince, load: loads.loadWatts }
      : null,
    range: {
      days: n,
      start: days[0]?.date,
      end,
      observedDays: days.filter((d) => d.gridKnownHours > 0).length,
    },
    liveCheckedAt: this.get<string>("lastSync") ? Date.parse(this.get<string>("lastSync")) : null,
  };
}

export async function widget(this: SolarStore, plant: string) {
  const d = await this.dashboard(plant, 30),
    day = d.days.find((x) => x.date === this.today()),
    v = d.current;
  const loads = widgetLoads(
    d.devices,
    d.devices.map((device) => this.get<Snapshot | null>("snapshot:" + device.deviceSn)),
  );
  return {
    ...loads,
    supply: supplySummary(d, new Date(), this.config.timeZone),
    batteryRuntime: d.batteryRuntime,
    batteryCharge: d.batteryCharge,
    plant: d.plant.name,
    updated: d.updated,
    gridOn: v?.gridOn ?? null,
    gridVoltage: v?.voltage ?? null,
    battery: v?.soc ?? null,
    pvWatts: v?.pv ?? null,
    todayKwh: day?.pvKwh ?? null,
    gridHours: day?.gridKnownHours ? day.gridHours : null,
    nextWindow: d.next?.at ?? null,
    probability: d.next?.probability ?? null,
    observedAt: v?.observedAt ?? null,
    gridOnSince: v?.gridOnSince ?? null,
    lastGridAt: v?.lastGridAt ?? null,
    daily: d.days.slice(-7).map((x) => ({
      date: x.date,
      hours: x.gridKnownHours ? x.gridHours : null,
      observed: x.gridKnownHours,
    })),
  };
}
