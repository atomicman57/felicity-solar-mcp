import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { gridEnergy, powerRecord } from "../../cloud/public/power.js";
import { summarize, summarizeHistory } from "../../src/domain/analytics.js";
import { generatorUsage, sourceNote, sourceSamples } from "../../src/domain/generator.js";
import type { Sample } from "../../src/domain/types.js";
import { getNoUtilityDays } from "../../src/config.js";
const correctedPlant = "plant-demo-1";
afterEach(() => vi.unstubAllEnvs());
test("no-utility-day exceptions default to empty and parse comma-separated entries", () => {
  vi.stubEnv("FELICITY_NO_UTILITY_DAYS", undefined);
  assert.equal(getNoUtilityDays("").size, 0);
  assert.deepEqual(
    [
      ...getNoUtilityDays(
        " plant-demo-1:2026-10-20, ,plant-demo-2:2026-10-21,plant-demo-1:2026-10-20 ",
      ),
    ],
    ["plant-demo-1:2026-10-20", "plant-demo-2:2026-10-21"],
  );
});
test("unconfigured plant days retain grid observations and have no correction note", () => {
  vi.stubEnv("FELICITY_NO_UTILITY_DAYS", "");
  const rows = sourceSamples("2026-10-20", [sample(0, 1000, true)], correctedPlant);
  assert.equal(rows[0]!.gridOn, true);
  assert.equal(rows[0]!.rawGrid, undefined);
  assert.equal(sourceNote("2026-10-20", correctedPlant), null);
});
const sample = (minute: number, load = 0, gridOn = false, soc: number | null = 5) => ({
  date: "2026-10-20",
  time: "00:00",
  minute,
  load,
  gridOn,
  grid: 0,
  pv: 0,
  soc,
  charge: 0,
  discharge: 0,
});
const withSolar = (samples: Sample[]) => [
  ...samples,
  { ...sample(720, 1000, true, 50), pv: 500, charge: 300 },
];
const source = (samples: Sample[]) => sourceSamples("2026-10-19", withSolar(samples), "other");
test("a session starts only with battery at or below 10%, grid off and load strictly below 500 W", () => {
  const r = source([
    sample(0, 0, false, 11),
    sample(5, 499, false, 10),
    sample(10, 500, false, 0),
    sample(15, 0, true, 0),
  ]);
  assert.equal(r[0]!.generatorOn, false);
  assert.equal(r[1]!.generatorOn, true);
  assert.equal(r[2]!.generatorOn, false);
  assert.equal(r[3]!.generatorOn, false);
  assert.equal(generatorUsage(r, 20).generatorHours, 5 / 60);
});
test("battery recovery does not stop an active session; observed household load or grid return does", () => {
  const r = source([
    sample(0, 0, false, 4),
    sample(5, 0, false, 25),
    sample(10, 500, false, 30),
    sample(15, 0, false, 30),
    sample(20, 0, true, 0),
  ]);
  assert.equal(r[1]!.generatorOn, true);
  assert.equal(r[3]!.generatorOn, false);
  assert.equal(generatorUsage(r, 25).generatorHours, 10 / 60);
});
test("brief gaps bracketed by generator readings and daytime charging are separately inferred", () => {
  const r = source([
    sample(0, 0, false, 8),
    sample(15, 0, false, 5),
    sample(20, 1200, false, 7),
    sample(25, 0, true, 8),
  ]);
  const usage = generatorUsage(r, 30);
  assert.equal(usage.generatorHours, 20 / 60);
  assert.equal(usage.generatorInferredHours, 10 / 60);
  assert.equal(usage.generatorObservedHours, 10 / 60);
  assert.deepEqual(usage.generatorWindows, [{ start: 0, end: 20, inferredMinutes: 10 }]);
  const map = powerRecord(r, 30);
  assert.equal(map.hours[0]!.on, 5);
  assert.equal(map.hours[0]!.unknown, 40);
  assert.equal(map.hours[0]!.generator, 20);
  assert.equal(map.hours[0]!.inferred, 10);
  assert.equal(r.find((s) => s.minute === 5)!.gridOn, null);
  assert.equal(r.find((s) => s.minute === 5)!.load, null);
  assert.equal(gridEnergy(r, 30).knownHours, 20 / 60);
});
test("high battery, unknown battery, or last-known grid on cannot turn a reporting gap into generator time", () => {
  for (const first of [sample(0, 0, false, 50), sample(0, 0, false, null), sample(0, 0, true, 0)]) {
    const r = source([first]);
    assert.equal(
      r.some((s) => s.syntheticGeneratorGap),
      false,
    );
    assert.equal(generatorUsage(r, 30).generatorHours, first.soc === null ? null : 0);
  }
});
test("a partial current interval is capped and future gap estimates are excluded", () => {
  const r = source([sample(60)]);
  const usage = generatorUsage(r, 63);
  assert.equal(usage.generatorHours, 3 / 60);
  assert.equal(usage.generatorInferredHours, 0);
  assert.deepEqual(usage.generatorWindows, [{ start: 60, end: 63, inferredMinutes: 0 }]);
});
test("missing SOC alone cannot start a new session without earlier low-battery evidence", () => {
  assert.equal(source([sample(0, 0, false, null)])[0]!.generatorOn, null);
  assert.equal(generatorUsage(sourceSamples("2026-10-19", [], "other")).generatorHours, null);
});
test("generator estimates survive midnight and date range boundaries through preceding-day evidence", () => {
  const records = [
    { date: "2026-10-19", samples: [sample(1430, 0, false, 5), sample(1435, 0, false, 15)] },
    {
      date: "2026-10-20",
      samples: [sample(0, 0, false, 20), sample(5, 1000, false, 20), sample(10, 0, false, 20)],
    },
  ];
  const days = summarizeHistory(
    records.map((record) => ({ ...record, samples: withSolar(record.samples) })),
    new Date("2026-10-22T12:00:00Z"),
    { plantId: "other" },
  );
  assert.equal(days[1]!.samples![0]!.generatorOn, true);
  assert.equal(days[1]!.samples!.find((s) => s.minute === 10)!.generatorOn, false);
  assert.equal(days[1]!.generatorHours, 5 / 60);
});
test("reprocessing gap estimates never treats synthetic samples as measurement evidence", () => {
  const first = source([
    sample(0, 0, false, 5),
    sample(20, 0, false, 5),
    sample(25, 1000, true, 50),
  ]);
  const rebuilt = source(first);
  assert.deepEqual(generatorUsage(first, 25), generatorUsage(rebuilt, 25));
  assert.equal(rebuilt.find((s) => s.minute === 5)!.soc, null);
});
test("owner correction remains scoped and preserves raw AC input observations", () => {
  vi.stubEnv("FELICITY_NO_UTILITY_DAYS", "plant-demo-1:2026-10-20");
  assert.notEqual(
    sourceNote("2026-10-20", correctedPlant, getNoUtilityDays("plant-demo-1:2026-10-20")),
    null,
  );
  assert.equal(sourceNote("2026-10-19", correctedPlant), null);
  assert.equal(sourceNote("2026-10-20", "other"), null);
  const input = withSolar([{ ...sample(1295, 1154, true, 27), grid: 1292 }]);
  const corrected = summarize("2026-10-20", input, null, new Date("2026-10-22T12:00:00Z"), {
    plantId: correctedPlant!,
    noUtilityDays: getNoUtilityDays("plant-demo-1:2026-10-20"),
  });
  assert.equal(corrected.gridHours, 0);
  assert.equal(gridEnergy(corrected.samples!).kwh, 0);
  assert.equal(corrected.samples!.find((s) => s.minute === 1295)!.rawGrid, 1292);
  assert.equal(input[0]!.gridOn, true);
  assert.equal(corrected.generatorHours, 0);
  for (const [date, plantId] of [
    ["2026-10-20", "other"],
    ["2026-10-19", correctedPlant],
  ])
    assert.equal(sourceSamples(date!, input, plantId).find((s) => s.minute === 1295)!.gridOn, true);
});

