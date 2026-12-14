import assert from "node:assert/strict";
import { test } from "vitest";
import { observedHours, predictPower } from "../../src/domain/prediction.js";
const now = new Date("2026-10-14T12:00:00+01:00");
function day(date: string, on: boolean | null = true, count = 12) {
  return {
    date,
    samples: Array.from({ length: count }, (_, i) => ({ minute: 9 * 60 + i * 5, gridOn: on })),
  };
}
test("missing, short and duplicate observations do not inflate evidence", () => {
  const d = day("2026-10-13", false, 5);
  d.samples.push(...d.samples, { minute: 600, gridOn: null });
  assert.deepEqual(observedHours([d], now), []);
  assert.equal(observedHours([day("2026-10-13", false, 6)], now)[0]!.on, 0);
});
test("future and unfinished readings are excluded", () => {
  assert.deepEqual(observedHours([day("2026-10-15")], now), []);
  const d = day("2026-10-14");
  assert.deepEqual(observedHours([d], new Date("2026-10-14T09:25:00+01:00")), []);
});
test("three matching days required and probabilities remain bounded", () => {
  const days = ["2026-09-23", "2026-09-30", "2026-10-07"].map((d) => day(d));
  const p = predictPower(days, new Date("2026-10-14T08:30:00+01:00"));
  assert.equal(p.forecast[0]!.probability, 1);
  assert.equal(p.forecast[0]!.days, 3);
  assert.equal(predictPower(days.slice(1), new Date("2026-10-14T08:30:00+01:00")).next, null);
  assert.ok(
    p.forecast.every((c) => c.probability === null || (c.probability >= 0 && c.probability <= 1)),
  );
});
test("current-day observations cannot leak into same-day forecasts", () => {
  const dates = ["2026-09-23", "2026-09-30", "2026-10-07"];
  const history = dates.map((d) => day(d, false));
  const p = predictPower(
    [...history, day("2026-10-14", true)],
    new Date("2026-10-14T08:30:00+01:00"),
  );
  assert.equal(p.forecast[0]!.probability, 0);
});
test("backtest keeps the baseline when recent patterns do not improve error", () => {
  const days = Array.from({ length: 70 }, (_, i) => {
    const date = new Date(Date.parse("2026-08-01T00:00:00Z") + i * 86400000)
      .toISOString()
      .slice(0, 10);
    return {
      date,
      samples: Array.from({ length: 288 }, (_, j) => ({ minute: j * 5, gridOn: j < 144 })),
    };
  });
  const p = predictPower(days, now);
  assert.equal(p.prediction.validation.status, "tested");
  assert.equal(p.prediction.model, "weekday-pattern");
  assert.equal(p.prediction.validation.modelBrier, 0);
});
test("a changing pattern can adopt recent weighting after later-day validation", () => {
  const days = Array.from({ length: 85 }, (_, i) => {
    const date = new Date(Date.parse("2026-07-20T00:00:00Z") + i * 86400000)
      .toISOString()
      .slice(0, 10);
    return {
      date,
      samples: Array.from({ length: 288 }, (_, j) => ({ minute: j * 5, gridOn: i >= 45 })),
    };
  });
  const p = predictPower(days, now);
  assert.equal(p.prediction.model, "recent-pattern");
  assert.ok(p.prediction.validation.improvement! > 0);
});
test("training cannot use days beyond the 90-day history", () => {
  assert.equal(predictPower([day("2026-01-01")], now).prediction.historyDays, 0);
});
