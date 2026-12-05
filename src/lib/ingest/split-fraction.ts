/**
 * Convert a split factor into a clean fraction.
 * Tiingo rounds factors (AAPL 2014 returned 7.000007), so we compare with a relative tolerance.
 *
 * Convention matches `corporate_actions`: 4-for-1 is numerator 4, denominator 1.
 * A 1-for-10 reverse split is numerator 1, denominator 10.
 */

export interface SplitFraction {
  numerator: number;
  denominator: number;
}

/** Relative tolerance from the price spike (session 1b). */
export const SPLIT_RELATIVE_TOLERANCE = 1e-4;

/** Highest denominator tried. Real splits such as 3-for-2 and 1-for-10 fit under this. */
export const DEFAULT_MAX_DENOMINATOR = 20;

/**
 * Returns the fraction with the lowest denominator that matches the factor
 * within the relative tolerance. Returns null when no fraction matches.
 * Trying denominators in ascending order guarantees a reduced fraction.
 */
export function toSplitFraction(
  factor: number,
  relativeTolerance: number = SPLIT_RELATIVE_TOLERANCE,
  maxDenominator: number = DEFAULT_MAX_DENOMINATOR,
): SplitFraction | null {
  if (!Number.isFinite(factor) || factor <= 0) return null;

  for (let denominator = 1; denominator <= maxDenominator; denominator++) {
    const numerator = Math.round(factor * denominator);
    if (numerator < 1) continue;
    const candidateFactor = numerator / denominator;
    const relativeError = Math.abs(candidateFactor - factor) / factor;
    if (relativeError <= relativeTolerance) {
      return { numerator, denominator };
    }
  }
  return null;
}
