import type { Device, Snapshot } from "./types.js";
// Published nominal energies: https://www.felicitysolar.com/product/fla48500/
// https://us.felicitysolar.com/product/fla48200/
const capacities: Record<string, number> = { FLA48500: 25, FLA48200: 10 };
const number = (v: unknown) =>
  v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
export function batteryRuntime(
  devices: Device[],
  snapshots: (Snapshot | null)[],
  now = new Date(),
) {
  const reservePercent = 1,
    efficiency = 0.9;
  const banks = devices
    .filter((d) => d.deviceType === "OG")
    .map((inv) => {
      const batteries = devices.filter(
        (b) => b.deviceType === "BP" && String(b.parentId) === String(inv.id),
      );
      const capacityKwh =
        batteries.length && batteries.every((b) => capacities[b.deviceModel ?? ""])
          ? batteries.reduce((sum, b) => sum + capacities[b.deviceModel ?? ""]!, 0)
          : null;
      const raw = snapshots.find(
        (s) => String(s?.device?.deviceSn) === String(inv.deviceSn),
      )?.snapshot;
      const observedAt = raw?.dataTimeStr ? raw.dataTimeStr.replace(" ", "T") + "+01:00" : null;
      const age = +now - new Date(observedAt ?? NaN).getTime(),
        fresh = observedAt && Number.isFinite(age) && age >= -60000 && age <= 900000;
      const soc = number(raw?.emsSoc),
        loadWatts = number(raw?.acTotalOutActPower);
      const valid =
        fresh &&
        capacityKwh &&
        soc !== null &&
        soc >= 0 &&
        soc <= 100 &&
        loadWatts !== null &&
        loadWatts >= 0;
      const usableKwh = valid
        ? ((capacityKwh * Math.max(0, soc - reservePercent)) / 100) * efficiency
        : null;
      const hours = valid && loadWatts > 0 ? usableKwh! / (loadWatts / 1000) : null;
      return {
        id: String(inv.deviceSn),
        name: inv.alias?.trim() || inv.deviceModel,
        capacityKwh,
        soc,
        loadWatts,
        observedAt,
        hours,
        status: !valid
          ? "unavailable"
          : soc <= reservePercent
            ? "reserve"
            : loadWatts === 0
              ? "idle"
              : "estimated",
      };
    });
  const complete = banks.length && banks.every((b) => b.status !== "unavailable");
  const active = banks.filter((b) => b.hours !== null);
  return {
    reservePercent,
    efficiency,
    banks,
    hours: complete && active.length ? Math.min(...active.map((b) => b.hours!)) : null,
    status: !complete
      ? "unavailable"
      : banks.some((b) => b.status === "reserve")
        ? "reserve"
        : active.length
          ? "estimated"
          : "idle",
  };
}
