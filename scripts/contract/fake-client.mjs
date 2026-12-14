// Freeze the pre-rewrite synthetic vendor curve: libm Math.sin() differs in its
// last digits on macOS ARM versus Linux. Only inputs are frozen; expectations
// remain the immutable original JavaScript wire results.
import solarCurve from './solar-curve.json' with {type:'json'};
// Deterministic stand-in for FelicityClient used to record and replay the MCP
// contract. All identifiers are synthetic. Behaviour depends only on the fixed
// clock installed by the caller.
const OBS = "2026-11-02 10:55:00"; // device-local (UTC+01:00), 5 minutes before the fixed clock

const series = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const times = series(288, (i) => `${String(Math.floor(i / 12)).padStart(2, "0")}:${String((i % 12) * 5).padStart(2, "0")}`);

export function fakeClient(variant = "ok") {
  const calls = [];
  const fail = (what) => {
    throw new Error(`Synthetic ${what} failure`);
  };
  const devices = [
    { id: "inv-1", deviceSn: "INV-A", deviceType: "OG", plantId: "plant-1", alias: "House", deviceModel: "IVEM8048" },
    { id: "inv-2", deviceSn: "INV-B", deviceType: "OG", plantId: "plant-1", alias: "", deviceModel: "IVEM6048" },
    { id: "bat-1", deviceSn: "BAT-A", deviceType: "BP", plantId: "plant-1", parentId: "inv-1", alias: "Bank", deviceModel: "FLA48500" },
  ];
  const snapshotOf = (sn) => ({
    "INV-A": { dataTimeStr: OBS, timeZone: "UTC+01:00", acRInVolt: "231", emsSoc: "64", pvTotalPower: "1800", acTotalOutActPower: "700", acTtlInpower: "120", reportFreq: 300, password: "x" },
    "INV-B": { dataTimeStr: OBS, acRInVolt: "", emsSoc: "60", pvTotalPower: "900", acTotalOutActPower: "300", reportFreq: 300 },
    "BAT-A": { dataTimeStr: OBS, battSoc: "64", bmsPower: "1500", bmsChargingState: "1", battCurr: "30", battVolt: "52", BMSLCCurr: "100" },
  })[sn];
  return {
    calls,
    timeZone: variant === "other-tz" ? "Europe/Berlin" : "Africa/Lagos",
    stamp: () => "2026-11-02 11:00:00",
    async plants() {
      calls.push(["plants"]);
      if (variant === "error") fail("plants");
      return { items: [{ id: "plant-1", plantName: "Fixture plant", token: "secret" }], complete: true };
    },
    async plant(id) {
      calls.push(["plant", id]);
      if (id !== "plant-1") throw new Error("Plant is not accessible to this account.");
      return { id, timeZone: "UTC+01:00", capacity: 10 };
    },
    async devices(plantId) {
      calls.push(["devices", plantId ?? null]);
      return { items: devices.filter((d) => !plantId || d.plantId === plantId), complete: true };
    },
    async device(sn) {
      calls.push(["device", sn]);
      const d = devices.find((x) => x.deviceSn === sn);
      if (!d) throw new Error("Device is not accessible to this account.");
      return d;
    },
    async snapshot(sn) {
      calls.push(["snapshot", sn]);
      if (variant === "snapshot-error" && sn === "INV-B") fail("snapshot");
      const d = devices.find((x) => x.deviceSn === sn);
      if (!d) throw new Error("Device is not accessible to this account.");
      return { device: d, fetchedAt: "2026-11-02T10:00:00.000Z", snapshot: snapshotOf(sn) };
    },
    async chart(args) {
      calls.push(["chart", args]);
      if (args.kind === "soc")
        return { dataTime: times, storageMateDTOS: [{ field: "emsSoc", data: series(288, (i) => String(Math.max(5, 80 - (i % 100)))) }] };
      if (args.deviceSn)
        return {
          dataTime: times,
          storageMateDTOS: [
            { field: "acRInVolt", data: series(288, (i) => (i % 48 < 20 ? "0" : "230")) },
            { field: "devTempMin", data: series(288, (i) => String(30 + (i % 7))) },
          ],
        };
      return {
        pvOutputKwh: args.date === "2026-10-30" ? "" : 12.5,
        dataTime: times,
        storageMateDTOS: [
          { field: "pvElectricity", data: solarCurve },
          { field: "gridInput", data: series(288, (i) => (i % 48 < 20 ? "0" : "150")) },
          { field: "backupLoad", data: series(288, (i) => String(400 + (i % 10) * 20)) },
          { field: "batteryCharging", data: series(288, (i) => (i >= 90 && i < 180 ? "600" : "0")) },
          { field: "batteryDischarge", data: series(288, (i) => (i < 72 ? "300" : "0")) },
        ],
      };
    },
    async request(endpoint, body, options) {
      calls.push(["request", endpoint, body ?? null, options ?? null]);
      if (variant === "error") fail("request");
      if (endpoint.startsWith("/deviceCommand/get_command_product_setting_config"))
        return {
          mapping: { fieldName: "f", showNameEn: "n", min: "a", max: "b", unit: "u", editEnable: "e", showEnable: "s", dataHandlerType: "d", componentType: "c", paramType: "p", groupId: "g", useType: "t", enumList: "l", magnification: "m", precisions: "r" },
          compressMetadataList: [
            { f: "mccur", n: "Max charging current", a: 10, b: 120, u: "A", e: 1, s: 1, d: 0, c: 0, p: 0, g: 1, t: 0, m: 0, r: 0 },
            { f: "maccurr", n: "Max grid charging current", a: 2, b: 100, u: "A", e: 1, s: 1, d: 0, c: 0, p: 0, g: 1, t: 0, m: 0, r: 0 },
            { f: "ospri", n: "Output priority", e: 1, s: 1, d: 0, c: 1, p: 0, g: 2, t: 0, l: [{ key: "UTI", value: 0 }, { key: "SBU", value: 2 }] },
            { f: "locked", n: "Locked", e: 0, s: 1, d: 0, c: 0, p: 0, g: 2, t: 0, a: 0, b: 1 },
          ],
        };
      if (endpoint.startsWith("/productSettingPermissionConfig"))
        return [{ realName: "Battery", useType: 0, params: [{ name: "mccur" }, { name: "maccurr" }, { name: "ospri" }, { name: "locked" }] }];
      if (endpoint.startsWith("/deviceCommand/get_command_setting_original_value"))
        return { mccur: "80", maccurr: "30", ospri: "2", locked: "1", dateTime: "2026-11-02 10:58:00", timezone: "UTC+01:00" };
      return { endpoint, body: body ?? null, dataList: [], total: 0 };
    },
  };
}

/** Controls doubles: every method echoes its arguments so routing is observable. */
export function fakeControls(kind) {
  const echo = (name) => async (args) => ({ control: name, args, id: "33333333-3333-4333-8333-333333333333", state: "awaiting_owner_approval" });
  if (kind === "local") return { read: echo("read"), prepare: echo("prepare"), status: echo("status") };
  if (kind === "cloud")
    return {
      read: echo("read"),
      prepare: echo("prepare"),
      status: echo("status"),
      setChargingCurrent: echo("setChargingCurrent"),
      confirmChange: echo("confirmChange"),
    };
  return null;
}
