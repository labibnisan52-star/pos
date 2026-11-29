/**
 * Reporting periods, resolved in the shop's timezone (Asia/Dhaka) as
 * inclusive YYYY-MM-DD date ranges. The database buckets every transaction by
 * its Dhaka-local date, so client and server always agree on "today".
 *
 * Weeks start on Saturday (the Bangladesh business week).
 */

export type PeriodPreset = "today" | "week" | "month" | "year" | "all" | "custom";

export const PERIOD_PRESETS: PeriodPreset[] = ["today", "week", "month", "year", "all", "custom"];

export interface DateRange {
  from: string | null;
  to: string | null;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Today's date in Asia/Dhaka as YYYY-MM-DD. */
export function dhakaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function toUtcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

export function addDays(iso: string, days: number): string {
  const d = toUtcDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function monthEnd(iso: string): string {
  const d = toUtcDate(monthStart(iso));
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

export function addMonths(iso: string, months: number): string {
  const d = toUtcDate(monthStart(iso));
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcDate(to).getTime() - toUtcDate(from).getTime()) / 86_400_000);
}

export function resolvePeriod(
  preset: PeriodPreset,
  custom?: { from?: string | null; to?: string | null },
  now: Date = new Date()
): DateRange {
  const today = dhakaToday(now);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "week": {
      const dow = toUtcDate(today).getUTCDay(); // 0 = Sunday … 6 = Saturday
      const sinceSaturday = (dow + 1) % 7;
      return { from: addDays(today, -sinceSaturday), to: today };
    }
    case "month":
      return { from: monthStart(today), to: today };
    case "year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all":
      return { from: null, to: null };
    case "custom": {
      let from = isIsoDate(custom?.from) ? custom!.from! : null;
      let to = isIsoDate(custom?.to) ? custom!.to! : null;
      if (from && to && from > to) [from, to] = [to, from];
      return { from, to };
    }
  }
}

/** Daily buckets for short ranges, monthly otherwise. */
export function chooseBucket(range: DateRange, today: string = dhakaToday()): "day" | "month" {
  if (!range.from) return "month";
  return daysBetween(range.from, range.to ?? today) <= 62 ? "day" : "month";
}
