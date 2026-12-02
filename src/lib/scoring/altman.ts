import type { AnnualRecord, NumericField } from "../sec/types";
import type { ScoreSignal } from "./types";

/**
 * Altman Z' (1983, the book-equity variant): Z' = 0.717*X1 + 0.847*X2 + 3.107*X3 + 0.420*X4 + 0.998*X5
 *   X1 working capital / total assets
 *   X2 retained earnings / total assets
 *   X3 EBIT / total assets
 *   X4 book equity / total liabilities
 *   X5 revenue / total assets
 * Zones: below 1.23 distress, 1.23 to 2.90 grey, above 2.90 safe.
 * Written from the published formula, NOT from fin-ratios (its altmanZScore requires market cap).
 * Calibrated on manufacturers; other industries can score oddly (see the caveats below).
 */
export const ALTMAN_PRIME_COEFFICIENTS = {
  workingCapitalToAssets: 0.717,
  retainedEarningsToAssets: 0.847,
  ebitToAssets: 3.107,
  bookEquityToLiabilities: 0.42,
  salesToAssets: 0.998,
} as const;

export const ALTMAN_PRIME_DISTRESS_BELOW = 1.23;
export const ALTMAN_PRIME_SAFE_ABOVE = 2.9;

export type AltmanZone = "safe" | "grey" | "distress";

export interface AltmanPrimeComponents {
  workingCapitalToAssets: number;
  retainedEarningsToAssets: number;
  ebitToAssets: number;
  bookEquityToLiabilities: number;
  salesToAssets: number;
}

export interface AltmanPrimeResult {
  zScore: number;
  zone: AltmanZone;
  components: AltmanPrimeComponents;
}

export type AltmanPrimeOutcome =
  | { computed: true; result: AltmanPrimeResult }
  | { computed: false; reason: string; missingFields: NumericField[] };

export const ALTMAN_PRIME_FIELDS: NumericField[] = [
  "currentAssets",
  "currentLiabilities",
  "retainedEarnings",
  "ebit",
  "totalEquity",
  "totalLiabilities",
  "totalAssets",
  "revenue",
];

export function altmanZone(zScore: number): AltmanZone {
  if (zScore < ALTMAN_PRIME_DISTRESS_BELOW) return "distress";
  if (zScore > ALTMAN_PRIME_SAFE_ABOVE) return "safe";
  return "grey";
}

export function computeAltmanPrime(record: AnnualRecord): AltmanPrimeOutcome {
  const missingFields = ALTMAN_PRIME_FIELDS.filter(
    (field) => record[field] === null,
  );
  if (missingFields.length > 0) {
    return {
      computed: false,
      reason: `Missing: ${missingFields.join(", ")}.`,
      missingFields,
    };
  }
  const totalAssets = record.totalAssets!;
  const totalLiabilities = record.totalLiabilities!;
  if (totalAssets <= 0 || totalLiabilities <= 0) {
    return {
      computed: false,
      reason: "Total assets or total liabilities is not positive.",
      missingFields: [],
    };
  }
  const workingCapital = record.currentAssets! - record.currentLiabilities!;
  const components: AltmanPrimeComponents = {
    workingCapitalToAssets: workingCapital / totalAssets,
    retainedEarningsToAssets: record.retainedEarnings! / totalAssets,
    ebitToAssets: record.ebit! / totalAssets,
    bookEquityToLiabilities: record.totalEquity! / totalLiabilities,
    salesToAssets: record.revenue! / totalAssets,
  };
  const zScore =
    ALTMAN_PRIME_COEFFICIENTS.workingCapitalToAssets *
      components.workingCapitalToAssets +
    ALTMAN_PRIME_COEFFICIENTS.retainedEarningsToAssets *
      components.retainedEarningsToAssets +
    ALTMAN_PRIME_COEFFICIENTS.ebitToAssets * components.ebitToAssets +
    ALTMAN_PRIME_COEFFICIENTS.bookEquityToLiabilities *
      components.bookEquityToLiabilities +
    ALTMAN_PRIME_COEFFICIENTS.salesToAssets * components.salesToAssets;
  return {
    computed: true,
    result: { zScore, zone: altmanZone(zScore), components },
  };
}

/**
 * Gate form: pass when Z' is at or above `minimumZScore` (default: out of the distress zone, so grey passes).
 * The zone is in the reason. Caveats never change the status.
 * Since 2026-11-28 this is INFORMATIONAL: computeFundamentals puts it in `informational`, not in the gates,
 * so a "fail" here means the distress zone, not a failed gate.
 */
export function evaluateAltmanPrime(
  record: AnnualRecord,
  minimumZScore: number = ALTMAN_PRIME_DISTRESS_BELOW,
): ScoreSignal {
  const name = "altman_z_prime";
  const rule = `Altman Z' (book equity variant) >= ${minimumZScore}`;
  const outcome = computeAltmanPrime(record);
  if (!outcome.computed) {
    return {
      name,
      status: "not_computable",
      value: null,
      rule,
      reason: outcome.reason,
      fieldsUsed: ALTMAN_PRIME_FIELDS,
    };
  }

  const caveats: string[] = [];
  if (record.provenance.totalLiabilities?.derived) {
    caveats.push(
      "Total liabilities derived as assets minus equity; noncontrolling or mezzanine equity can overstate it, which lowers X4 (in the 1c report the derived value was more than 5% off the tagged one in about 7% of records that tag it).",
    );
  }
  if (record.retainedEarnings! < 0) {
    caveats.push(
      "Retained earnings is negative. Buyback-heavy and young loss-making companies show this without being distressed, and X2 pulls Z' down.",
    );
  }

  const { zScore, zone } = outcome.result;
  return {
    name,
    status: zScore >= minimumZScore ? "pass" : "fail",
    value: zScore,
    rule,
    reason: `Z' = ${zScore.toFixed(2)} (${zone} zone).`,
    fieldsUsed: ALTMAN_PRIME_FIELDS,
    caveats,
  };
}
