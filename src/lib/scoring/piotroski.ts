import { daysBetween } from "../sec/annual";
import type { AnnualRecord, NumericField } from "../sec/types";
import type { ScoreSignal } from "./types";

/**
 * Piotroski F-score signals, one per test, on two consecutive annual records.
 * Written here instead of calling fin-ratios' piotroskiFScore because that function needs every field as a
 * non-null number (so "unknown" cannot be expressed) and always computes the share-count test.
 * Signal names match the library's so scripts/score-smoke.ts can compare the two.
 *
 * Choices (the library's own formulas are not visible to us, so the smoke script checks them):
 * - ROA = net income / total assets of the SAME year (not beginning-of-year assets).
 * - Leverage uses TOTAL debt / total assets (long-term debt alone is not stored). Strictly lower passes.
 * - Share dilution is always not_computable: share counts are not split-adjusted yet (CONTEXT known issue 1).
 */

const MIN_DAYS_BETWEEN_YEAR_ENDS = 330;
const MAX_DAYS_BETWEEN_YEAR_ENDS = 400;

/** True when `prior` is the fiscal year just before `current` (not a gap, not a duplicate label). */
export function areConsecutiveYears(
  prior: AnnualRecord,
  current: AnnualRecord,
): boolean {
  const gap = daysBetween(prior.periodEnd, current.periodEnd);
  return gap >= MIN_DAYS_BETWEEN_YEAR_ENDS && gap <= MAX_DAYS_BETWEEN_YEAR_ENDS;
}

/** numerator / denominator, or null when either is unknown or the denominator is not positive. */
function ratio(
  numerator: number | null,
  denominator: number | null,
): number | null {
  if (numerator === null || denominator === null || denominator <= 0)
    return null;
  return numerator / denominator;
}

function notComputable(
  name: string,
  rule: string,
  reason: string,
  fieldsUsed: NumericField[],
): ScoreSignal {
  return {
    name,
    status: "not_computable",
    value: null,
    rule,
    reason,
    fieldsUsed,
  };
}

function levelSignal(options: {
  name: string;
  rule: string;
  fieldsUsed: NumericField[];
  value: number | null;
  unknownReason: string;
}): ScoreSignal {
  const { name, rule, fieldsUsed, value, unknownReason } = options;
  if (value === null)
    return notComputable(name, rule, unknownReason, fieldsUsed);
  return {
    name,
    status: value > 0 ? "pass" : "fail",
    value,
    rule,
    reason: `Value is ${value}.`,
    fieldsUsed,
  };
}

function yearOverYearSignal(options: {
  name: string;
  rule: string;
  fieldsUsed: NumericField[];
  currentValue: number | null;
  priorValue: number | null;
  direction: "higher" | "lower";
  hasConsecutivePrior: boolean;
}): ScoreSignal {
  const { name, rule, fieldsUsed, currentValue, priorValue, direction } =
    options;
  if (!options.hasConsecutivePrior) {
    return notComputable(
      name,
      rule,
      "No record for the immediately preceding fiscal year.",
      fieldsUsed,
    );
  }
  if (currentValue === null || priorValue === null) {
    return notComputable(
      name,
      rule,
      "An input is missing in one of the two years (null is unknown, not zero).",
      fieldsUsed,
    );
  }
  const passes =
    direction === "higher"
      ? currentValue > priorValue
      : currentValue < priorValue;
  return {
    name,
    status: passes ? "pass" : "fail",
    value: currentValue - priorValue,
    rule,
    reason: `Current ${currentValue.toFixed(4)} versus prior ${priorValue.toFixed(4)}.`,
    fieldsUsed,
  };
}

