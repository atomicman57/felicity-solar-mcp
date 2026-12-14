import { z } from "zod";
import { ValidationError } from "./errors.js";
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError("Invalid request parameters.");
  return result.data;
}
