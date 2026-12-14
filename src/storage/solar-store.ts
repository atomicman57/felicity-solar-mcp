import { DurableObject } from "cloudflare:workers";
import { supplySummary } from "../../cloud/public/supply.js";
import type { SessionRecord } from "../auth/client-session.js";
import { makeCloudSessionCache } from "../auth/client-session.js";
import type { DailySummary } from "../domain/analytics.js";
import {
  analyze,
  normalize,
  normalizeLiveSnapshots,
  summarize,
  summarizeHistory,
} from "../domain/analytics.js";
import { batteryCharge } from "../domain/battery-charge.js";
import { batteryRuntime } from "../domain/battery-runtime.js";
import { InverterControls, readSettings } from "../domain/controls.js";
import { gridTiming } from "../domain/grid-timing.js";
import { historyDates } from "../domain/history-range.js";
import type {
  ChartQuery,
  ConfirmArgs,
  Device,
  HistoryRecord,
  Page,
  Plant,
  Plan,
  RequestOptions,
  Snapshot,
} from "../domain/types.js";
import { widgetLoads } from "../domain/widget-loads.js";
import type { Env } from "../env.js";
import publicKey from "../public-key.pem";
import { FelicityClient } from "../services/client.js";
/** Versioned JSON state read from existing SQLite rows; narrowed by its owning key/path. */
export type StoredValue = unknown;

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
const dates = (n: number, end = today()) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(end + "T12:00:00Z") - (n - i - 1) * 86400000).toISOString().slice(0, 10),
  );
const json = (d: unknown, status = 200) =>
  Response.json(d, { status, headers: { "Cache-Control": "no-store" } });
export async function pack(d: unknown) {
  return new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(d)]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
}
export async function unpack(d: ArrayBuffer): Promise<HistoryRecord> {
  const value: unknown = JSON.parse(
    await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream("gzip"))).text(),
  );
  return value as HistoryRecord;
}

