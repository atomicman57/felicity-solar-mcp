import { ValidationError } from "../lib/errors.js";
import { isCalendarDate } from "../lib/dates.js";
export function historyDates(
  {
    start,
    end,
    days = 30,
  }: { start?: string | null | undefined; end?: string | null | undefined; days?: number },
  today: string,
) {
  end = end ?? today;
  if (!isCalendarDate(end) || end > today)
    throw new ValidationError("Choose an end date on or before today.");
  if (start === undefined) {
    if (!Number.isInteger(days) || days < 1)
      throw new ValidationError("Choose a positive whole number of days.");
    start = new Date(Date.parse(end + "T12:00:00Z") - (days - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  if (!isCalendarDate(start) || start > end)
    throw new ValidationError("Choose a valid start date on or before the end date.");
  const count =
    Math.round((Date.parse(end + "T12:00:00Z") - Date.parse(start + "T12:00:00Z")) / 86400000) + 1;
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(start + "T12:00:00Z") + i * 86400000).toISOString().slice(0, 10),
  );
}
