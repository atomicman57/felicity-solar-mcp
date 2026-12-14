// Browser assets are preserved byte-for-byte; type their shared analytical API here.
declare module "*public/supply.js" {
  export function supplySummary(
    dashboard: unknown,
    now?: Date,
  ): import("./domain/types.js").VendorData;
}
declare module "*public/power.js" {
  export function powerRecord(
    samples: unknown,
    limit?: number,
  ): import("./domain/types.js").VendorData;
  export function gridEnergy(
    samples: unknown,
    limit?: number,
  ): import("./domain/types.js").VendorData;
}
