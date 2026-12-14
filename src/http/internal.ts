import { readJson } from "./read-json.js";
import { readConfig } from "../config.js";
import type { DailySummary } from "../domain/analytics.js";
import { analyze, summarizeHistory } from "../domain/analytics.js";
import { generatorRuleVersion } from "../domain/generator.js";
import { READ_METHODS } from "../domain/types.js";
import type { SolarClient } from "../domain/types.js";
import type { Env } from "../env.js";
import type { SolarStore } from "../storage/solar-store.js";
type Dashboard = Awaited<ReturnType<SolarStore["dashboard"]>>;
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
export async function readInternal<T = unknown>(
  env: Env,
  path: string,
  body?: unknown,
): Promise<T> {
  return readJson<T>(await internal(env, path, body), "Cloud data is unavailable.");
}
// Rebuild dashboard source estimates from archived samples at the HTTP boundary.
// This also supports responses from a store still serving an older analysis schema.
export async function readDashboard(env: Env, search: string) {
  const data = await readInternal<Dashboard>(env, "/dashboard" + search);
  if (data.days.every((day: DailySummary) => day.generatorRuleVersion === generatorRuleVersion))
    return data;
  const previousDate = new Date(Date.parse(data.range.start! + "T12:00:00Z") - 86400000)
    .toISOString()
    .slice(0, 10);
  const previous = await readInternal<Dashboard>(
    env,
    "/dashboard?" +
      new URLSearchParams({ plant: data.plant.id, start: previousDate, end: previousDate }),
  );
  const days = summarizeHistory([...previous.days, ...data.days], new Date(), {
    ...readConfig(env),
    plantId: data.plant.id,
  }).slice(previous.days.length);
  const { weeks, heatmap, best, lowest } = analyze(days);
  return { ...data, days, weeks, heatmap, best, lowest };
}
export function clientProxy(env: Env): SolarClient {
  const { timeZone } = readConfig(env);
  const c = {
    timeZone,
    stamp: () => new Date().toLocaleString("sv-SE", { timeZone }),
  };
  for (const method of READ_METHODS)
    Object.assign(c, {
      [method]: (...args: unknown[]) => readInternal(env, "/rpc", { method, args }),
    });
  return c as SolarClient;
}
