import type { AsOfOptions } from "./asof";

/**
 * Split adjustment for share counts. Pure: no DB, no network.
 *
 * A stored share count is on the basis of the filing it came from. A later filing may or may
 * not have restated it to a newer basis. Evidence: AAPL FY2019 was restated by a later 10-K,
 * HWM FY2013 to FY2015 were repeated unchanged by later 10-Ks after a 1-for-3 reverse split.
 * So we do not guess from the filing date alone. We compare the latest value with the value
 * from the earliest filing of the same period.
 *
 * For each split with periodEnd < exDate <= asOf:
 * 1. exDate > filedDate: the filing is older than the split. Always adjust.
 * 2. exDate <= first filing date: the first report already shows the new basis. Never adjust.
 * 3. Otherwise a later filing may have restated the value. If latest / first matches the product
 *    of these splits within the tolerance, treat it as restated and do not adjust for them.
 *    If not, adjust for them.
 *
 * A split on the filing date counts as already reflected (rule 1 uses a strict comparison).
 * Splits recorded as kind "split" are vendor splits only. Rows with kind "review"
 * (spin-off factors, large dividends) must never be passed in.
 * `[inferred]` Retroactive presentation in a first report issued after a split follows SEC
 * staff guidance (SAB Topic 4.C). Not verified for every company: see scripts/shares-audit.ts.
 */

export interface SplitEvent {
  /** "YYYY-MM-DD" */
  exDate: string;
  /** 4-for-1 is numerator 4, denominator 1. */
  numerator: number;
  denominator: number;
}

export type ShareAdjuster = NonNullable<AsOfOptions["adjustShares"]>;

/** How close latest / first must be to the split ratio to count as restated. */
export const RESTATEMENT_TOLERANCE = 0.1;

function ratioOf(splits: readonly SplitEvent[]): number {
  return splits.reduce(
    (product, split) => product * (split.numerator / split.denominator),
    1,
  );
}

export function buildShareAdjuster(
  splits: readonly SplitEvent[],
): ShareAdjuster {
  const validSplits = splits.filter(
    (split) => split.numerator > 0 && split.denominator > 0,
  );
  return (periodEnd, value, asOf, filedDate, firstReported) => {
    const firstFiledDate = firstReported?.filedDate ?? filedDate;
    const firstValue = firstReported?.value ?? value;

    const afterPeriod = validSplits.filter(
      (split) => split.exDate > periodEnd && split.exDate <= asOf,
    );
    const notInFilingYet = afterPeriod.filter(
      (split) => split.exDate > filedDate,
    );
    const maybeRestated = afterPeriod.filter(
      (split) => split.exDate > firstFiledDate && split.exDate <= filedDate,
    );

    let restated = false;
    if (maybeRestated.length > 0 && firstValue > 0) {
      const observedRatio = value / firstValue;
      restated =
        Math.abs(observedRatio / ratioOf(maybeRestated) - 1) <=
        RESTATEMENT_TOLERANCE;
    }

    const splitsToApply = restated
      ? notInFilingYet
      : [...maybeRestated, ...notInFilingYet];
    return value * ratioOf(splitsToApply);
  };
}
