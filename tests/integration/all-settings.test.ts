import assert from "node:assert/strict";
import { test } from "vitest";
import { localControls } from "../../src/node/local-controls.js";
import { InverterControls, readSettings, validateChange } from "../../src/domain/controls.js";
import type { SolarClient, VendorData } from "../../src/domain/types.js";
import { fake } from "../helpers/fakes.js";
function fixture() {
  const fields = [
    {
      fieldName: "batty",
      deviceParamName: "batTy",
      enumList: [
        { key: "User", value: 2 },
        { key: "Lithium", value: 3 },
      ],
      associatedShowControl: { cutoff: { value: [2, 3], nEdit: { value: [2] } } },
    },
    {
      fieldName: "cutoff",
      deviceParamName: "cutoff",
      showAlgorithm: ["batTy"],
      nEditAlgorithm: ["batTy"],
      magnification: -1,
      precisions: 1,
      min: 42,
      max: 52,
      unit: "V",
    },
    { fieldName: "schedule", componentType: 4, dataHandlerType: 1, paramType: 2 },
    { fieldName: "locked", editEnable: 0, min: 0, max: 10 },
    {
      fieldName: "buzzer",
      enumList: [
        { key: "Off", value: 0 },
        { key: "On", value: 1 },
      ],
    },
  ].map((r) => ({
    groupId: 0,
    paramType: 0,
    useType: 0,
    dataHandlerType: 0,
    showEnable: 1,
    editEnable: 1,
    ...r,
  }));
  const values = { batty: 3, cutoff: 480, schedule: 20 * 256 + 30, locked: 2, buzzer: 1 };
  let sent: import("../helpers/fakes.js").CommandBody;
  const client = fake<SolarClient>({
    timeZone: "Africa/Lagos",
    device: async () => ({ deviceType: "OG" }),
    request: async (path: string, body: import("../helpers/fakes.js").CommandBody) => {
      if (path.endsWith("config") && !path.includes("permission"))
        return {
          mapping: Object.fromEntries([...new Set(fields.flatMap(Object.keys))].map((k) => [k, k])),
          compressMetadataList: fields,
        };
      if (path.includes("permission"))
        return [
          { realName: "General", useType: 0, params: fields.map((r) => ({ name: r.fieldName })) },
        ];
      if (path.endsWith("original_value"))
        return {
          ...values,
          dateTime: new Date().toLocaleString("sv-SE", { timeZone: "Africa/Lagos" }),
          timezone: "UTC+01:00",
        };
      if (path.endsWith("create_setting_command")) {
        sent = body;
        return [{ id: 1 }];
      }
      throw Error("unexpected");
    },
  });
  const records = new Map(),
    controls = new InverterControls(client, {
      get: (k: VendorData) => records.get(k),
      put: (k: VendorData, v: VendorData) => records.set(k, structuredClone(v)),
    });
  return { client, values, controls, sent: () => sent };
}
test("Full settings decode units, times, conditional locks and enum zero", async () => {
  const f = fixture(),
    s = await readSettings(f.client, "device");
  assert.equal(s.settings.length, 5);
  assert.equal(s.settings.find((r) => r.key === "cutoff")!.current, 48);
  assert.equal(s.settings.find((r) => r.key === "schedule")!.current, "20:30");
  assert.equal(s.settings.find((r) => r.key === "locked")!.writable, false);
  assert.equal(validateChange(s, "cutoff", 48.1).step, 0.1);
  assert.ok(validateChange(s, "buzzer", 0));
  assert.throws(() => validateChange(s, "schedule", "24:10"), /HH:MM/);
  assert.throws(() => validateChange(s, "cutoff", 48.15), /steps/);
  f.values.batty = 2;
  assert.equal(
    (await readSettings(f.client, "device")).settings.find((r) => r.key === "cutoff")!.writable,
    false,
  );
});
test("Time commands use vendor high/low bytes; numeric commands retain displayed units", async () => {
  const f = fixture(),
    p = await f.controls.prepare({ deviceSn: "device", setting: "schedule", value: "21:45" });
  await f.controls.apply(p.id);
  assert.equal(f.sent().deviceCommands[0]!.fieldValueHigh, 21);
  assert.equal(f.sent().deviceCommands[0]!.fieldValueLow, 45);
  const q = await f.controls.prepare({ deviceSn: "device", setting: "cutoff", value: 49.2 });
  await f.controls.apply(q.id);
  assert.equal(f.sent().deviceCommands[0]!.fieldValue, 49.2);
});
test("Local MCP bridge exposes prepare/read/status but no apply and restricts destinations", async () => {
  const calls: { url: string; init: RequestInit & { body: string } }[] = [],
    c = localControls({
      fetcher: fake<typeof fetch>(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), init: init as RequestInit & { body: string } });
        return { ok: true, json: async () => ({ id: "fixture" }) };
      }),
    });
  await c.read!("device");
  await c.prepare!({ deviceSn: "device", setting: "cutoff", value: 49 });
  await c.status("id");
  assert.equal((c as unknown as { apply?: unknown }).apply, undefined);
  assert.equal(JSON.parse(calls[1]!.init.body).action, "prepare");
  assert.throws(() => localControls({ baseUrl: "https://elsewhere.test" }), /loopback/);
});
