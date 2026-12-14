export function historyDates(
  { start, end, days = 30 }: { start?: string | null; end?: string | null; days?: number },
  today: string,
) {
  const valid = (s: unknown): s is string =>
    typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s + "T12:00:00Z")) &&
    new Date(s + "T12:00:00Z").toISOString().slice(0, 10) === s;
  end = end ?? today;
  if (!valid(end) || end > today) throw new Error("Choose an end date on or before today.");
  if (start === undefined) {
    if (!Number.isInteger(days) || days < 1)
      throw new Error("Choose a positive whole number of days.");
    start = new Date(Date.parse(end + "T12:00:00Z") - (days - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  if (!valid(start) || start > end)
    throw new Error("Choose a valid start date on or before the end date.");
  const count =
    Math.round((Date.parse(end + "T12:00:00Z") - Date.parse(start + "T12:00:00Z")) / 86400000) + 1;
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(start + "T12:00:00Z") + i * 86400000).toISOString().slice(0, 10),
  );
}
