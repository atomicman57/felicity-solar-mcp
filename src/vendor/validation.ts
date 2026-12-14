import { z } from "zod";
import { ProviderError } from "../lib/errors.js";
/** Never include Zod input/issues: upstream values can contain credentials or IDs. */
export function parseVendor<T>(schema: z.ZodType<T>, value: unknown, kind: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ProviderError(`Unexpected Felicity ${kind} response.`);
  return result.data;
}
/** Vendor READ fields use null and omission interchangeably. */
export function optionalVendor<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === null ? undefined : value), schema.optional());
}
export const envelopeSchema = z.object({
  code: z.number().int(),
  message: optionalVendor(z.string()),
  data: optionalVendor(z.unknown()),
});
export const commandReceiptsSchema = z
  .array(z.object({ id: z.union([z.string().min(1), z.number().finite()]) }).passthrough())
  .min(1);
export const commandStatusSchema = z
  .object({ result: optionalVendor(z.number().int()) })
  .passthrough();
const identifier = z.union([z.string(), z.number().finite()]);
export const deviceSchema = z
  .object({
    deviceSn: z.string().min(1),
    deviceType: z.string().min(1),
    deviceModel: optionalVendor(z.string()),
    id: optionalVendor(identifier),
    plantId: optionalVendor(identifier),
    parentId: optionalVendor(identifier),
    alias: optionalVendor(z.string()),
  })
  .passthrough();
export const plantSchema = z
  .object({
    id: identifier,
    plantName: optionalVendor(z.string()),
    timeZone: optionalVendor(z.string()),
    timeZoneStr: optionalVendor(z.string()),
    timezone: optionalVendor(z.string()),
  })
  .passthrough();
export const telemetrySchema = z
  .object({ timeZone: optionalVendor(z.string()), dataTimeStr: optionalVendor(z.string()) })
  .catchall(z.unknown())
  .nullable();
export const chartSchema = z
  .object({
    dataTime: optionalVendor(z.array(z.string())),
    storageMateDTOS: optionalVendor(
      z.array(
        z.object({ field: z.string(), data: optionalVendor(z.array(z.unknown())) }).passthrough(),
      ),
    ),
    pvOutputKwh: optionalVendor(z.unknown()),
  })
  .passthrough();
