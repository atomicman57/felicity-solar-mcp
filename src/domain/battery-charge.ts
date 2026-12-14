import type { Device, Snapshot } from "./types.js";
const capacities: Record<string, number> = { FLA48500: 25, FLA48200: 10 };
const num = (v: unknown) =>
  v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
// DC power measured at the battery; allow 10% for storage losses. Charging
// tapers near full, so this is a constant-rate estimate, not a finish promise.
export function batteryCharge(devices: Device[], snapshots: (Snapshot | null)[], now = new Date()) {
  const efficiency = 0.9;
  const banks = devices
    .filter((d) => d.deviceType === "BP")
    .map((b) => {
      const raw = snapshots.find(
        (s) => String(s?.device?.deviceSn) === String(b.deviceSn),
      )?.snapshot;
      const observedAt = raw?.dataTimeStr ? raw.dataTimeStr.replace(" ", "T") + "+01:00" : null;
      const age = +now - new Date(observedAt ?? NaN).getTime(),
        fresh = observedAt && Number.isFinite(age) && age >= -60000 && age <= 900000;
      const soc = num(raw?.battSoc ?? raw?.emsSoc),
        watts = num(raw?.bmsPower),
        capacityKwh = capacities[b.deviceModel ?? ""] ?? null;
      const valid =
        fresh && capacityKwh && soc !== null && soc >= 0 && soc <= 100 && watts !== null;
      const charging = valid && watts! > 0 && num(raw?.bmsChargingState) === 1;
      const status = !valid
        ? "unavailable"
        : soc === 100
          ? "full"
          : charging
            ? "charging"
            : "not_charging";
      const hours =
        status === "full"
          ? 0
          : charging
            ? (capacityKwh * (100 - soc)) / 100 / ((watts / 1000) * efficiency)
            : null;
      const inverter = devices.find(
        (d) => d.deviceType === "OG" && String(d.id) === String(b.parentId),
      );
      const current = num(raw?.battCurr),
        voltage = num(raw?.battVolt),
        bmsLimit = num(raw?.BMSLCCurr ?? raw?.bmslccurr);
      const chargingAmps =
        !fresh || current === null
          ? null
          : watts! > 0 && num(raw?.bmsChargingState) === 1 && current >= 0
            ? current
            : watts !== null && watts <= 0 && current <= 0 && num(raw?.bmsChargingState) !== 1
              ? 0
              : null;
      return {
        chargingAmps,
        voltage: fresh ? voltage : null,
        maxChargingAmps: fresh && bmsLimit! > 0 ? bmsLimit : null,
        batteryName: b.alias?.trim() || b.deviceModel,
        model: b.deviceModel,
        inverterId: inverter?.deviceSn ?? null,
        id: String(b.deviceSn),
        name: inverter?.alias?.trim() || b.alias?.trim() || b.deviceModel,
        capacityKwh,
        soc,
        chargingWatts: charging ? watts : null,
        observedAt,
        hours,
        status,
      };
    });
  const charging = banks.some((b) => b.status === "charging");
  const complete = banks.length && banks.every((b) => ["charging", "full"].includes(b.status));
  const status = complete
    ? charging
      ? "charging"
      : "full"
    : banks.some((b) => b.status === "unavailable") || !banks.length
      ? "unavailable"
      : charging
        ? "partial"
        : "not_charging";
  const total = (field: "chargingAmps" | "maxChargingAmps") =>
    banks.length && banks.every((b) => b[field] !== null)
      ? banks.reduce((n, b) => n + b[field]!, 0)
      : null;
  return {
    totalChargingAmps: total("chargingAmps"),
    totalMaxChargingAmps: total("maxChargingAmps"),
    hours: complete ? Math.max(...banks.map((b) => b.hours!)) : null,
    status,
    charging,
    efficiency,
    banks,
  };
}
