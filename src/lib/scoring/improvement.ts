import type { AnnualRecord, NumericField } from "../sec/types";
import { areConsecutiveYears } from "./piotroski";
import type { ScoreSignal } from "./types";

/**
 * Multi-year trend signals: the newest record compared with the oldest of the newest N consecutive
 * fiscal years (default 3, so two years apart). Piotroski already covers the one-year changes in
 * margin, leverage and turnover, so this adds persistence, not a second copy of those tests.
 * Needs N usable records in a row with no missing fiscal year; otherwise every signal is not_computable.
 * Null is unknown: a missing input gives not_computable, never a pass or a fail.
 */
export const DEFAULT_TREND_WINDOW_YEARS = 3;

/** numerator / denominator, or null when either is unknown or the denominator is not positive. */
function ratio(
  numerator: number | null,
  denominator: number | null,
): number | null {
  if (numerator === null || denominator === null || denominator <= 0)
    return null;
  return numerator / denominator;
}

/** The newest `windowYears` records when they are consecutive fiscal years, otherwise null. */
function trailingConsecutiveRecords(
  records: AnnualRecord[],
  windowYears: number,
): AnnualRecord[] | null {
  if (records.length < windowYears) return null;
  const windowRecords = records.slice(-windowYears);
  for (let position = 1; position < windowRecords.length; position++) {
    if (
      !areConsecutiveYears(
        windowRecords[position - 1]!,
        windowRecords[position]!,
      )
    ) {
      return null;
    }
  }
  return windowRecords;
}

interface TrendOptions {
  name: string;
  rule: string;
  fieldsUsed: NumericField[];
  metric: (record: AnnualRecord) => number | null;
  direction: "higher" | "lower";
  /**
   * Report the change as newest / oldest - 1 instead of newest - oldest. The metric must return null
   * for a value that is not positive, because that is what keeps the division safe.
   */
  relativeChange?: boolean;
}

function trendSignal(
  windowRecords: AnnualRecord[] | null,
  windowYears: number,
  options: TrendOptions,
): ScoreSignal {
  const { name, rule, fieldsUsed, metric, direction, relativeChange } = options;
  if (windowRecords === null) {
    return {
      name,
      status: "not_computable",
      value: null,
      rule,
      reason: `Needs ${windowYears} usable records in consecutive fiscal years.`,
      fieldsUsed,
    };
  }
  const oldestValue = metric(windowRecords[0]!);
  const newestValue = metric(windowRecords[windowRecords.length - 1]!);
  if (oldestValue === null || newestValue === null) {
    return {
      name,
      status: "not_computable",
      value: null,
      rule,
      reason:
        "An input is missing, or not positive where it must be, at one end of the window.",
      fieldsUsed,
    };
  }
  const passes =
    direction === "higher"
      ? newestValue > oldestValue
      : newestValue < oldestValue;
  return {
    name,
    status: passes ? "pass" : "fail",
    value: relativeChange
      ? newestValue / oldestValue - 1
      : newestValue - oldestValue,
    rule,
    reason: `Newest ${newestValue.toFixed(4)} versus ${oldestValue.toFixed(4)} at the start of the window.`,
    fieldsUsed,
  };
}

/** `usableRecords` oldest first, as eligibility.usableRecords gives them. */
export function evaluateImprovement(
  usableRecords: AnnualRecord[],
  windowYears: number = DEFAULT_TREND_WINDOW_YEARS,
): ScoreSignal[] {
  if (!Number.isInteger(windowYears) || windowYears < 2) {
    throw new RangeError("windowYears must be an integer of at least 2.");
  }
  const windowRecords = trailingConsecutiveRecords(usableRecords, windowYears);
  const yearsEarlier = windowYears - 1;

  return [
    trendSignal(windowRecords, windowYears, {
      name: "revenue_growth",
      rule: `revenue higher than ${yearsEarlier} year(s) earlier`,
      fieldsUsed: ["revenue"],
      metric: (record) =>
        record.revenue !== null && record.revenue > 0 ? record.revenue : null,
      direction: "higher",
      relativeChange: true,
    }),
    trendSignal(windowRecords, windowYears, {
      name: "operating_margin_trend",
      rule: `EBIT / revenue higher than ${yearsEarlier} year(s) earlier`,
      fieldsUsed: ["ebit", "revenue"],
      metric: (record) => ratio(record.ebit, record.revenue),
      direction: "higher",
    }),
    trendSignal(windowRecords, windowYears, {
      name: "roa_trend",
      rule: `net income / total assets higher than ${yearsEarlier} year(s) earlier`,
      fieldsUsed: ["netIncome", "totalAssets"],
      metric: (record) => ratio(record.netIncome, record.totalAssets),
      direction: "higher",
    }),
    trendSignal(windowRecords, windowYears, {
      name: "leverage_trend",
      rule: `total debt / total assets lower than ${yearsEarlier} year(s) earlier`,
      fieldsUsed: ["totalDebt", "totalAssets"],
      metric: (record) => ratio(record.totalDebt, record.totalAssets),
      direction: "lower",
    }),
  ];
}
