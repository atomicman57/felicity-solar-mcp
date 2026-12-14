import { z } from "zod";
import { ProviderError } from "../lib/errors.js";
/** Never include Zod input/issues: upstream values can contain credentials or IDs. */
export function parseVendor<T>(schema: z.ZodType<T>, value: unknown, kind: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ProviderError(`Unexpected Felicity ${kind} response.`);
  return result.data;
}
export const envelopeSchema = z.object({
  code: z.number().int(),
  message: z.string().optional(),
  data: z.unknown().optional(),
});
export const commandReceiptsSchema = z
  .array(z.object({ id: z.union([z.string().min(1), z.number().finite()]) }).passthrough())
  .min(1);
export const commandStatusSchema = z.object({ result: z.number().int().optional() }).passthrough();
const identifier = z.union([z.string(), z.number().finite()]);
export const deviceSchema = z
  .object({
    deviceSn: z.string().min(1),
    deviceType: z.string().min(1),
    deviceModel: z.string().optional(),
    id: identifier.optional(),
    plantId: identifier.optional(),
    parentId: identifier.optional(),
    alias: z.string().optional(),
  })
  .passthrough();
export const plantSchema = z
  .object({
    id: identifier,
    plantName: z.string().optional(),
    timeZone: z.string().optional(),
    timeZoneStr: z.string().optional(),
    timezone: z.string().optional(),
  })
  .passthrough();
export const telemetrySchema = z
  .object({ timeZone: z.string().optional(), dataTimeStr: z.string().optional() })
  .catchall(z.unknown())
  .nullable();
export const chartSchema = z
  .object({
    dataTime: z.array(z.string()).optional(),
    storageMateDTOS: z
      .array(z.object({ field: z.string(), data: z.array(z.unknown()).optional() }).passthrough())
      .optional(),
    pvOutputKwh: z.unknown().optional(),
  })
  .passthrough();
