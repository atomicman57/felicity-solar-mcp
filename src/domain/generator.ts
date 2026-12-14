import type { GeneratorContext, Sample } from "./types.js";
// Configured source corrections retain raw observations.
import { DEFAULT_TIME_ZONE } from "../lib/dates.js";
export const generatorRuleVersion = "load500-soc10-solar-bracketed-gaps-v2";
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
export function daytimeSolarEvidence(
  date: string,
  samples: Sample[],
  now = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
) {
  const daylight = samples.filter(
    (s) => !s.syntheticGeneratorGap && s.minute >= 360 && s.minute < 1080,
  );
  if (daylight.some((s) => number(s.pv) && s.pv > 0 && number(s.charge) && s.charge > 0))
    return "observed";
  const today = now.toLocaleDateString("en-CA", { timeZone });
  const hour = Number(now.toLocaleTimeString("en-GB", { timeZone, hour12: false }).slice(0, 2));
  return date < today || (date === today && hour >= 12) ? "not_observed" : "pending_daylight";
}
export function sourceSamples(
  date: string,
  samples: Sample[],
  plantId?: string,
  prior: GeneratorContext | null = null,
  now = new Date(),
  noUtilityDays: ReadonlySet<string> = new Set(),
  timeZone = DEFAULT_TIME_ZONE,
) {
  const corrected = noUtilityDays.has(`${plantId}:${date}`),
    solarStatus = daytimeSolarEvidence(date, samples, now, timeZone);
  const rows = samples
    .filter(
      (s) =>
        !s.syntheticGeneratorGap && Number.isInteger(s.minute) && s.minute >= 0 && s.minute < 1440,
    )
    .map((s) =>
      corrected && s.gridOn === true
        ? {
            ...s,
            rawGridOn: s.rawGridOn ?? s.gridOn,
            rawGrid: s.rawGrid ?? s.grid,
            gridOn: false,
            grid: s.grid == null ? s.grid : 0,
            sourceCorrection:
              "Owner confirmed no utility power; brief generator AC input excluded.",
          }
        : { ...s },
    )
    .sort((a, b) => a.minute - b.minute);
  const readings = new Map(rows.map((s) => [s.minute, s]));
  const complete = rows.filter((s) => typeof s.gridOn === "boolean" && number(s.load));
  const output: Sample[] = [];
  let active = prior?.generatorOn === true,
    lastSoc = prior?.lastSoc ?? null,
    lastGrid = prior?.lastGrid ?? null,
    lastComplete: Sample | null = null;
  for (let minute = 0; minute < 1440; minute += 5) {
    const original = readings.get(minute),
      socKnown = original && number(original.soc) && original.soc <= 100,
      loadKnown = original && number(original.load);
    if (socKnown) lastSoc = original.soc;
    if (typeof original?.gridOn === "boolean") lastGrid = original.gridOn;
    const next = complete.find((s) => s.minute > minute);
    const canBridge =
      solarStatus === "observed" &&
      active &&
      lastSoc !== null &&
      lastSoc <= 10 &&
      lastGrid === false &&
      lastComplete?.gridOn === false &&
      lastComplete.load! < 500 &&
      next?.gridOn === false &&
      next.load! < 500 &&
      next.minute - lastComplete.minute - 5 <= 30;
    if (!original && !canBridge) {
      active = false;
      continue;
    }
    const value: Sample = original ?? {
      date,
      time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
      minute,
      pv: null,
      grid: null,
      load: null,
      soc: null,
      voltage: null,
      temp: null,
      charge: null,
      discharge: null,
      gridOn: null,
      syntheticGeneratorGap: true,
    };
    value.generatorInferred = false;
    value.generatorSolarStatus = solarStatus;
    if (value.gridOn === true || (loadKnown && value.load! >= 500)) {
      active = false;
      value.generatorOn = false;
    } else if (solarStatus === "not_observed") {
      active = false;
      value.generatorOn = null;
    } else if (value.gridOn === false && loadKnown) {
      value.generatorOn = active ? true : socKnown ? value.soc! <= 10 : null;
      active = value.generatorOn === true;
    } else {
      value.generatorOn = canBridge ? true : null;
      value.generatorInferred = canBridge;
      active = canBridge;
    }
    if (typeof value.gridOn === "boolean" && loadKnown) lastComplete = value;
    value.generatorContext = { lastSoc, lastGrid };
    output.push(value);
  }
  return output;
}
export function generatorUsage(samples: Sample[], limit = 1440) {
  let minutes = 0,
    knownMinutes = 0,
    inferredMinutes = 0,
    window: { start: number; end: number; inferredMinutes: number } | null = null;
  const windows: { start: number; end: number; inferredMinutes: number }[] = [],
    solarStatus = samples[0]?.generatorSolarStatus ?? "unknown";
  for (const s of [...samples].sort((a, b) => a.minute - b.minute)) {
    const duration = Math.max(0, Math.min(5, limit - s.minute));
    if (!duration) continue;
    if (typeof s.generatorOn === "boolean" && !s.generatorInferred) knownMinutes += duration;
    if (s.generatorOn !== true) {
      window = null;
      continue;
    }
    minutes += duration;
    if (s.generatorInferred) inferredMinutes += duration;
    if (!window || window.end !== s.minute) {
      window = {
        start: s.minute,
        end: s.minute + duration,
        inferredMinutes: s.generatorInferred ? duration : 0,
      };
      windows.push(window);
    } else {
      window.end = s.minute + duration;
      if (s.generatorInferred) window.inferredMinutes += duration;
    }
  }
  return {
    generatorRuleVersion,
    generatorThresholdWatts: 500,
    generatorStartSoc: 10,
    generatorSolarStatus: solarStatus,
    generatorDataIssue:
      solarStatus === "not_observed"
        ? "No daytime PV and battery-charging activity recorded. Possible missing data or system issue; generator use is unknown."
        : null,
    generatorHours:
      solarStatus === "not_observed" ? null : knownMinutes || minutes ? minutes / 60 : null,
    generatorInferredHours: inferredMinutes / 60,
    generatorObservedHours: (minutes - inferredMinutes) / 60,
    generatorKnownHours: knownMinutes / 60,
    generatorWindows: windows,
  };
}
export function sourceNote(
  date: string,
  plantId?: string,
  noUtilityDays: ReadonlySet<string> = new Set(),
) {
  return noUtilityDays.has(`${plantId}:${date}`)
    ? "Owner confirmed no grid power all day. Brief generator AC input excluded from grid totals. Generator use was reported at night; estimates require battery ≤10%, grid off and load below 500 W. Gaps count only when brief, supported on both sides by generator readings, and daytime PV/charging activity is present."
    : null;
}
