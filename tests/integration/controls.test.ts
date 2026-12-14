import assert from "node:assert/strict";
import { test } from "vitest";
import { InverterControls, readSettings, validateChange } from "../../src/domain/controls.js";
import type { Plan, SolarClient, VendorData } from "../../src/domain/types.js";
import { FelicityClient } from "../../src/vendor/felicity-client.js";
import { fake } from "../helpers/fakes.js";
function fixture() {
  // Vendor timestamps have second precision. Stay between second boundaries
  // so the cached-read fixture cannot randomly equal the submission timestamp.
  let time = Math.floor(Date.now() / 1000) * 1000 + 500,
    sends = 0,
    result: VendorData = null;
  const values = { mccur: 100, maccurr: 30, cspri: 2, ospri: 1 };
  const fields = ["mccur", "maccurr", "cspri", "ospri"];
  const mapping = Object.fromEntries(
    [
      "fieldName",
      "showName",
      "groupId",
      "paramType",
      "useType",
      "dataHandlerType",
      "showEnable",
      "editEnable",
      "min",
      "max",
      "step",
      "enumList",
      "rangeControl",
    ].map((k) => [k, k]),
  );
  const config = {
    mapping,
    compressMetadataList: fields.map((fieldName, i) => ({
      fieldName,
      showName: fieldName,
      groupId: 0,
      paramType: i < 2 ? 4 : 1,
      useType: 0,
      dataHandlerType: 0,
      showEnable: 1,
      editEnable: 1,
      min: 10,
      max: 120,
      step: 1,
      rangeControl: undefined as unknown,
      ...(i >= 2
        ? {
            enumList: [
              { key: "one", value: "1" },
              { key: "two", value: "2" },
            ],
          }
        : {}),
    })),
  };
  const client = fake<SolarClient>({
    timeZone: "Africa/Lagos",
    device: async (sn: string) => ({
      deviceSn: sn,
      deviceType: sn === "battery" ? "BP" : "OG",
      deviceModel: "fixture",
      plantId: "fixture",
    }),
    request: async (
      path: string,
      body: import("../helpers/fakes.js").CommandBody,
      options: { allowRetry?: boolean },
    ) => {
      if (path.endsWith("get_command_product_setting_config")) return config;
      if (path.endsWith("get_product_setting_permission_config"))
        return [{ useType: 1, params: fields.map((name) => ({ name })) }];
      if (path.endsWith("get_command_setting_original_value"))
        return {
          ...values,
          dateTime: new Date(time).toLocaleString("sv-SE", { timeZone: "Africa/Lagos" }),
          timezone: "UTC+01:00",
          dataTime: new Date(time + 7 * 3600000).toLocaleString("sv-SE", {
            timeZone: "Africa/Lagos",
          }),
        };
      if (path.endsWith("create_setting_command")) {
        sends++;
        assert.equal(options.allowRetry, false);
        assert.equal(body.deviceCommands.length, 1);
        return [{ id: "receipt" }];
      }
      if (path.endsWith("get_device_command_status")) return { result };
      throw new Error("unexpected endpoint");
    },
  });
  const records = new Map();
  const controls = new InverterControls(client, {
    get: (k: VendorData) => records.get(k),
    put: (k: VendorData, v: VendorData) => records.set(k, structuredClone(v)),
    now: () => time,
  });
  return {
    client,
    controls,
    values,
    config,
    records,
    sends: () => sends,
    tick: (n: number) => {
      time += n;
    },
    result: (v: VendorData) => {
      result = v;
    },
  };
}
test("Read settings retains model limits; unsupported devices and fields fail closed", async () => {
  const f = fixture();
  const s = await readSettings(f.client, "inverter");
  assert.equal(s.settings.length, 4);
  assert.equal(s.settings[0]!.max, 120);
  assert.ok(Math.abs(Date.parse(s.observedAt!) - Date.now()) < 2000);
  await assert.rejects(readSettings(f.client, "battery"), /Only inverter/);
  assert.throws(() => validateChange(s, "factory_reset", 1), /not supported/);
  for (const value of [0, 121, 10.5, NaN, Infinity])
    assert.throws(() => validateChange(s, "max_charging_current", value));
  assert.throws(() => validateChange(s, "charging_priority", 3), /listed option/);
  assert.throws(() => validateChange(s, "max_charging_current", 20), /cannot exceed/);
  f.config.compressMetadataList[0]!.rangeControl = { triggerModify: {} };
  assert.equal((await readSettings(f.client, "inverter")).settings[0]!.writable, false);
});
test("Preparation is non-mutating; apply submits exact single command once", async () => {
  const f = fixture();
  const p = await f.controls.prepare({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  assert.equal(p.before, 30);
  assert.equal(p.state, "awaiting_owner_approval");
  assert.equal(f.sends(), 0);
  assert.equal((p as unknown as Plan).command, undefined);
  const results = await Promise.allSettled([f.controls.apply(p.id), f.controls.apply(p.id)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(f.sends(), 1);
  await assert.rejects(f.controls.apply(p.id), /already processed/);
});
test("Expired and stale previews never send commands", async () => {
  const f = fixture();
  const p = await f.controls.prepare({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  f.tick(300001);
  await assert.rejects(f.controls.apply(p.id), /expired/);
  assert.equal(f.sends(), 0);
  const q = await f.controls.prepare({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  f.values.maccurr = 35;
  assert.equal((await f.controls.apply(q.id)).state, "rejected");
  assert.equal(f.sends(), 0);
});
test("Network ambiguity is recorded and never resubmitted", async () => {
  const f = fixture(),
    request = f.client.request;
  f.client.request = async (...a) => {
    if (a[0]!.endsWith("create_setting_command")) throw new Error("timeout");
    return request(...a);
  };
  const p = await f.controls.prepare({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  assert.equal((await f.controls.apply(p.id)).state, "uncertain");
  await assert.rejects(f.controls.apply(p.id), /already processed/);
});
test("Acknowledgment and matching cached values are insufficient without fresh read-back", async () => {
  const f = fixture();
  const p = await f.controls.prepare({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  await f.controls.apply(p.id);
  f.result(1);
  f.values.maccurr = 40;
  let status = await f.controls.status(p.id);
  assert.equal(status.verified, false);
  assert.equal(status.state, "device_acknowledged");
  f.tick(2000);
  status = await f.controls.status(p.id);
  assert.equal(status.state, "verified");
  assert.equal(status.verified, true);
});
test("Writes disable request auth and frequency retries", async () => {
  for (const code of [401, 500]) {
    let sends = 0;
    const c = new FelicityClient({
      fetcher: fake<typeof fetch>(async () => {
        sends++;
        return { ok: true, json: async () => ({ code, message: "too many requests" }) };
      }),
    });
    c.token = "fixture";
    c.expiry = Date.now() + 60000;
    await assert.rejects(
      c.request("/deviceCommand/create_setting_command", {}, { allowRetry: false }),
    );
    assert.equal(sends, 1);
  }
});
test("Direct charging changes are limited to current settings, validated and single-submit", async () => {
  const f = fixture();
  await assert.rejects(
    f.controls.setChargingCurrent({ deviceSn: "inverter", setting: "output_priority", value: 2 }),
    /Only charging-current/,
  );
  await assert.rejects(
    f.controls.setChargingCurrent({
      deviceSn: "inverter",
      setting: "max_charging_current",
      value: 20,
    }),
    /cannot exceed/,
  );
  assert.equal(f.sends(), 0);
  const p = await f.controls.setChargingCurrent({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  assert.equal(p.state, "submitted");
  assert.equal(f.sends(), 1);
  await assert.rejects(f.controls.apply(p.id), /already processed/);
  assert.equal(f.sends(), 1);
});
test("Chat confirmation must match the entire plan and cannot authorize device actions", async () => {
  const f = fixture();
  const p = await f.controls.prepare({
    deviceSn: "inverter",
    setting: "output_priority",
    value: 2,
  });
  const args = {
    changeId: p.id,
    deviceSn: p.deviceSn,
    setting: p.setting,
    before: p.before,
    value: p.value,
    confirmed: true as const,
  };
  for (const mismatch of [
    { confirmed: false },
    { deviceSn: "other" },
    { setting: "charging_priority" },
    { before: 0 },
    { value: 1 },
  ])
    await assert.rejects(
      f.controls.confirmChange(
        fake<import("../../src/domain/types.js").ConfirmArgs>({ ...args, ...mismatch }),
      ),
      /confirmation|Confirmation/,
    );
  assert.equal(f.sends(), 0);
  const stored = f.records.get("control:" + p.id);
  stored.operation = "action";
  f.records.set("control:" + p.id, stored);
  await assert.rejects(f.controls.confirmChange(args), /owner review page/);
  stored.operation = "setting";
  stored.setting = "cevlog";
  f.records.set("control:" + p.id, stored);
  await assert.rejects(
    f.controls.confirmChange({ ...args, setting: "cevlog" }),
    /owner review page/,
  );
  stored.setting = p.setting;
  f.records.set("control:" + p.id, stored);
  assert.equal((await f.controls.confirmChange(args)).state, "submitted");
  await assert.rejects(f.controls.confirmChange(args), /already processed/);
  assert.equal(f.sends(), 1);
});
test("Direct changes preserve stale-state and uncertain-submission protections", async () => {
  const f = fixture(),
    request = f.client.request;
  f.client.request = fake<typeof f.client.request>(async (path: string, ...args: unknown[]) => {
    const result = await request(
      path,
      args[0],
      args[1] as import("../../src/domain/types.js").RequestOptions,
    );
    if (path.endsWith("get_command_setting_original_value"))
      return { ...(result as Record<string, unknown>), dateTime: "2000-01-01 00:00:00" };
    return result;
  });
  assert.equal(
    (
      await f.controls.setChargingCurrent({
        deviceSn: "inverter",
        setting: "max_grid_charging_current",
        value: 40,
      })
    ).state,
    "rejected",
  );
  assert.equal(f.sends(), 0);
  f.client.request = fake<typeof f.client.request>(async (path: string, ...args: unknown[]) => {
    if (path.endsWith("create_setting_command")) throw new Error("timeout");
    return request(path, args[0], args[1] as import("../../src/domain/types.js").RequestOptions);
  });
  const p = await f.controls.setChargingCurrent({
    deviceSn: "inverter",
    setting: "max_grid_charging_current",
    value: 40,
  });
  assert.equal(p.state, "uncertain");
  await assert.rejects(f.controls.apply(p.id), /already processed/);
});
