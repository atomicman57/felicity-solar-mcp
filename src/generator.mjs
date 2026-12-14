import { env } from "node:process";

export function getNoUtilityDays(value = env.FELICITY_NO_UTILITY_DAYS ?? "") {
  return new Set(value.split(",").map((entry) => entry.trim()).filter(Boolean));
}
