import { ValidationError } from "./lib/errors.js";
import { DEFAULT_TIME_ZONE, isCalendarDate } from "./lib/dates.js";
export { DEFAULT_TIME_ZONE } from "./lib/dates.js";
let cachedRaw: string | undefined;
let cacheInitialized = false;
let warnedUnset = false;
let cachedDays: ReadonlySet<string> = new Set();
/** Only the current raw value is retained. Warnings never include identifiers. */
export function getNoUtilityDays(raw?: string): ReadonlySet<string> {
  if (raw === undefined && !warnedUnset) {
    console.warn(JSON.stringify({ event: "no_utility_days_unset" }));
    warnedUnset = true;
  }
  if (cacheInitialized && raw === cachedRaw) return cachedDays;
  const days = new Set<string>();
  const rejected: number[] = [];
  if (raw?.trim())
    raw.split(",").forEach((entry, index) => {
      const value = entry.trim();
      const match = /^[^:\s]+:(\d{4}-\d{2}-\d{2})$/.exec(value);
      if (!match || !isCalendarDate(match[1])) rejected.push(index + 1);
      else days.add(value);
    });
  if (rejected.length)
    console.warn(
      JSON.stringify({
        event: "invalid_no_utility_days",
        rejectedCount: rejected.length,
        positions: rejected,
      }),
    );
  cacheInitialized = true;
  cachedRaw = raw;
  cachedDays = days;
  return cachedDays;
}
export interface ConfigEnv {
  FELICITY_USER?: string | undefined;
  FELICITY_PASS?: string | undefined;
  FELICITY_TIMEZONE?: string | undefined;
  FELICITY_NO_UTILITY_DAYS?: string | undefined;
  FELICITY_MCP_PORT?: string | undefined;
}
export function validateTimeZone(value: string): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
  } catch {
    throw new ValidationError("FELICITY_TIMEZONE must be a valid IANA time zone.");
  }
  return value;
}
export function localPort(value = "4318"): number {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)
    throw new ValidationError("FELICITY_MCP_PORT must be an integer from 1 to 65535.");
  return Number(value);
}
export function readConfig(env: ConfigEnv) {
  return {
    user: env.FELICITY_USER,
    pass: env.FELICITY_PASS,
    timeZone: validateTimeZone(env.FELICITY_TIMEZONE || DEFAULT_TIME_ZONE),
    noUtilityDays: getNoUtilityDays(env.FELICITY_NO_UTILITY_DAYS),
    exceptionsConfigured: env.FELICITY_NO_UTILITY_DAYS !== undefined,
    port: localPort(env.FELICITY_MCP_PORT),
  };
}
export type AppConfig = ReturnType<typeof readConfig>;
