import type { VendorData } from "../domain/types.js";
// Remove authentication material from nested vendor objects before returning data.
export function redact(value: unknown): VendorData {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !/password|passwd|token|secret|authorization|cookie|api.?key/i.test(k))
        .map(([k, v]) => [k, redact(v)]),
    );
  return value;
}
