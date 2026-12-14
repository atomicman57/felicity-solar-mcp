// Generated from src/lib/dates.ts; run npm run build:browser.
export const DEFAULT_TIME_ZONE = "Africa/Lagos";
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const isCalendarDate = (value) => typeof value === "string" &&
    DATE_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value + "T00:00:00Z")) &&
    new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
export const localDate = (now = new Date(), timeZone = DEFAULT_TIME_ZONE) => now.toLocaleDateString("en-CA", { timeZone });
