import type { AnnualRecord } from "./types";

/**
 * Gate in front of every scorer: may this company be scored on its as-of records?
 * Pure: no DB, no network. Takes the records from buildRecords (oldest first).
 *
 * Rules (decided 2026-11-25):
 * - No records: not scorable (normal for new registrants, not an error).
 * - Newest record unusable (an error-level issue): not scorable.
 * - Newest record has STALE_SERIES (a recent 10-K appears to be missing): not scorable.
 *   Shown to the user as stale data instead of ranking the company on old numbers.
 * Only the NEWEST record decides. Older records can carry warnings without blocking.
 * A company that is not scorable can still get prices (see price-universe.ts).
 */

export type ScorabilityStatus =
  | "ok"
  | "no_records"
  | "newest_unusable"
  | "stale_data";

export interface Scorability {
  status: ScorabilityStatus;
  scorable: boolean;
  /** Human-readable explanation for the UI; null when scorable. */
  reason: string | null;
  newestPeriodEnd: string | null;
  /** Usable records in the window, so a scorer can apply its own minimum history. */
  usableRecords: number;
}

type RecordLike = Pick<AnnualRecord, "periodEnd" | "usable" | "issues">;

export function assessScorability(records: RecordLike[]): Scorability {
  const usableRecords = records.filter((record) => record.usable).length;
  const newest = records[records.length - 1];
  if (!newest) {
    return {
      status: "no_records",
      scorable: false,
      reason: "No annual records (no 10-K facts available yet).",
      newestPeriodEnd: null,
      usableRecords,
    };
  }
  const base = { newestPeriodEnd: newest.periodEnd, usableRecords };

  if (!newest.usable) {
    const errors = newest.issues
      .filter((issue) => issue.level === "error")
      .map((issue) => issue.code)
      .join(", ");
    return {
      ...base,
      status: "newest_unusable",
      scorable: false,
      reason: `Newest annual record (${newest.periodEnd}) is unusable: ${errors}.`,
    };
  }

  const stale = newest.issues.find((issue) => issue.code === "STALE_SERIES");
  if (stale) {
    return {
      ...base,
      status: "stale_data",
      scorable: false,
      reason: `Stale data: ${stale.message}`,
    };
  }

  return { ...base, status: "ok", scorable: true, reason: null };
}
