import type { PeriodKind } from "./concepts";
import type { SecFact } from "./types";

export const MS_PER_DAY = 86_400_000;
/** A fiscal year is 52 or 53 weeks (364 or 371 days); allow slack for calendar-year filers and odd cases. */
export const ANNUAL_MIN_DAYS = 350;
export const ANNUAL_MAX_DAYS = 380;
/** Annual reports only: 10-K, 10-K/A, 10-K405, ... Quarterly (10-Q) data is never used. */
export const ANNUAL_FORM = /^10-K/i;

export function daysBetween(start: string, end: string): number {
  return (Date.parse(end) - Date.parse(start)) / MS_PER_DAY;
}

/** True for values from an annual report covering a full fiscal year (durations) or a year-end balance (instants). */
export function isAnnualFact(fact: SecFact, kind: PeriodKind): boolean {
  if (!ANNUAL_FORM.test(fact.form)) return false;
  if (typeof fact.val !== "number" || !Number.isFinite(fact.val)) return false;
  if (kind === "duration") {
    if (!fact.start) return false;
    const days = daysBetween(fact.start, fact.end);
    return days >= ANNUAL_MIN_DAYS && days <= ANNUAL_MAX_DAYS;
  }
  return !fact.start;
}
