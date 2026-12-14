import { normalizeLiveSnapshots } from "./analytics.js";
import type { Device, Snapshot } from "./types.js";

// Match by serial number, never by response order. Battery device power is not
// inverter output load. A missing/stale inverter must not reduce the total.
export function widgetLoads(
  devices: Device[],
  snapshots: (Snapshot | null | undefined)[],
  now = new Date(),
) {
  const bySerial = new Map(
    snapshots
      .filter((x): x is Snapshot => x != null)
      .map((x) => [String(x.device?.deviceSn), x.snapshot]),
  );
  const inverterLoads = devices
    .filter((d) => d.deviceType === "OG")
    .sort((a, b) => String(a.deviceSn).localeCompare(String(b.deviceSn)))
    .map((device, index) => {
      const live = normalizeLiveSnapshots([bySerial.get(String(device.deviceSn))], now);
      const watts = live?.load;
      return {
        id: String(device.deviceSn),
        name: String(device.alias || device.deviceModel || `Inverter ${index + 1}`)
          .trim()
          .replace(/\s+/g, " "),
        model: device.deviceModel ?? null,
        loadWatts: watts !== null && watts !== undefined && watts >= 0 ? watts : null,
        observedAt: live?.observedAt ?? null,
      };
    });
  const complete = inverterLoads.length > 0 && inverterLoads.every((x) => x.loadWatts !== null);
  return {
    inverterLoads,
    loadWatts: complete ? inverterLoads.reduce((sum, x) => sum + x.loadWatts!, 0) : null,
  };
}
