interface HourRecord {
  date: string;
  at: number;
  weekday: number;
  hour: number;
  on: number;
  samples: number;
}
interface ForecastCase {
  date: string;
  forecasts: { r: HourRecord; predictions: (number | null)[] }[];
}
export interface Validation {
  status: string;
  testDays: number;
  modelBrier: number | null;
  baselineBrier: number | null;
  improvement: number | null;
}
type HistoryRecord = {
  date: string;
  samples?: { minute: number; gridOn: boolean | null }[] | undefined;
};
const DAY = 86400000;
const localDate = (now: Date) => new Date(now.getTime() + 3600000).toISOString().slice(0, 10);
const midnight = (date: string) => Date.parse(date + "T00:00:00+01:00");
const weekday = (date: string) => new Date(midnight(date) + 12 * 3600000).getUTCDay();

// One hour per day is an observation. Repeated five-minute samples are not
// independent evidence. Short or missing observations never count as outages.
export function observedHours(days: HistoryRecord[], now = new Date()) {
  const cutoff = now.getTime();
  const records: HourRecord[] = [];
  for (const day of days) {
    const start = midnight(day.date);
    if (!Number.isFinite(start) || start >= cutoff || cutoff - start > 91 * DAY) continue;
    const hours = Array.from({ length: 24 }, () => new Map<number, number>());
    for (const s of day.samples ?? []) {
      if (
        typeof s.gridOn !== "boolean" ||
        !Number.isInteger(s.minute) ||
        s.minute < 0 ||
        s.minute >= 1440
      )
        continue;
      const at = start + s.minute * 60000;
      if (at + 300000 > cutoff) continue;
      hours[Math.floor(s.minute / 60)]!.set(s.minute, Number(s.gridOn));
    }
    hours.forEach((samples, hour) => {
      if (samples.size < 6) return;
      records.push({
        date: day.date,
        at: start,
        weekday: weekday(day.date),
        hour,
        on: [...samples.values()].reduce((a, b) => a + b, 0) / samples.size,
        samples: samples.size,
      });
    });
  }
  return records.sort((a, b) => a.at - b.at || a.hour - b.hour);
}

function estimate(records: HourRecord[], date: string, hour: number, halfLife: number | undefined) {
  const at = midnight(date),
    targetWeekday = weekday(date);
  // Train on completed earlier days only, including during backtesting.
  const history = records.filter((r) => r.at < at && at - r.at <= 90 * DAY && r.hour === hour);
  const same = history.filter((r) => r.weekday === targetWeekday);
  if (same.length < 3)
    return {
      probability: null,
      days: same.length,
      samples: same.reduce((n, r) => n + r.samples, 0),
    };
  if (!halfLife)
    return {
      probability: same.reduce((n, r) => n + r.on, 0) / same.length,
      days: same.length,
      samples: same.reduce((n, r) => n + r.samples, 0),
    };
  const average = (rows: HourRecord[]) => {
    const total = rows.reduce((n, r) => n + 2 ** (-(at - r.at) / DAY / halfLife), 0);
    return {
      weight: total,
      value: rows.reduce((n, r) => n + r.on * 2 ** (-(at - r.at) / DAY / halfLife), 0) / total,
    };
  };
  const matching = average(same),
    general = average(history);
  // Shrink sparse weekday evidence toward the recent pattern at the same hour.
  const probability =
    (matching.value * matching.weight + general.value * 2) / (matching.weight + 2);
  return { probability, days: same.length, samples: same.reduce((n, r) => n + r.samples, 0) };
}

export function predictPower(days: HistoryRecord[], now = new Date()) {
  const records = observedHours(days, now);
  const dates = [...new Set(records.map((r) => r.date))];
  const models = [0, 7, 21, 42];
  const cases: ForecastCase[] = [];
  for (const date of dates) {
    const test = records.filter((r) => r.date === date);
    const forecasts = test
      .map((r) => ({
        r,
        predictions: models.map((m) => estimate(records, date, r.hour, m).probability),
      }))
      .filter((c) => c.predictions.every((p) => p !== null));
    if (forecasts.length >= 12) cases.push({ date, forecasts });
  }
  const split = Math.max(3, cases.length - 7);
  const tuning = cases.slice(0, split),
    heldOut = cases.slice(split);
  // Brier score for each known on/off interval, averaged equally by day.
  const score = (rows: ForecastCase[], model: number): number | null =>
    rows.length
      ? rows.reduce(
          (n, d) =>
            n +
            d.forecasts.reduce((sum, c) => {
              const p = c.predictions[model]!,
                y = c.r.on;
              return sum + p * p - 2 * p * y + y;
            }, 0) /
              d.forecasts.length,
          0,
        ) / rows.length
      : null;
  let chosen = 0;
  let validation: Validation = {
    status: "learning",
    testDays: heldOut.length,
    modelBrier: null,
    baselineBrier: null,
    improvement: null,
  };
  if (tuning.length >= 3 && heldOut.length >= 3) {
    const candidate = models
      .map((_, i) => ({ i, score: score(tuning, i) }))
      .sort((a, b) => a.score! - b.score!)[0]!.i;
    const baseline = score(heldOut, 0)!,
      contender = score(heldOut, candidate)!;
    if (contender < baseline - 0.005) chosen = candidate;
    const selected = score(heldOut, chosen)!;
    validation = {
      status: "tested",
      testDays: heldOut.length,
      modelBrier: selected,
      baselineBrier: baseline,
      improvement: baseline > 0 ? (baseline - selected) / baseline : 0,
    };
  }
  const base = Math.floor(now.getTime() / 3600000) * 3600000 + 3600000;
  const forecast = Array.from({ length: 24 }, (_, i) => {
    const at = new Date(base + i * 3600000),
      local = new Date(at.getTime() + 3600000),
      date = localDate(at);
    // Tomorrow's forecast may use today's completed observed hours.
    const c = estimate(records, date, local.getUTCHours(), models[chosen]);
    return { at: at.toISOString(), hour: local.getUTCHours(), ...c };
  });
  const next =
    forecast.find((c) => c.days >= 3 && c.probability !== null && c.probability >= 0.6) ?? null;
  return {
    forecast,
    next,
    prediction: {
      model: chosen ? "recent-pattern" : "weekday-pattern",
      halfLifeDays: models[chosen] || null,
      historyDays: dates.length,
      from: dates[0] ?? null,
      through: dates.at(-1) ?? null,
      target: "grid-availability",
      minimumObservedMinutes: 30,
      validation,
    },
  };
}
