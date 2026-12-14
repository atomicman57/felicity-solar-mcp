// Browser assets are preserved byte-for-byte; type their shared analytical API here.
declare module "*public/supply.js" {
  export function supplySummary(
    dashboard: unknown,
    now?: Date,
  ): {
    solarKw: number | null;
    gridKw: number | null;
    totalKw: number | null;
    solarKwh: number | null;
    gridKwh: number | null;
    totalKwh: number | null;
    batteryKw: number | null;
    gridKnownHours: number;
    observedAt: string | null;
  };
}
declare module "*public/power.js" {
  export function powerRecord(
    samples: unknown,
    limit?: number,
  ): { hours: { on: number; unknown: number; generator: number; inferred: number }[] };
  export function gridEnergy(
    samples: unknown,
    limit?: number,
  ): { kwh: number | null; knownHours: number };
}
