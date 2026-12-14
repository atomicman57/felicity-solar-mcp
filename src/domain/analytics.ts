import { DEFAULT_TIME_ZONE } from "../lib/dates.js";
import { generatorUsage, sourceNote, sourceSamples } from "./generator.js";
import { predictPower } from "./prediction.js";
import type { Chart, GeneratorContext, HistoryRecord, Sample, Telemetry } from "./types.js";
export const finite = (v: unknown) =>
  v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
export function normalizeLiveSnapshots(
  snapshots: (Telemetry | null | undefined)[],
  now = new Date(),
) {
  const parsed = snapshots.map((s) => {
    const observed = s?.dataTimeStr ? new Date(s.dataTimeStr.replace(" ", "T") + "+01:00") : null;
    return {
      raw: s,
      observed,
      fresh:
        observed &&
        !Number.isNaN(observed.getTime()) &&
        +now - +observed < 900000 &&
        +now - +observed >= -60000,
      voltage: finite(s?.acRInVolt),
    };
  });
  const fresh = parsed.filter((s) => s.fresh),
    latest = fresh.reduce(
      (a, b) => (!a || b.observed! > a.observed! ? b : a),
      null as (typeof parsed)[number] | null,
    );
  if (!latest) return null;
  const vs = fresh.filter((s) => s.voltage !== null),
    gridOn = vs.some((s) => s.voltage! >= 90)
      ? true
      : parsed.length > 0 && vs.length === parsed.length
        ? false
        : null;
  const sum = (field: string) => {
    const nums = fresh.map((s) => finite(s.raw?.[field])).filter((v): v is number => v !== null);
    return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
  };
  const soc = fresh.map((s) => finite(s.raw?.emsSoc)).filter((v): v is number => v !== null),
    wall = latest.raw!.dataTimeStr!;
  return {
    date: wall.slice(0, 10),
    time: wall.slice(11, 16),
    observedAt: latest.observed!.toISOString(),
    sourceCoverage: {
      pv: parsed.length > 0 && parsed.every((s) => s.fresh && finite(s.raw?.pvTotalPower) !== null),
      grid:
        parsed.length > 0 && parsed.every((s) => s.fresh && finite(s.raw?.acTtlInpower) !== null),
    },
    pv: sum("pvTotalPower"),
    load: sum("acTotalOutActPower"),
    grid: sum("acTtlInpower"),
    soc: soc.length ? soc.reduce((a, b) => a + b, 0) / soc.length : null,
    voltage: vs.length ? Math.max(...vs.map((s) => s.voltage!)) : null,
    gridOn,
    reportSeconds: Math.max(...fresh.map((s) => finite(s.raw?.reportFreq) ?? 300)),
    live: true,
  };
}
export function normalize(
  date: string,
  power: Chart,
  soc: Chart,
  voltages: Chart[] = [],
): Sample[] {
  const fields = Object.fromEntries((power.storageMateDTOS || []).map((s) => [s.field, s.data]));
  const battery = Object.fromEntries((soc.storageMateDTOS || []).map((s) => [s.field, s.data]));
  const maps = voltages.map(
    (v) =>
      new Map(
        (v.dataTime || []).map((t, i) => [
          t,
          Object.fromEntries((v.storageMateDTOS || []).map((s) => [s.field, finite(s.data?.[i])])),
        ]),
      ),
  );
  const smap = new Map((soc.dataTime || []).map((t, i) => [t, finite(battery.emsSoc?.[i])]));
  return (power.dataTime || []).map((time, i) => {
    const vs = maps.map((m) => m.get(time)).filter((v) => v !== undefined),
      volts = vs.map((v) => v.acRInVolt).filter((v) => v !== null && v !== undefined);
    return {
      date,
      time,
      minute: Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)),
      pv: finite(fields.pvElectricity?.[i]),
      grid: finite(fields.gridInput?.[i]),
      load: finite(fields.backupLoad?.[i]),
      charge: finite(fields.batteryCharging?.[i]),
      discharge: finite(fields.batteryDischarge?.[i]),
      soc: smap.get(time) ?? null,
      voltage: volts.length ? Math.max(...volts) : null,
      temp: vs
        .map((v) => v.devTempMin)
        .filter((v) => v !== null && v !== undefined)
        .reduce<number | null>((a, b) => Math.max(a ?? b, b), null),
      gridOn: volts.some((v) => v >= 90)
        ? true
        : volts.length === maps.length && maps.length > 0
          ? false
          : null,
    };
  });
}
export function summarize(
  date: string,
  samples: Sample[],
  reportedKwh: unknown,
  now = new Date(),
  { plantId, prior, noUtilityDays = new Set(), timeZone = DEFAULT_TIME_ZONE }: AnalysisOptions = {},
) {
  samples = sourceSamples(date, samples, plantId, prior, now, noUtilityDays, timeZone);
  const today = now.toLocaleDateString("en-CA", { timeZone }),
    current = now.toLocaleTimeString("en-GB", { timeZone, hour12: false }).split(":").map(Number);
  const limit = date === today ? current[0]! * 60 + current[1]! : 1440;
  const valid = samples.filter((s) => s.minute < limit),
    peak = valid
      .filter((s) => s.pv !== null)
      .reduce<Sample | null>((a, b) => (!a || b.pv! > a.pv! ? b : a), null);
  let pvKwh = 0,
    gridKwh = 0,
    loadKwh = 0,
    chargeKwh = 0,
    dischargeKwh = 0,
    gridHours = 0,
    gridKnownHours = 0,
    coverageHours = 0,
    lowHours = 0,
    peakHours = 0,
    longestOutage = 0,
    run = 0;
  const windows: { start: number; end: number }[] = [];
  let open: { start: number; end: number } | null = null,
    previousMinute: number | null = null;
  for (const s of valid) {
    const dt = Math.max(0, Math.min(5, limit - s.minute)) / 60;
    if (s.pv !== null) {
      coverageHours += dt;
      pvKwh += (s.pv * dt) / 1000;
    }
    for (const [key, assign] of [
      ["grid", (v: number) => (gridKwh += v)],
      ["load", (v: number) => (loadKwh += v)],
      ["charge", (v: number) => (chargeKwh += v)],
      ["discharge", (v: number) => (dischargeKwh += v)],
    ] as const)
      if (s[key] != null) assign((Math.abs(s[key]!) * dt) / 1000);
    if (s.soc !== null && s.soc < 20) lowHours += dt;
    if (peak && peak.pv !== null && peak.pv > 0 && s.pv !== null && s.pv >= peak.pv * 0.9) {
      peakHours += dt;
      if (!open || s.minute > open.end) {
        open = { start: s.minute, end: s.minute + dt * 60 };
        windows.push(open);
      } else open.end = s.minute + dt * 60;
    } else open = null;
    if (previousMinute !== null && s.minute - previousMinute > 5) run = 0;
    if (s.gridOn !== null) {
      gridKnownHours += dt;
      if (s.gridOn) {
        gridHours += dt;
        run = 0;
      } else {
        run += dt;
        longestOutage = Math.max(run, longestOutage);
      }
    } else run = 0;
    previousMinute = s.minute;
  }
  const lowest = valid
    .filter((s) => s.soc !== null)
    .reduce<Sample | null>((a, b) => (!a || b.soc! < a.soc! ? b : a), null);
  return {
    date,
    pvKwh: coverageHours > 0 ? (finite(reportedKwh) ?? pvKwh) : null,
    integratedPvKwh: coverageHours > 0 ? pvKwh : null,
    gridKwh,
    loadKwh,
    chargeKwh,
    dischargeKwh,
    gridHours,
    ...generatorUsage(valid, limit),
    sourceNote: sourceNote(date, plantId, noUtilityDays),
    gridKnownHours,
    coverageHours,
    lowHours,
    peakHours,
    peak: peak ? { watts: peak.pv, time: peak.time } : null,
    peakWindows: windows,
    lowest: lowest ? { soc: lowest.soc, time: lowest.time } : null,
    longestOutage,
    samples: samples as Sample[] | undefined,
  };
}
export function analyze(days: DailySummary[], now = new Date(), predictionDays = days) {
  const heat = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({ on: 0, total: 0, days: new Set<string>() })),
  );
  for (const d of days)
    for (const s of d.samples ?? [])
      if (s.gridOn !== null) {
        const weekday = new Date(d.date + "T12:00:00+01:00").getUTCDay(),
          c = heat[weekday]![Math.floor(s.minute / 60)]!;
        c.total++;
        c.on += Number(s.gridOn);
        c.days.add(d.date);
      }
  const heatmap = heat.map((row) =>
    row.map((c) => ({
      probability: c.total ? c.on / c.total : null,
      samples: c.total,
      days: c.days.size,
    })),
  );
  const { forecast, next, prediction } = predictPower(predictionDays, now);
  const best = days
    .filter((d) => d.coverageHours > 0 && d.pvKwh !== null)
    .reduce<DailySummary | null>((a, b) => (!a || b.pvKwh! > a.pvKwh! ? b : a), null);
  const lowest = days
    .filter((d) => d.lowest)
    .reduce<DailySummary | null>((a, b) => (!a || b.lowest!.soc! < a.lowest!.soc! ? b : a), null);
  const weeks = Object.values(
    days.reduce<
      Record<
        string,
        { start: string; pvKwh: number; gridHours: number; observedHours: number; days: number }
      >
    >((out, d) => {
      const date = new Date(d.date + "T12:00:00Z");
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      const key = date.toISOString().slice(0, 10);
      const w = (out[key] ??= {
        start: key,
        pvKwh: 0,
        gridHours: 0,
        observedHours: 0,
        days: 0,
      });
      w.pvKwh += Number(d.pvKwh ?? 0);
      w.gridHours += d.gridHours;
      w.observedHours += d.gridKnownHours;
      w.days++;
      return out;
    }, {}),
  );
  return {
    days,
    heatmap,
    forecast,
    next,
    prediction,
    best: best
      ? {
          date: best.date,
          pvKwh: best.pvKwh,
          coverageHours: best.coverageHours,
        }
      : null,
    lowest: lowest ? { date: lowest.date, ...lowest.lowest } : null,
    weeks,
  };
}

