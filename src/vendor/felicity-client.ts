import {
  envelopeSchema,
  parseVendor,
  deviceSchema,
  plantSchema,
  telemetrySchema,
  chartSchema,
} from "./validation.js";
import { DEFAULT_TIME_ZONE, validateTimeZone } from "../config.js";
import { constants, publicEncrypt } from "node:crypto";
import { readFile } from "node:fs/promises";
import type {
  Chart,
  ChartQuery,
  Device,
  Page,
  Plant,
  RequestOptions,
  SessionCache,
  Snapshot,
  SolarClient,
  VendorData,
} from "../domain/types.js";
import { AccessError, ProviderError } from "../lib/errors.js";

import { redact } from "../lib/redact.js";
export interface ClientOptions {
  user?: string | undefined;
  pass?: string | undefined;
  fetcher?: typeof fetch;
  timeZone?: string;
  publicKey?: string;
  sessionCache?: SessionCache | null;
  retryRateLimits?: boolean;
}
export class FelicityClient implements SolarClient {
  publicKey: string | undefined;
  sessionCache: SessionCache | null;
  sessionChecked: boolean;
  retryRateLimits: boolean;
  abortSignal: AbortSignal | null;
  user: string | undefined;
  pass: string | undefined;
  fetcher: typeof fetch;
  timeZone: string;
  token: string | null;
  expiry: number;
  queue: Promise<unknown>;
  last: number;
  inflight = new Map<string, Promise<unknown>>();
  cache = new Map<string, { at: number; value: unknown }>();
  authJob: Promise<void> | null = null;
  constructor({
    user,
    pass,
    fetcher = (...args) => fetch(...args),
    timeZone = DEFAULT_TIME_ZONE,
    publicKey,
    sessionCache = null,
    retryRateLimits = true,
  }: ClientOptions = {}) {
    this.publicKey = publicKey;
    this.sessionCache = sessionCache;
    this.sessionChecked = false;
    this.retryRateLimits = retryRateLimits;
    this.abortSignal = null;
    this.user = user;
    this.pass = pass;
    this.fetcher = fetcher;
    this.timeZone = validateTimeZone(timeZone);
    this.token = null;
    this.expiry = 0;
    this.queue = Promise.resolve();
    this.last = 0;
    this.inflight = new Map();
    this.cache = new Map();
  }
  stamp() {
    return new Date().toLocaleString("sv-SE", { timeZone: this.timeZone });
  }
  async request<T = unknown>(
    endpoint: string,
    body?: unknown,
    { method = "POST", login = false, retry = 0, allowRetry = true }: RequestOptions = {},
  ): Promise<T> {
    const signal = this.abortSignal;
    if (signal?.aborted)
      throw signal.reason || new DOMException("Collection deadline exceeded", "TimeoutError");
    if (!login) await this.authenticate();
    const job = this.queue.then(async () => {
      await new Promise((r) => setTimeout(r, Math.max(0, 700 - (Date.now() - this.last))));
      if (signal?.aborted)
        throw signal.reason || new DOMException("Collection deadline exceeded", "TimeoutError");
      this.last = Date.now();
      const timeout = signal ? null : new AbortController();
      const timer = timeout
        ? setTimeout(
            () => timeout.abort(new DOMException("Provider request timed out", "TimeoutError")),
            30000,
          )
        : null;
      try {
        const response = await this.fetcher("https://shine-api.felicitysolar.com" + endpoint, {
          method,
          headers: {
            "Content-Type": "application/json",
            Node: "INT",
            source: "WEB",
            lang: "en_US",
            ...(!login ? { Authorization: this.token! } : {}),
          },
          ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
          signal: signal || timeout!.signal,
        });
        if (!response.ok) throw new ProviderError(`Felicity HTTP ${response.status}`);
        let envelope: unknown;
        try {
          envelope = await response.json();
        } catch {
          throw new ProviderError("Felicity returned invalid JSON.");
        }
        return parseVendor(envelopeSchema, envelope, "API");
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    });
    this.queue = job.catch(() => {}); // Release serialization; the caller still receives the rejection.
    const result = await job;
    if (result.code !== 200) {
      if (allowRetry && !login && retry === 0 && [401, 403].includes(result.code)) {
        this.token = null;
        this.expiry = 0;
        this.sessionChecked = true;
        await this.sessionCache?.save(null).catch(() => {
          console.warn(JSON.stringify({ event: "vendor_session_save_failed" }));
        });
        return this.request<T>(endpoint, body, { method, retry: 1, allowRetry });
      }
      if (
        allowRetry &&
        this.retryRateLimits &&
        retry < 3 &&
        /frequen|too many/i.test(result.message || "")
      ) {
        await new Promise((r) => setTimeout(r, 3000 * 2 ** retry));
        return this.request<T>(endpoint, body, {
          method,
          login,
          retry: retry + 1,
        });
      }
      // Do not echo vendor messages, which sometimes contain request/auth material.
      throw new ProviderError(
        `Felicity rejected request (${result.code}); check account permissions or session.`,
      );
    }
    return (login ? result.data : redact(result.data)) as T;
  }
  async authenticate() {
    if (this.token && Date.now() < this.expiry) return;
    if (this.authJob) return this.authJob;
    this.authJob = (async () => {
      if (!this.sessionChecked && this.sessionCache) {
        this.sessionChecked = true;
        const saved = await this.sessionCache.load().catch(() => {
          console.warn(JSON.stringify({ event: "vendor_session_load_failed" }));
          return null;
        });
        if (typeof saved?.token === "string" && saved.expiry > Date.now() + 60000) {
          this.token = saved.token;
          this.expiry = saved.expiry;
          return;
        }
      }
      if (!this.user || !this.pass)
        throw new ProviderError(
          "Configure FELICITY_USER and FELICITY_PASS using a secret manager.",
        );
      const key = this.publicKey || (await readFile(new URL("../public-key.pem", import.meta.url)));
      const d: unknown = await this.request(
        "/userlogin",
        {
          userName: this.user,
          password: publicEncrypt(
            { key, padding: constants.RSA_PKCS1_PADDING },
            Buffer.from(this.pass),
          ).toString("base64"),
          version: "1.0",
        },
        { login: true },
      );
      if (!d || typeof d !== "object" || !("token" in d) || typeof d.token !== "string")
        throw new ProviderError("No session returned by Felicity.");
      this.token = d.token;
      this.expiry = Date.now() + 5 * 3600000;
      await this.sessionCache?.save({ token: this.token!, expiry: this.expiry }).catch(() => {
        console.warn(JSON.stringify({ event: "vendor_session_save_failed" }));
      });
    })();
    try {
      await this.authJob;
    } finally {
      this.authJob = null;
    }
  }
  async memo<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
    const old = this.cache.get(key);
    if (old && Date.now() - old.at < ttl) return old.value as T;
    if (this.inflight.has(key)) return this.inflight.get(key)! as Promise<T>;
    const p = fn();
    this.inflight.set(key, p);
    try {
      const value = await p;
      this.cache.set(key, { at: Date.now(), value });
      return value;
    } finally {
      this.inflight.delete(key);
    }
  }
  async pages<T = VendorData>(
    endpoint: string,
    body: Record<string, unknown> = {},
    decode?: (row: unknown) => T,
    requiredFields: readonly string[] = [],
    inventoryKind: "plants" | "devices" | "unknown" = "unknown",
  ): Promise<Page<T>> {
    const all: T[] = [];
    let received = 0;
    for (let pageNum = 1; pageNum <= 100; pageNum++) {
      const d = await this.request<{ dataList?: unknown; total?: unknown }>(endpoint, {
        ...body,
        pageNum,
        pageSize: 100,
      });
      const rows = d?.dataList;
      if (!Array.isArray(rows)) throw new ProviderError("Unexpected Felicity pagination response.");
      received += rows.length;
      let skipped = 0;
      const missing = new Set<string>();
      for (const row of rows as unknown[]) {
        const absent = requiredFields.filter(
          (field) =>
            row == null ||
            typeof row !== "object" ||
            (row as Record<string, unknown>)[field] == null,
        );
        if (absent.length) {
          skipped++;
          absent.forEach((field) => missing.add(field));
          continue;
        }
        all.push(decode ? decode(row) : (row as T));
      }
      if (skipped)
        console.warn(
          JSON.stringify({
            event: "inventory_row_skipped",
            kind: inventoryKind,
            skipped,
            fields: [...missing].sort(),
          }),
        );
      if (rows.length < 100 || (Number(d.total) > 0 && received >= Number(d.total)))
        return { items: all, complete: true };
    }
    return {
      items: all,
      complete: false,
      warning: "Pagination safety limit reached; query a narrower scope.",
    };
  }
  plants() {
    return this.memo("plants", 60000, () =>
      this.pages<Plant>(
        "/plant/list_condition_plant",
        {},
        (row) => parseVendor(plantSchema, row, "plant"),
        ["id"],
        "plants",
      ),
    );
  }
  devices(plantId?: string) {
    return this.memo("devices:" + plantId, 60000, () =>
      this.pages<Device>(
        "/device/list_device_all_type",
        {
          ...(plantId ? { plantId } : {}),
          deviceType: "",
          scope: 0,
        },
        (row) => parseVendor(deviceSchema, row, "device"),
        ["deviceSn", "deviceType"],
        "devices",
      ),
    );
  }
  async plant(id: string) {
    if (!(await this.plants()).items.some((p) => String(p.id) === id))
      throw new AccessError("Plant is not accessible to this account.");
    return this.memo("plant:" + id, 60000, async () =>
      parseVendor(
        plantSchema,
        await this.request("/plant/plantDetails", {
          plantId: id,
          currentDateStr: this.stamp(),
        }),
        "plant",
      ),
    );
  }
  async device(sn: string | undefined) {
    const d = (await this.devices()).items.find((x) => x.deviceSn === sn);
    if (!d) throw new AccessError("Device is not accessible to this account.");
    return d;
  }
  async snapshot(sn: string): Promise<Snapshot> {
    const d = await this.device(sn);
    return this.memo("snapshot:" + sn, 15000, async () => ({
      device: d,
      fetchedAt: new Date().toISOString(),
      snapshot: parseVendor(
        telemetrySchema,
        await this.request("/device/get_device_snapshot", {
          deviceSn: sn,
          deviceType: d.deviceType,
          dateStr: this.stamp(),
        }),
        "snapshot",
      ),
    }));
  }
  async chart({
    plantId,
    deviceSn,
    date,
    period = "hour",
    kind = "power",
    fields = [],
  }: ChartQuery): Promise<Chart> {
    if (plantId) {
      if (!(await this.plants()).items.some((p) => String(p.id) === String(plantId)))
        throw new AccessError("Plant is not accessible to this account.");
    } else await this.device(deviceSn);
    const body = {
      ...(plantId ? { plantId } : { deviceSn }),
      chartScope: plantId ? 1 : 0,
      chartDrawingType: kind === "energy" ? 1 : 0,
      chartType: 1,
      chartScopeType: kind === "soc" ? 3 : kind === "energy" ? 2 : 0,
      timeDimension: period,
      dateStr: date + " 23:59:59",
      field: fields,
    };
    return this.memo("chart:" + JSON.stringify(body), 30000, async () =>
      parseVendor(
        chartSchema,
        await this.request("/storageRealtimeData/chart_storageRealtimeData_mate", body),
        "chart",
      ),
    );
  }
}
