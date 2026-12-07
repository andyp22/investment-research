import { daysBetween, MS_PER_DAY } from "./annual";
import type { AnnualRecord, Issue } from "./types";

const issue = (
  level: Issue["level"],
  code: string,
  message: string,
): Issue => ({ level, code, message });

/** Sanity checks on a single record. These catch mismatched-period data like what we saw from the library. */
export function validateRecord(record: AnnualRecord): Issue[] {
  const out: Issue[] = [];
  if (record.totalAssets === null)
    out.push(issue("error", "MISSING_TOTAL_ASSETS", "Total assets not found."));
  else if (record.totalAssets <= 0)
    out.push(
      issue("error", "NONPOSITIVE_ASSETS", "Total assets is zero or negative."),
    );
  if (record.netIncome === null)
    out.push(issue("error", "MISSING_NET_INCOME", "Net income not found."));
  if (record.revenue === null) {
    out.push(
      issue(
        "warn",
        "MISSING_REVENUE",
        "Revenue not found (normal for banks and insurers, which need separate handling).",
      ),
    );
  } else if (record.revenue <= 0) {
    out.push(
      issue("warn", "NONPOSITIVE_REVENUE", "Revenue is zero or negative."),
    );
  }

  if (
    record.revenue !== null &&
    record.grossProfit !== null &&
    record.grossProfit > record.revenue
  ) {
    out.push(
      issue(
        "error",
        "GROSS_PROFIT_EXCEEDS_REVENUE",
        "Gross profit is larger than revenue; periods are probably mismatched.",
      ),
    );
  }
  if (
    record.revenue !== null &&
    record.revenue > 0 &&
    record.netIncome !== null &&
    record.netIncome > record.revenue
  ) {
    out.push(
      issue(
        "warn",
        "NET_INCOME_EXCEEDS_REVENUE",
        "Net income exceeds revenue; check for one-off gains or mismatched data.",
      ),
    );
  }
  if (record.revenue !== null && record.ebit !== null && record.ebit > record.revenue) {
    out.push(
      issue(
        "error",
        "EBIT_EXCEEDS_REVENUE",
        "Operating income is larger than revenue.",
      ),
    );
  }
  if (
    record.totalAssets !== null &&
    record.currentAssets !== null &&
    record.currentAssets > record.totalAssets
  ) {
    out.push(
      issue(
        "error",
        "CURRENT_ASSETS_EXCEED_TOTAL",
        "Current assets exceed total assets.",
      ),
    );
  }
  if (record.totalAssets !== null && record.cash !== null && record.cash > record.totalAssets) {
    out.push(
      issue("error", "CASH_EXCEEDS_ASSETS", "Cash exceeds total assets."),
    );
  }
  if (
    record.totalAssets !== null &&
    record.totalEquity !== null &&
    record.totalEquity > record.totalAssets
  ) {
    out.push(
      issue("error", "EQUITY_EXCEEDS_ASSETS", "Equity exceeds total assets."),
    );
  }
  return out;
}

/** Checks that compare neighbouring years, or the series against today's date. */
export function validateSeries(records: AnnualRecord[], asOf: Date): void {
  for (let position = 1; position < records.length; position++) {
    const prev = records[position - 1]!;
    const cur = records[position]!;
    const gap = daysBetween(prev.periodEnd, cur.periodEnd);
    if (gap > 400) {
      cur.issues.push(
        issue(
          "warn",
          "YEAR_GAP",
          `${Math.round(gap)} days since the previous record (${prev.periodEnd}); a fiscal year may be missing.`,
        ),
      );
    } else if (gap < 330) {
      cur.issues.push(
        issue(
          "warn",
          "SHORT_INTERVAL",
          `Only ${Math.round(gap)} days since the previous record (${prev.periodEnd}).`,
        ),
      );
    }
    if (prev.revenue && cur.revenue && prev.revenue > 0 && cur.revenue > 0) {
      const ratio = cur.revenue / prev.revenue;
      if (ratio > 3 || ratio < 1 / 3) {
        cur.issues.push(
          issue(
            "warn",
            "REVENUE_JUMP",
            `Revenue changed by ${ratio.toFixed(2)}x versus the previous year; verify the data.`,
          ),
        );
      }
    }
  }
  const newest = records[records.length - 1];
  if (newest) {
    const age = (asOf.getTime() - Date.parse(newest.periodEnd)) / MS_PER_DAY;
    // A 10-K normally appears within ~90 days of year end, so >15 months old means a recent year is missing.
    if (age > 455) {
      newest.issues.push(
        issue(
          "warn",
          "STALE_SERIES",
          `Newest annual record ended ${newest.periodEnd}; a more recent 10-K may be missing.`,
        ),
      );
    }
  }
}
