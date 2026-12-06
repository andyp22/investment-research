import { SPLIT_RELATIVE_TOLERANCE, toSplitFraction } from "./split-fraction";

/**
 * Turn Tiingo daily bars into corporate actions. Pure: no DB, no network.
 *
 * Rules:
 * - A split factor that is a simple fraction is a split.
 * - A split factor that is not a simple fraction goes to `review`. Most are spin-off price factors.
 * - A dividend of 20% or more of the prior raw close, on a day with no split, goes to `review`
 *   as LARGE_DIVIDEND. It is never a split. Evidence (2026-12-03, 493 companies): 8 events
 *   matched the old share distribution rule. 4 changed no share count (spin-offs), 3 were
 *   a merger, a mixed stock and cash dividend and a spin-off, and 1 (GOOGL 2014) is real.
 *   Large dividends stay out of dividend features and out of share adjustment.
 */

export interface PriceBar {
  /** "YYYY-MM-DD" */
  date: string;
  /** Raw close, as traded. */
  close: number;
  /** Cash dividend per share; non-zero on the ex-date. */
  divCash: number;
  /** Not 1 on the split ex-date. */
  splitFactor: number;
}

export interface ClassifyOptions {
  /** Default 0.2. A dividend at least this share of the prior close is a large dividend. */
  largeDividendFraction?: number;
}

export type ReviewReason = "UNRECOGNISED_SPLIT_FACTOR" | "LARGE_DIVIDEND";

export type ClassifiedAction =
  | { kind: "split"; exDate: string; numerator: number; denominator: number }
  | { kind: "dividend"; exDate: string; amount: number }
  | {
      kind: "review";
      exDate: string;
      reason: ReviewReason;
      /**
       * UNRECOGNISED_SPLIT_FACTOR: the vendor split factor, a price factor (often a spin-off).
       * LARGE_DIVIDEND: the cash dividend per share.
       */
      amount: number;
      detail: string;
    };

/**
 * A factor this close to 1 is "no split". It is the same tolerance `toSplitFraction` uses, so a factor
 * that would read as 1-for-1 never becomes a meaningless 1-for-1 split row.
 */
const FACTOR_IS_ONE_TOLERANCE = SPLIT_RELATIVE_TOLERANCE;

/**
 * A move of exactly -45% computes as -0.44999999999999996 (55 / 100 - 1). Without a tolerance the
 * threshold itself would be missed, and two-decimal prices do land on it.
 */
const MOVE_THRESHOLD_TOLERANCE = 1e-9;

/** Bars must be sorted oldest first. */
export function classifyCorporateActions(
  bars: readonly PriceBar[],
  options: ClassifyOptions = {},
): ClassifiedAction[] {
  const largeDividendFraction = options.largeDividendFraction ?? 0.2;
  const actions: ClassifiedAction[] = [];

  for (let barIndex = 0; barIndex < bars.length; barIndex++) {
    const bar = bars[barIndex]!;
    const previousBar = barIndex > 0 ? bars[barIndex - 1] : undefined;
    const looksLikeSplit =
      Math.abs(bar.splitFactor - 1) > FACTOR_IS_ONE_TOLERANCE;
    const fraction = looksLikeSplit ? toSplitFraction(bar.splitFactor) : null;
    // The test above is absolute but toSplitFraction judges by relative error, so a factor just over
    // 1.0001 can still read as 1-for-1. That is no split: no row, and the day is not a split day.
    const readsAsOneForOne =
      fraction !== null && fraction.numerator === fraction.denominator;
    const hasSplit = looksLikeSplit && !readsAsOneForOne;

    if (hasSplit) {
      if (fraction) {
        actions.push({ kind: "split", exDate: bar.date, ...fraction });
      } else {
        actions.push({
          kind: "review",
          exDate: bar.date,
          reason: "UNRECOGNISED_SPLIT_FACTOR",
          amount: bar.splitFactor,
          detail: `splitFactor ${bar.splitFactor} matches no simple fraction`,
        });
      }
    }

    if (bar.divCash <= 0) continue;

    const isLargeDividend =
      !hasSplit &&
      previousBar !== undefined &&
      previousBar.close > 0 &&
      bar.divCash >= largeDividendFraction * previousBar.close;

    if (!isLargeDividend || previousBar === undefined) {
      actions.push({ kind: "dividend", exDate: bar.date, amount: bar.divCash });
      continue;
    }

    const priceRatio =
      bar.close > 0 ? previousBar.close / bar.close : Number.NaN;
    actions.push({
      kind: "review",
      exDate: bar.date,
      reason: "LARGE_DIVIDEND",
      amount: bar.divCash,
      detail: `dividend ${bar.divCash} is at least ${largeDividendFraction * 100}% of prior close ${previousBar.close}; price ratio ${priceRatio.toFixed(4)}`,
    });
  }
  return actions;
}

export interface UnexplainedMove {
  date: string;
  previousClose: number;
  close: number;
  /** Fractional change, for example -0.5 for a 50% drop. */
  change: number;
}

export interface MissedSplitScanOptions {
  /** Default -0.45. */
  dropThreshold?: number;
  /** Default 0.8. */
  riseThreshold?: number;
}

/**
 * Lists one-day raw moves of -45% or +80% on dates with no recorded split-like event.
 * Pass the ex-dates of every split and share distribution as `explainedDates`.
 */
export function findUnexplainedMoves(
  bars: readonly PriceBar[],
  explainedDates: ReadonlySet<string>,
  options: MissedSplitScanOptions = {},
): UnexplainedMove[] {
  const dropThreshold = options.dropThreshold ?? -0.45;
  const riseThreshold = options.riseThreshold ?? 0.8;
  const moves: UnexplainedMove[] = [];

  for (let barIndex = 1; barIndex < bars.length; barIndex++) {
    const bar = bars[barIndex]!;
    const previousBar = bars[barIndex - 1]!;
    if (previousBar.close <= 0 || explainedDates.has(bar.date)) continue;
    const change = bar.close / previousBar.close - 1;
    if (
      change <= dropThreshold + MOVE_THRESHOLD_TOLERANCE ||
      change >= riseThreshold - MOVE_THRESHOLD_TOLERANCE
    ) {
      moves.push({
        date: bar.date,
        previousClose: previousBar.close,
        close: bar.close,
        change,
      });
    }
  }
  return moves;
}
