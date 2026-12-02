import type { AnnualRecord, NumericField } from "../sec/types";
import {
  NO_PEER_BENCHMARKS,
  type PeerBenchmark,
  type PeerBenchmarks,
} from "./peers";
import type { ScoreSignal } from "./types";

/**
 * These cutoffs are chosen by the author, not validated beyond the universe checks in CONTEXT.md.
 * The current ratio and interest coverage depend heavily on the business model (utilities, airlines and
 * cruise lines run structurally low), so they are judged against the company's GICS sector.
 */
export interface SafetyGateThresholds {
  /** Interest coverage at or above this always passes. */
  minInterestCoverage: number;
  /**
   * Below the absolute floor, interest coverage fails only when it is also below this share of the
   * peer group's median coverage (so a sector that is low across the board is not failed wholesale).
   */
  minInterestCoverageVsPeerMedian: number;
  maxDebtToAssets: number;
  /**
   * The current ratio fails when it is below this share of the peer group's median current ratio.
   * An absolute cutoff failed about 30% of industrial companies, mostly structural business models.
   */
  minCurrentRatioVsPeerMedian: number;
}

export const DEFAULT_SAFETY_THRESHOLDS: SafetyGateThresholds = {
  minInterestCoverage: 3,
  minInterestCoverageVsPeerMedian: 0.5,
  maxDebtToAssets: 0.6,
  minCurrentRatioVsPeerMedian: 0.5,
};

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

function evaluated(
  name: string,
  rule: string,
  value: number | null,
  passes: boolean,
  reason: string,
  fieldsUsed: NumericField[],
): ScoreSignal {
  return {
    name,
    status: passes ? "pass" : "fail",
    value,
    rule,
    reason,
    fieldsUsed,
  };
}

/** Current assets / current liabilities, or null when either is unknown or liabilities are not positive. */
export function currentRatioOf(record: AnnualRecord): number | null {
  if (
    record.currentAssets === null ||
    record.currentLiabilities === null ||
    record.currentLiabilities <= 0
  ) {
    return null;
  }
  return record.currentAssets / record.currentLiabilities;
}

/**
 * EBIT / interest expense, or null when either is unknown or interest expense is not positive
 * (zero interest expense means there is no coverage ratio, not an infinite one).
 */
export function interestCoverageOf(record: AnnualRecord): number | null {
  if (
    record.ebit === null ||
    record.interestExpense === null ||
    record.interestExpense <= 0
  ) {
    return null;
  }
  return record.ebit / record.interestExpense;
}

/**
 * Negative book equity alone is not distress: on the S&P 500 all 27 companies with non-positive equity were
 * profitable (share repurchases and distributions reduce equity). So this fails only when equity is not
 * positive AND the company is not profitable (net income and operating cash flow both positive).
 */
function equityOrProfitability(record: AnnualRecord): ScoreSignal {
  const name = "positive_equity_or_profitable";
  const rule =
    "total equity > 0, or net income > 0 and operating cash flow > 0";
  const fieldsUsed: NumericField[] = [
    "totalEquity",
    "netIncome",
    "operatingCashFlow",
  ];
  const { totalEquity, netIncome, operatingCashFlow } = record;
  if (totalEquity === null) {
    return notComputable(name, rule, "Total equity not found.", fieldsUsed);
  }
  if (totalEquity > 0) {
    return evaluated(
      name,
      rule,
      totalEquity,
      true,
      `Total equity is ${totalEquity}.`,
      fieldsUsed,
    );
  }
  const description = `Total equity is ${totalEquity} (not positive); net income ${netIncome ?? "unknown"}, operating cash flow ${operatingCashFlow ?? "unknown"}`;
  const knownNotProfitable =
    (netIncome !== null && netIncome <= 0) ||
    (operatingCashFlow !== null && operatingCashFlow <= 0);
  if (knownNotProfitable) {
    return evaluated(
      name,
      rule,
      totalEquity,
      false,
      `${description}: not profitable.`,
      fieldsUsed,
    );
  }
  if (netIncome === null || operatingCashFlow === null) {
    return notComputable(
      name,
      rule,
      `${description}: profitability cannot be judged (null is unknown, not zero).`,
      fieldsUsed,
    );
  }
  return evaluated(
    name,
    rule,
    totalEquity,
    true,
    `${description}: profitable.`,
    fieldsUsed,
  );
}