/** `prior` is the record before `current` in the series, or null when there is none. */
export function evaluatePiotroski(
  current: AnnualRecord,
  prior: AnnualRecord | null,
): ScoreSignal[] {
  const hasConsecutivePrior =
    prior !== null && areConsecutiveYears(prior, current);
  const priorRecord = hasConsecutivePrior ? prior : null;

  const returnOnAssets = ratio(current.netIncome, current.totalAssets);
  const priorReturnOnAssets = priorRecord
    ? ratio(priorRecord.netIncome, priorRecord.totalAssets)
    : null;
  const cashFlowToAssets = ratio(
    current.operatingCashFlow,
    current.totalAssets,
  );

  return [
    levelSignal({
      name: "roa_positive",
      rule: "net income / total assets > 0",
      fieldsUsed: ["netIncome", "totalAssets"],
      value: returnOnAssets,
      unknownReason:
        "Net income missing, or total assets missing or not positive.",
    }),
    levelSignal({
      name: "ocf_positive",
      rule: "operating cash flow > 0",
      fieldsUsed: ["operatingCashFlow"],
      value: current.operatingCashFlow,
      unknownReason: "Operating cash flow not found.",
    }),
    yearOverYearSignal({
      name: "roa_improving",
      rule: "ROA higher than the previous year",
      fieldsUsed: ["netIncome", "totalAssets"],
      currentValue: returnOnAssets,
      priorValue: priorReturnOnAssets,
      direction: "higher",
      hasConsecutivePrior,
    }),
    levelSignal({
      name: "quality_earnings",
      rule: "operating cash flow / assets > net income / assets",
      fieldsUsed: ["operatingCashFlow", "netIncome", "totalAssets"],
      value:
        cashFlowToAssets !== null && returnOnAssets !== null
          ? cashFlowToAssets - returnOnAssets
          : null,
      unknownReason:
        "Operating cash flow or net income missing, or total assets missing or not positive.",
    }),
    yearOverYearSignal({
      name: "lower_leverage",
      rule: "total debt / total assets lower than the previous year",
      fieldsUsed: ["totalDebt", "totalAssets"],
      currentValue: ratio(current.totalDebt, current.totalAssets),
      priorValue: priorRecord
        ? ratio(priorRecord.totalDebt, priorRecord.totalAssets)
        : null,
      direction: "lower",
      hasConsecutivePrior,
    }),
    yearOverYearSignal({
      name: "higher_liquidity",
      rule: "current ratio higher than the previous year",
      fieldsUsed: ["currentAssets", "currentLiabilities"],
      currentValue: ratio(current.currentAssets, current.currentLiabilities),
      priorValue: priorRecord
        ? ratio(priorRecord.currentAssets, priorRecord.currentLiabilities)
        : null,
      direction: "higher",
      hasConsecutivePrior,
    }),
    notComputable(
      "no_dilution",
      "shares outstanding not higher than the previous year",
      "Skipped: share counts are not split-adjusted yet (CONTEXT known issue 1).",
      ["sharesOutstanding"],
    ),
    yearOverYearSignal({
      name: "higher_gross_margin",
      rule: "gross profit / revenue higher than the previous year",
      fieldsUsed: ["grossProfit", "revenue"],
      currentValue: ratio(current.grossProfit, current.revenue),
      priorValue: priorRecord
        ? ratio(priorRecord.grossProfit, priorRecord.revenue)
        : null,
      direction: "higher",
      hasConsecutivePrior,
    }),
    yearOverYearSignal({
      name: "higher_asset_turnover",
      rule: "revenue / total assets higher than the previous year",
      fieldsUsed: ["revenue", "totalAssets"],
      currentValue: ratio(current.revenue, current.totalAssets),
      priorValue: priorRecord
        ? ratio(priorRecord.revenue, priorRecord.totalAssets)
        : null,
      direction: "higher",
      hasConsecutivePrior,
    }),
  ];
}

export interface PiotroskiScore {
  passedCount: number;
  /** How many of the 9 tests could be evaluated. Compare passedCount with this, not with 9. */
  computableCount: number;
}

export function scorePiotroski(signals: ScoreSignal[]): PiotroskiScore {
  const computable = signals.filter(
    (signal) => signal.status !== "not_computable",
  );
  return {
    passedCount: computable.filter((signal) => signal.status === "pass").length,
    computableCount: computable.length,
  };
}
