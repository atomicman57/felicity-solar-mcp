import { collectInner } from "./store-collector.js";
import { rpc, dashboard, widget } from "./store-queries.js";
import { routeStore } from "./store-router.js";
import { dates, pack } from "./store-codec.js";
export { pack, unpack } from "./store-codec.js";

import { readConfig } from "../config.js";
import { localDate } from "../lib/dates.js";

import { DurableObject } from "cloudflare:workers";

import type { SessionRecord } from "../storage/client-session.js";
import { makeCloudSessionCache } from "../storage/client-session.js";
import type { DailySummary } from "../domain/analytics.js";
import { analyze } from "../domain/analytics.js";

import { InverterControls } from "../domain/controls.js";

import type { Device, Page, Plant, Plan, Snapshot } from "../domain/types.js";

import type { Env } from "../env.js";
import publicKey from "../public-key.pem";
import { FelicityClient } from "../vendor/felicity-client.js";
/** Versioned JSON state read from existing SQLite rows; narrowed by its owning key/path. */
export type StoredValue = unknown;

// This object is reachable only through the Worker's private binding, never a public URL.
export class SolarStore extends DurableObject<Env> {
  config: ReturnType<typeof readConfig>;
  today() {
    return localDate(new Date(), this.config.timeZone);
  }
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
    this.config = readConfig(env);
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
      timeZone: this.config.timeZone,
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
  enqueue(n = 30, end = this.today(), plant?: string) {
    for (const p of this.plants().items.filter((p) => !plant || String(p.id) === plant))
      for (const d of dates(n, end)) {
        const exists = this.sql
          .exec("SELECT 1 FROM daily WHERE plant=? AND date=?", String(p.id), d)
          .toArray().length;
        if (!exists || d === this.today())
          this.sql.exec(
            "INSERT OR IGNORE INTO pending(plant,date,priority) VALUES(?,?,?)",
            String(p.id),
            d,
            d === this.today() ? 0 : 1,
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
  collectInner = collectInner;
  rpc = rpc;
  dashboard = dashboard;
  widget = widget;
  override fetch(req: Request) {
    return routeStore.call(this, req);
  }
}
