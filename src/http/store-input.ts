import { z } from "zod";
import { isCalendarDate } from "../lib/dates.js";
import { READ_METHODS } from "../domain/types.js";
export const calendarDate = z.string().refine(isCalendarDate);
const id = z.string().min(1).max(100);
const numeric = z.number().finite().nullable();
// Retain archived optional fields and vendor data; validate fields the analysis consumes.
export const sampleSchema = z
  .object({
    date: z.string(),
    time: z.string(),
    minute: z.number().int().min(0).max(1439),
    pv: numeric.optional().transform((value) => value ?? null),
    grid: numeric.optional().transform((value) => value ?? null),
    load: numeric.optional().transform((value) => value ?? null),
    soc: numeric.optional().transform((value) => value ?? null),
    gridOn: z
      .boolean()
      .nullish()
      .transform((value) => value ?? null),
    voltage: numeric.optional(),
    temp: numeric.optional(),
    charge: numeric.optional(),
    discharge: numeric.optional(),
  })
  .passthrough();
export const importSchema = z.object({
  plantId: id,
  days: z
    .array(
      z.object({
        date: calendarDate,
        samples: z.array(sampleSchema).max(300),
        pvKwh: z.unknown().optional(),
      }),
    )
    .max(180),
});
export const syncSchema = z.object({
  days: z.number().optional(),
  start: calendarDate.optional(),
  end: calendarDate.optional(),
  plant: id.optional(),
});
export const rpcSchema = z.object({
  method: z.enum(READ_METHODS),
  args: z.array(z.unknown()).optional(),
});
export const chartQuerySchema = z.object({
  plantId: id.optional(),
  deviceSn: id.optional(),
  date: calendarDate,
  period: z.enum(["hour", "month", "year"]).optional(),
  kind: z.enum(["power", "soc", "energy"]).optional(),
  fields: z.array(z.string()).optional(),
});
export const requestOptionsSchema = z.object({ method: z.enum(["GET", "POST"]).optional() });
export const stringArgSchema = z.string().min(1).max(2048);
export const deviceArgSchema = id.optional();
export const limitSchema = z.object({ key: z.string().min(1) });
const prepare = { deviceSn: id, setting: id, value: z.union([z.number().finite(), z.string()]) };
export const controlSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), args: z.object({ deviceSn: id }) }),
  z.object({ action: z.literal("prepare"), args: z.object(prepare) }),
  z.object({ action: z.literal("setChargingCurrent"), args: z.object(prepare) }),
  z.object({
    action: z.literal("confirmChange"),
    args: z.object({
      changeId: z.string().uuid(),
      ...prepare,
      before: z.union([z.number().finite(), z.string(), z.null()]),
      confirmed: z.literal(true),
    }),
  }),
  ...(["review", "apply", "status"] as const).map((action) =>
    z.object({ action: z.literal(action), args: z.object({ changeId: z.string().uuid() }) }),
  ),
]);
