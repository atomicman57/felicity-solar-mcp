import { DEFAULT_TIME_ZONE, localDate } from "../lib/dates.js";
import { gridEnergy } from "./grid-energy.js";
import type { GridReading } from "./grid-energy.js";
const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
export interface SupplyDashboard {
  current?: {
    live?: boolean;
    observedAt?: string;
    pv?: unknown;
    grid?: unknown;
    sourceCoverage?: { pv?: boolean; grid?: boolean };
  } | null;
  days?: { date: string; pvKwh?: unknown; samples?: readonly GridReading[] | undefined }[];
  batteryCharge?: { banks?: { chargingWatts?: unknown; chargingAmps?: unknown }[] };
}
export function supplySummary(
  d: SupplyDashboard | null | undefined,
  now = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
) {
  const today = localDate(now, timeZone),
    day = d?.days?.find((day) => day.date === today);
  const observed = Date.parse(d?.current?.observedAt || ""),
    age = now.getTime() - observed;
  const fresh = d?.current?.live === true && Number.isFinite(age) && age >= -60000 && age <= 900000;
  const kw = (field: "pv" | "grid") =>
    fresh && d?.current?.sourceCoverage?.[field] !== false && number(d?.current?.[field]) !== null
      ? Math.max(0, number(d?.current?.[field])!) / 1000
      : null;
  const time = now.toLocaleTimeString("en-GB", { timeZone, hour12: false }).split(":").map(Number);
  const grid = gridEnergy(day?.samples || [], time[0]! * 60 + time[1]!);
  const solarKw = kw("pv"),
    gridKw = kw("grid"),
    solarKwh = number(day?.pvKwh),
    gridKwh = grid.kwh;
  const banks = d?.batteryCharge?.banks || [];
  const batteryKw =
    banks.length && banks.every((b) => number(b.chargingWatts) !== null || b.chargingAmps === 0)
      ? banks.reduce((n, b) => n + (number(b.chargingWatts) || 0) / 1000, 0)
      : null;
  return {
    solarKw,
    gridKw,
    totalKw: sum(solarKw, gridKw),
    solarKwh,
    gridKwh,
    totalKwh: sum(solarKwh, gridKwh),
    batteryKw,
    gridKnownHours: grid.knownHours,
    observedAt: fresh ? (d?.current?.observedAt ?? null) : null,
  };
}
