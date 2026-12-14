import type { DailySummary } from "../domain/analytics.js";
import { analyze, summarizeHistory } from "../domain/analytics.js";
import { generatorRuleVersion } from "../domain/generator.js";
import type { SolarClient } from "../domain/types.js";
import type { Env } from "../env.js";
import type { StoredValue } from "../storage/solar-store.js";
const store = (env: Env) => env.SOLAR_STORE.get(env.SOLAR_STORE.idFromName("owner"));
export function internal(env: Env, path: string, body?: unknown) {
  return store(env).fetch(
    new Request("https://solar.internal" + path, {
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    }),
  );
}
export async function readInternal(env: Env, path: string, body?: unknown): Promise<StoredValue> {
  const r = await internal(env, path, body),
    d = (await r.json()) as StoredValue;
  if (!r.ok) throw new Error(d.error || "Cloud data is unavailable.");
  return d;
}
// Rebuild dashboard source estimates from archived samples at the HTTP boundary.
// This also supports responses from a store still serving an older analysis schema.
export async function readDashboard(env: Env, search: string) {
  const data = await readInternal(env, "/dashboard" + search);
  if (data.days.every((day: DailySummary) => day.generatorRuleVersion === generatorRuleVersion))
    return data;
  const previousDate = new Date(Date.parse(data.range.start + "T12:00:00Z") - 86400000)
    .toISOString()
    .slice(0, 10);
  const previous = await readInternal(
    env,
    "/dashboard?" +
      new URLSearchParams({ plant: data.plant.id, start: previousDate, end: previousDate }),
  );
  const days = summarizeHistory([...previous.days, ...data.days], new Date(), {
    plantId: data.plant.id,
  }).slice(previous.days.length);
  const { weeks, heatmap, best, lowest } = analyze(days);
  return { ...data, days, weeks, heatmap, best, lowest };
}
export function clientProxy(env: Env): SolarClient {
  const c = {
    timeZone: "Africa/Lagos",
    stamp: () => new Date().toLocaleString("sv-SE", { timeZone: "Africa/Lagos" }),
  };
  for (const method of ["plants", "plant", "devices", "device", "snapshot", "chart", "request"])
    Object.assign(c, {
      [method]: (...args: unknown[]) => readInternal(env, "/rpc", { method, args }),
    });
  return c as SolarClient;
}