export function summarizeHistory(
  records: HistoryRecord[],
  now = new Date(),
  { plantId, noUtilityDays, timeZone }: AnalysisOptions = {},
) {
  let prior: GeneratorContext | null = null,
    previousDate: string | null = null;
  return [...records]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((record) => {
      if (
        previousDate &&
        Date.parse(record.date + "T00:00:00Z") - Date.parse(previousDate + "T00:00:00Z") !==
          86400000
      )
        prior = null;
      const day = summarize(record.date, record.samples ?? [], record.pvKwh, now, {
        plantId,
        prior,
        ...(noUtilityDays ? { noUtilityDays } : {}),
        ...(timeZone ? { timeZone } : {}),
      });
      const last = day.samples!.at(-1);
      prior = last
        ? {
            lastSoc: last.generatorContext?.lastSoc ?? null,
            lastGrid: last.generatorContext?.lastGrid ?? null,
            generatorOn: last.minute === 1435 && last.generatorOn === true,
          }
        : null;
      previousDate = record.date;
      return day;
    });
}

export type DailySummary = ReturnType<typeof summarize>;

export interface AnalysisOptions {
  plantId?: string | undefined;
  prior?: GeneratorContext | null;
  noUtilityDays?: ReadonlySet<string>;
  timeZone?: string;
}
