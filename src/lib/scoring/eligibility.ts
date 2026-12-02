import { assessScorability } from "../sec/scorability";
import type { AnnualRecord } from "../sec/types";

export type IneligibleReason =
  | "NOT_INDUSTRIAL"
  | "NO_RECORDS"
  | "NEWEST_RECORD_UNUSABLE"
  | "STALE_DATA";

export type Eligibility =
  | {
      eligible: true;
      newestRecord: AnnualRecord;
      usableRecords: AnnualRecord[];
    }
  | { eligible: false; reason: IneligibleReason; message: string };

/**
 * Decide whether a company can go through the industrial fundamentals models.
 * Route check here; the record rules come from assessScorability (decided 2026-11-25):
 * no records, an unusable newest record, or STALE_SERIES on the newest record all mean unscorable.
 * `records` must be oldest first, as buildRecords returns them.
 */
export function checkEligibility(
  scoringRoute: string,
  records: AnnualRecord[],
): Eligibility {
  if (scoringRoute !== "industrial") {
    return {
      eligible: false,
      reason: "NOT_INDUSTRIAL",
      message: `Scoring route is "${scoringRoute}"; only "industrial" goes through these models.`,
    };
  }
  const scorability = assessScorability(records);
  if (!scorability.scorable) {
    const reasonByStatus = {
      no_records: "NO_RECORDS",
      newest_unusable: "NEWEST_RECORD_UNUSABLE",
      stale_data: "STALE_DATA",
    } as const;
    // "ok" is the only status with scorable true, so it cannot reach this branch.
    const status = scorability.status as keyof typeof reasonByStatus;
    return {
      eligible: false,
      reason: reasonByStatus[status],
      message: scorability.reason ?? "Not scorable.",
    };
  }
  return {
    eligible: true,
    newestRecord: records[records.length - 1]!,
    usableRecords: records.filter((record) => record.usable),
  };
}