// This object is reachable only through the Worker's private binding, never a public URL.
export class SolarStore extends DurableObject<Env> {
  sql: SqlStorage;
  client: FelicityClient;
  collectorClient: FelicityClient;
  controls: InverterControls;
  analysisCache = new Map<
    string,
    { revision: unknown; at: number; result: ReturnType<typeof analyze> }
  >();
  collectJob: Promise<{ ok: boolean; budgetLimited?: boolean }> | null = null;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS daily (plant TEXT, date TEXT, data BLOB NOT NULL, PRIMARY KEY(plant,date))",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS telemetry (device TEXT, observed TEXT, fetched TEXT, data BLOB NOT NULL, PRIMARY KEY(device,observed))",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS pending (plant TEXT, date TEXT, priority INTEGER, attempts INTEGER DEFAULT 0, PRIMARY KEY(plant,date))",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS login_limits (key TEXT PRIMARY KEY, window INTEGER, count INTEGER)",
    );
    const sessionCache = makeCloudSessionCache(
      env,
      (k) => this.get<SessionRecord | null>(k),
      (k, v) => this.put(k, v),
    );
    const options = {
      user: env.FELICITY_USER,
      pass: env.FELICITY_PASS,
      publicKey,
      timeZone: "Africa/Lagos",
      sessionCache,
    };
    this.client = new FelicityClient(options);
    this.collectorClient = new FelicityClient({ ...options, retryRateLimits: false });
    this.seedClientInventory();
    this.controls = new InverterControls(this.client, {
      get: (k) => this.get<Plan | null>(k),
      put: (k, v) => this.put(k, v),
    });
    this.analysisCache = new Map();
  }
  seedClientInventory() {
    if (!this.get<number>("inventoryAt") || Date.now() - this.get<number>("inventoryAt") >= 3600000)
      return;
    const at = Date.now();
    for (const client of [this.client, this.collectorClient]) {
      client.cache.set("plants", { at, value: this.plants() });
      client.cache.set("devices:undefined", { at, value: this.devices() });
    }
  }
  get<T = unknown>(k: string, fallback: T = null as T): T {
    const r = this.sql.exec("SELECT value FROM state WHERE key=?", k).toArray()[0];
    return r ? (JSON.parse(r.value as string) as T) : fallback;
  }
  put(k: string, v: unknown) {
    this.sql.exec(
      "INSERT INTO state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE state.value!=excluded.value",
      k,
      JSON.stringify(v),
    );
  }
  async saveDay(plant: string, day: DailySummary) {
    this.sql.exec(
      "INSERT OR REPLACE INTO daily VALUES(?,?,?)",
      String(plant),
      day.date,
      await pack(day),
    );
    this.put("dailyRevision", Date.now());
  }
  plants(): Page<Plant> {
    return this.get("plants", { items: [], complete: true });
  }
  devices(): Page<Device> {
    return this.get("devices", { items: [], complete: true });
  }
  enqueue(n = 30, end = today(), plant?: string) {
    for (const p of this.plants().items.filter((p) => !plant || String(p.id) === plant))
      for (const d of dates(n, end)) {
        const exists = this.sql
          .exec("SELECT 1 FROM daily WHERE plant=? AND date=?", String(p.id), d)
          .toArray().length;
        if (!exists || d === today())
          this.sql.exec(
            "INSERT OR IGNORE INTO pending(plant,date,priority) VALUES(?,?,?)",
            String(p.id),
            d,
            d === today() ? 0 : 1,
          );
      }
  }
  async saveSnapshot(v: Snapshot) {
    const x = v.snapshot,
      observed = x?.dataTimeStr || v.fetchedAt;
    this.put("snapshot:" + v.device.deviceSn, v);
    this.sql.exec(
      "INSERT OR IGNORE INTO telemetry VALUES(?,?,?,?)",
      v.device.deviceSn,
      observed,
      v.fetchedAt,
      await pack(v),
    );
  }
  async collect() {
    if (this.collectJob) return this.collectJob;
    this.collectJob = this.collectInner();
    try {
      return await this.collectJob;
    } finally {
      this.collectJob = null;
    }
  }
  async collectInner() {
    const started = Date.now();
    const budget = new AbortController();
    const timer = setTimeout(
      () => budget.abort(new DOMException("Collection deadline exceeded", "TimeoutError")),
      18000,
    );
    this.collectorClient.abortSignal = budget.signal;
    const client = this.collectorClient;
    let snapshotSuccesses = 0,
      snapshotFailures = 0;
    const snapshotFailureKinds: Record<string, number> = {};
    this.seedClientInventory();
    try {
      // Refresh inventory hourly. All device types are kept, including complete battery fields.
      if (
        !this.get<number>("inventoryAt") ||
        Date.now() - this.get<number>("inventoryAt") > 3600000
      ) {
        this.put("plants", await client.plants());
        this.put("devices", await client.devices());
        this.put("inventoryAt", Date.now());
        this.enqueue(30);
        this.seedClientInventory();
      }
      const snapshots = [];
      const fleet = this.devices().items;
      const offset = this.get("collectorOffset", 0) % Math.max(1, fleet.length);
      const ordered = [...fleet.slice(offset), ...fleet.slice(0, offset)];
      let attempted = 0;
      for (const d of ordered) {
        if (budget.signal.aborted) break;
        attempted++;
        try {
          const v = await client.snapshot(d.deviceSn);
          await this.saveSnapshot(v);
          snapshotSuccesses++;
          snapshots.push(v);
        } catch (error) {
          snapshotFailures++;
          const kind = ["TypeError", "TimeoutError", "AbortError"].includes(
            error instanceof Error ? error.name : "Error",
          )
            ? (error as Error).name
            : "Error";
          snapshotFailureKinds[kind] = (snapshotFailureKinds[kind] || 0) + 1;
          snapshots.push({ device: d, snapshot: null });
        }
      }
      this.put("collectorOffset", (offset + attempted) % Math.max(1, fleet.length));
      for (const p of this.plants().items) {
        const id = String(p.id);
        const list = snapshots
          .filter((x) => String(x.device.plantId) === id && x.device.deviceType === "OG")
          .map((x) => x.snapshot);
        const previous = this.get<ReturnType<typeof normalizeLiveSnapshots> | null>(
          "current:" + id,
        );
        const v = normalizeLiveSnapshots(list) ?? (previous ? { ...previous, gridOn: null } : null);
        this.put("current:" + id, v);
        const timing = this.get<{ lastGridAt?: string; gridOnSince?: string | null }>(
          "timing:" + id,
          {},
        );
        if (v?.gridOn === true) {
          if (previous?.gridOn !== true) timing.gridOnSince = v.observedAt;
          timing.lastGridAt = v.observedAt;
        }
        this.put("timing:" + id, timing);
      }
      if (
        !this.get<number>("dailyRefresh") ||
        Date.now() - this.get<number>("dailyRefresh") >= 300000
      ) {
        this.enqueue(1);
        this.put("dailyRefresh", Date.now());
      }
      // One historical day per invocation stays within Workers subrequest budgets.
      const job = this.sql
        .exec<{ plant: string; date: string; priority: number; attempts: number }>(
          "SELECT * FROM pending ORDER BY attempts,priority,date LIMIT 1",
        )
        .toArray()[0];
      if (job && !budget.signal.aborted && Date.now() - started < 12000) {
        try {
          const power = await client.chart({
              plantId: job.plant,
              date: job.date,
            }),
            soc = await client.chart({
              plantId: job.plant,
              date: job.date,
              kind: "soc",
            }),
            volts = [];
          for (const d of this.devices().items.filter(
            (d) => String(d.plantId) === job.plant && d.deviceType === "OG",
          ))
            volts.push(
              await client.chart({
                deviceSn: d.deviceSn,
                date: job.date,
                fields: ["acRInVolt", "devTempMin"],
              }),
            );
          await this.saveDay(
            job.plant,
            summarize(job.date, normalize(job.date, power, soc, volts), power.pvOutputKwh),
          );
          this.sql.exec("DELETE FROM pending WHERE plant=? AND date=?", job.plant, job.date);
        } catch {
          this.sql.exec(
            "UPDATE pending SET attempts=attempts+1 WHERE plant=? AND date=?",
            job.plant,
            job.date,
          );
        }
      }
      this.put("lastSync", new Date().toISOString());
      this.put(
        "error",
        snapshotFailures || budget.signal.aborted
          ? "Some readings were not refreshed; cached measurements are retained."
          : null,
      );
      return { ok: true, budgetLimited: budget.signal.aborted };
    } catch {
      this.put(
        "error",
        "Cloud collection failed. Check the configured solar login and provider availability.",
      );
      return { ok: false };
    } finally {
      clearTimeout(timer);
      this.put("collectorStats", {
        at: new Date().toISOString(),
        durationMs: Date.now() - started,
        budgetLimited: budget.signal.aborted,
        snapshotSuccesses,
        snapshotFailures,
        snapshotFailureKinds,
      });
      client.abortSignal = null;
    }
  }
  async rpc(method: string, args: StoredValue[]) {
    if (method === "plants") return this.plants();
    if (method === "devices")
      return {
        ...this.devices(),
        items: this.devices().items.filter((d) => !args[0] || String(d.plantId) === args[0]),
      };
    if (method === "snapshot") {
      const v = this.get<Snapshot | null>("snapshot:" + args[0]);
      if (v && Date.now() - Date.parse(v.fetchedAt!) < 90000) return v;
      const fresh = await this.client.snapshot(args[0] as string);
      await this.saveSnapshot(fresh);
      return fresh;
    }
    if (method === "plant") {
      const id = args[0] as string;
      if (!this.plants().items.some((p) => String(p.id) === id))
        throw new Error("Plant is not accessible to this account.");
      return this.client.plant(id);
    }
    if (method === "chart") return this.client.chart(args[0] as ChartQuery);
    if (method === "device") return this.client.device(args[0] as string);
    if (method === "request") {
      const path = new URL(args[0] as string, "https://shine-api.felicitysolar.com").pathname;
      const allowed = [
        "/storageRealtimeData/display",
        "/storageRealtimeData/list_storageRealtimeData_new",
        "/device/device_warring_list",
        "/device/warring/group",
        "/device/get_energy_flow2",
      ];
      if (!allowed.includes(path)) throw new Error("Read endpoint is not supported.");
      return this.client.request(args[0] as string, args[1], args[2] as RequestOptions);
    }
    throw new Error("Unknown read method.");
  }
  async dashboard(plant: string, n = 30, end = today()) {
    const p = this.plants().items.find((p) => String(p.id) === plant);
    if (!p) throw new Error("Select an accessible plant.");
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
      const days = summarizeHistory(records, new Date(), { plantId: plant }).slice(1);
      const predictionDays = [];
      for (const row of this.sql
        .exec("SELECT data FROM daily WHERE plant=? ORDER BY date DESC LIMIT 90", plant)
        .toArray()) {
        const stored = await unpack(row.data as ArrayBuffer);
        if (stored)
          predictionDays.push(
            summarize(stored.date, stored.samples || [], stored.pvKwh, new Date(), {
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
      timing = this.get<{ lastGridAt?: string; gridOnSince?: string | null }>(
        "timing:" + plant,
        {},
      );
    const devices = this.devices().items.filter((d) => String(d.plantId) === plant);
    const loads = widgetLoads(
      devices,
      devices.map((device) => this.get<Snapshot | null>("snapshot:" + device.deviceSn)),
    );
    let latestSamples = days.flatMap((d) => d.samples ?? []);
    if (end !== today()) {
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
  async widget(plant: string) {
    const d = await this.dashboard(plant, 30),
      day = d.days.find((x) => x.date === today()),
      v = d.current;
    const loads = widgetLoads(
      d.devices,
      d.devices.map((device) => this.get<Snapshot | null>("snapshot:" + device.deviceSn)),
    );
    return {
      ...loads,
      supply: supplySummary(d),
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
  async fetch(req: Request) {
    const u = new URL(req.url);
    try {
      if (u.pathname === "/collect" && req.method === "POST") return json(await this.collect());
      if (u.pathname === "/control" && req.method === "POST") {
        const { action, args } = (await req.json()) as { action: string; args: ConfirmArgs };
        if (action === "read") return json(await readSettings(this.client, args.deviceSn));
        if (action === "prepare") return json(await this.controls.prepare(args));
        if (action === "setChargingCurrent")
          return json(await this.controls.setChargingCurrent(args));
        if (action === "confirmChange") return json(await this.controls.confirmChange(args));
        if (action === "review") return json(this.controls.review(args.changeId));
        if (action === "apply") return json(await this.controls.apply(args.changeId));
        if (action === "status") return json(await this.controls.status(args.changeId));
        return json({ error: "Unknown control action" }, 400);
      }
      if (u.pathname === "/rpc" && req.method === "POST") {
        const b = (await req.json()) as { method: string; args?: unknown[] };
        return json(await this.rpc(b.method, b.args || []));
      }
      if (u.pathname === "/limit" && req.method === "POST") {
        const { key } = (await req.json()) as { key: string },
          window = Math.floor(Date.now() / 60000),
          row = this.sql
            .exec<{ key: string; window: number; count: number }>(
              "SELECT * FROM login_limits WHERE key=?",
              key,
            )
            .toArray()[0],
          count = row?.window === window ? row.count + 1 : 1;
        this.sql.exec("INSERT OR REPLACE INTO login_limits VALUES(?,?,?)", key, window, count);
        this.sql.exec("DELETE FROM login_limits WHERE window<?", window - 5);
        return json({ allowed: count <= 5 });
      }
      const plant = u.searchParams.get("plant") || String(this.plants().items[0]?.id || "");
      const _days = Math.max(1, Math.min(180, Number(u.searchParams.get("days")) || 30));
      if (u.pathname === "/status") {
        const pending = this.sql.exec("SELECT COUNT(*) AS count FROM pending").toArray()[0]!
            .count as number,
          completed = this.sql.exec("SELECT COUNT(*) AS count FROM daily").toArray()[0]!
            .count as number;
        return json({
          connected: true,
          cloud: true,
          plants: this.plants().items.map((p) => ({
            id: String(p.id),
            name: p.plantName,
          })),
          sync: {
            running: pending > 0,
            completed,
            total: pending + completed,
            error: this.get("error"),
            lastSync: this.get<string>("lastSync"),
            collector: this.get("collectorStats"),
          },
        });
      }
      if (u.pathname === "/sync" && req.method === "POST") {
        const b = (await req.json()) as {
          days?: number;
          start?: string;
          end?: string;
          plant?: string;
        };
        const requested = historyDates({ ...b, days: Number(b.days) || 30 }, today());
        if (b.plant && !this.plants().items.some((p) => String(p.id) === b.plant))
          throw new Error("Select an accessible plant.");
        this.enqueue(requested.length, requested.at(-1), b.plant);
        return json({ started: true });
      }
      if (u.pathname === "/import" && req.method === "POST") {
        const b = (await req.json()) as {
          plantId: string;
          days: (HistoryRecord & { samples: import("../domain/types.js").Sample[] })[];
        };
        if (!this.plants().items.some((p) => String(p.id) === b.plantId))
          throw new Error("Plant is not accessible.");
        if (!Array.isArray(b.days) || b.days.length > 180)
          throw new Error("Import up to180 daily records per request.");
        for (const day of b.days) {
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
            !Array.isArray(day.samples) ||
            day.samples.length > 300
          )
            throw new Error("Invalid daily record.");
          await this.saveDay(b.plantId, summarize(day.date, day.samples, day.pvKwh));
          this.sql.exec("DELETE FROM pending WHERE plant=? AND date=?", b.plantId, day.date);
        }
        return json({ imported: b.days.length });
      }
      if (u.pathname === "/widget") return json(await this.widget(plant));
      if (u.pathname === "/dashboard") {
        const requested = historyDates(
          {
            days: Number(u.searchParams.get("days")) || 30,
            ...(u.searchParams.has("start")
              ? { start: u.searchParams.get("start"), end: u.searchParams.get("end") }
              : {}),
          },
          today(),
        );
        return json(await this.dashboard(plant, requested.length, requested.at(-1)));
      }
      if (u.pathname === "/patterns") {
        const start = u.searchParams.get("start"),
          end = u.searchParams.get("end"),
          n = Math.round((Date.parse(end!) - Date.parse(start!)) / 86400000) + 1;
        if (!Number.isFinite(n) || n < 1 || n > 31) throw new Error("Request 1–31 days.");
        const d = await this.dashboard(plant, n, end!);
        if (u.searchParams.get("samples") !== "true")
          for (const day of d.days) delete (day as { samples?: unknown }).samples;
        return json({
          ...d,
          warning:
            "Cloud history uses stored provider charts. Missing reports and pending imports are unknown; predictions are probabilities.",
        });
      }
      if (u.pathname === "/day") {
        const date = u.searchParams.get("date") || today();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid date.");
        const d = (await this.dashboard(plant, 1, date)).days[0];
        if (u.searchParams.get("samples") !== "true") delete (d as { samples?: unknown }).samples;
        return json(d);
      }
      return json({ error: "Not found" }, 404);
    } catch {
      return json(
        {
          error: "Request failed. Check accessible plant/device IDs and provider availability.",
        },
        400,
      );
    }
  }
}