test("an entire day without PV/charging is unknown, not generator use or a confirmed fault", () => {
  const rows = [sample(0, 0, false, 0), sample(5, 0, false, 0), sample(720, 0, false, 0)];
  const result = summarize("2026-10-19", rows, null, new Date("2026-10-22T12:00:00Z"));
  assert.equal(result.generatorHours, null);
  assert.equal(result.generatorInferredHours, 0);
  assert.match(result.generatorDataIssue!, /Possible missing data or system issue/);
});
test("long, trailing and one-sided gaps are never counted, even with low battery and solar activity", () => {
  for (const rows of [
    [sample(0), sample(40)],
    [sample(0)],
    [sample(0, 1000), sample(20)],
    [sample(0), sample(20, 1000)],
  ]) {
    const values = source(rows);
    assert.equal(generatorUsage(values, 60).generatorInferredHours, 0);
    assert.equal(
      values.some((s) => s.syntheticGeneratorGap),
      false,
    );
  }
});
test("noon absence of charging can flag a data issue but normal nighttime is not labelled faulty", () => {
  const rows = [sample(0)];
  assert.equal(
    sourceSamples("2026-10-22", rows, "other", null, new Date("2026-10-22T04:00:00Z"))[0]!
      .generatorOn,
    true,
  );
  assert.equal(
    sourceSamples("2026-10-22", rows, "other", null, new Date("2026-10-22T12:00:00Z"))[0]!
      .generatorOn,
    null,
  );
});