function interestCoverage(
  record: AnnualRecord,
  thresholds: SafetyGateThresholds,
  peerBenchmark: PeerBenchmark | null,
): ScoreSignal {
  const name = "interest_coverage";
  const rule =
    `EBIT / interest expense >= ${thresholds.minInterestCoverage}, ` +
    `or at least ${thresholds.minInterestCoverageVsPeerMedian} x the peer group's median`;
  const fieldsUsed: NumericField[] = ["ebit", "interestExpense"];
  if (record.ebit === null || record.interestExpense === null) {
    return notComputable(
      name,
      rule,
      "EBIT or interest expense not found (null is unknown, not zero).",
      fieldsUsed,
    );
  }
  if (record.interestExpense < 0) {
    return notComputable(
      name,
      rule,
      "Interest expense is negative; sign convention unclear.",
      fieldsUsed,
    );
  }
  if (record.interestExpense === 0) {
    return evaluated(
      name,
      rule,
      null,
      true,
      "Interest expense is reported as zero.",
      fieldsUsed,
    );
  }
  const coverage = record.ebit / record.interestExpense;
  const description = `EBIT ${record.ebit} over interest expense ${record.interestExpense}`;
  if (coverage >= thresholds.minInterestCoverage) {
    return evaluated(
      name,
      rule,
      coverage,
      true,
      `${description}; at or above the absolute floor of ${thresholds.minInterestCoverage}.`,
      fieldsUsed,
    );
  }
  // Below the absolute floor: judge it against the sector.
  if (!peerBenchmark) {
    return notComputable(
      name,
      rule,
      `${description}; below the absolute floor, and no peer benchmark to judge it against (sector unknown, or too few peers).`,
      fieldsUsed,
    );
  }
  if (peerBenchmark.median <= 0) {
    return notComputable(
      name,
      rule,
      `${description}; below the absolute floor, and the peer median is not positive.`,
      fieldsUsed,
    );
  }
  const peerFloor =
    thresholds.minInterestCoverageVsPeerMedian * peerBenchmark.median;
  const passes = coverage >= peerFloor;
  return evaluated(
    name,
    rule,
    coverage,
    passes,
    `${description}; below the absolute floor, ${passes ? "but not below" : "and below"} ${peerFloor.toFixed(2)} ` +
      `(${thresholds.minInterestCoverageVsPeerMedian} x the ${peerBenchmark.groupLabel} median ${peerBenchmark.median.toFixed(2)}, ${peerBenchmark.count} companies).`,
    fieldsUsed,
  );
}

function debtToAssets(
  record: AnnualRecord,
  thresholds: SafetyGateThresholds,
): ScoreSignal {
  const name = "debt_to_assets";
  const rule = `total debt / total assets <= ${thresholds.maxDebtToAssets}`;
  const fieldsUsed: NumericField[] = ["totalDebt", "totalAssets"];
  if (record.totalDebt === null) {
    // Debt is part of total liabilities, so liabilities / assets bounds debt / assets from above. If the bound
    // is already within the limit, the limit holds whatever the untagged debt is. A larger bound proves
    // nothing, so this can only pass or stay unchecked, never fail.
    if (
      record.totalAssets !== null &&
      record.totalAssets > 0 &&
      record.totalLiabilities !== null &&
      record.totalLiabilities >= 0
    ) {
      const bound = record.totalLiabilities / record.totalAssets;
      if (bound <= thresholds.maxDebtToAssets) {
        return {
          ...evaluated(
            name,
            rule,
            bound,
            true,
            `Total debt not tagged, but total liabilities are ${bound.toFixed(2)} of total assets and debt is part of liabilities, so debt / assets is at most ${bound.toFixed(2)}.`,
            [...fieldsUsed, "totalLiabilities"],
          ),
          caveats: [
            "Passed on an upper bound (total liabilities / total assets), not on tagged debt. The value is the bound, not the debt ratio.",
          ],
        };
      }
    }
    return notComputable(
      name,
      rule,
      "Total debt not tagged (unknown, not zero), and total liabilities / total assets is unknown or above the limit, so it cannot be bounded.",
      fieldsUsed,
    );
  }
  if (record.totalAssets === null || record.totalAssets <= 0) {
    return notComputable(
      name,
      rule,
      "Total assets missing or not positive.",
      fieldsUsed,
    );
  }
  const ratio = record.totalDebt / record.totalAssets;
  return evaluated(
    name,
    rule,
    ratio,
    ratio <= thresholds.maxDebtToAssets,
    `Debt ${record.totalDebt} over assets ${record.totalAssets}.`,
    fieldsUsed,
  );
}

function currentRatioVsPeers(
  record: AnnualRecord,
  thresholds: SafetyGateThresholds,
  peerBenchmark: PeerBenchmark | null,
): ScoreSignal {
  const name = "current_ratio_vs_peers";
  const rule = `current ratio >= ${thresholds.minCurrentRatioVsPeerMedian} x the peer group's median`;
  const fieldsUsed: NumericField[] = ["currentAssets", "currentLiabilities"];
  const ratio = currentRatioOf(record);
  if (ratio === null) {
    return notComputable(
      name,
      rule,
      "Current assets or liabilities missing, or liabilities not positive (some companies do not report a classified balance sheet).",
      fieldsUsed,
    );
  }
  if (!peerBenchmark) {
    return notComputable(
      name,
      rule,
      "No peer benchmark: the sector is unknown, or it has too few computable companies.",
      fieldsUsed,
    );
  }
  if (peerBenchmark.median <= 0) {
    return notComputable(
      name,
      rule,
      "The peer median is not positive.",
      fieldsUsed,
    );
  }
  const relative = ratio / peerBenchmark.median;
  return evaluated(
    name,
    rule,
    relative,
    relative >= thresholds.minCurrentRatioVsPeerMedian,
    `Current ratio ${ratio.toFixed(2)} versus the ${peerBenchmark.groupLabel} median ${peerBenchmark.median.toFixed(2)} (${peerBenchmark.count} companies).`,
    fieldsUsed,
  );
}

function positiveOperatingCashFlow(record: AnnualRecord): ScoreSignal {
  const name = "operating_cash_flow_positive";
  const rule = "operating cash flow > 0";
  const fieldsUsed: NumericField[] = ["operatingCashFlow"];
  if (record.operatingCashFlow === null) {
    return notComputable(
      name,
      rule,
      "Operating cash flow not found.",
      fieldsUsed,
    );
  }
  return evaluated(
    name,
    rule,
    record.operatingCashFlow,
    record.operatingCashFlow > 0,
    `Operating cash flow is ${record.operatingCashFlow}.`,
    fieldsUsed,
  );
}

/**
 * Safety gates on one annual record (normally the newest). Altman Z' is separate (see altman.ts).
 * Without `peerBenchmarks`, the current-ratio gate is not computable and interest coverage is only
 * computable when it is at or above the absolute floor (or interest expense is zero).
 */
export function evaluateSafetyGates(
  record: AnnualRecord,
  thresholds: SafetyGateThresholds = DEFAULT_SAFETY_THRESHOLDS,
  peerBenchmarks?: PeerBenchmarks | null,
): ScoreSignal[] {
  const benchmarks = peerBenchmarks ?? NO_PEER_BENCHMARKS;
  return [
    equityOrProfitability(record),
    interestCoverage(record, thresholds, benchmarks.interestCoverage),
    debtToAssets(record, thresholds),
    currentRatioVsPeers(record, thresholds, benchmarks.currentRatio),
    positiveOperatingCashFlow(record),
  ];
}
