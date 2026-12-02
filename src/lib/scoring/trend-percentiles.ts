import { DEFAULT_MIN_PEERS } from "./peers";
import type { ScoreSignal } from "./types";

/**
 * Sector percentiles of the 3-year trend values, so the improvement score is graded instead of pass/fail.
 * Pure: no DB, no network. A percentile is relative: it depends on the other companies in the same GICS sector
 * (current classification) and on who is in the universe on that date. A sector needs at least `minimumPeers`
 * computable values for a signal, otherwise that signal has no percentile for its companies.
 */

/** Trend signals where a LOWER value is better (leverage falling is an improvement). */
export const LOWER_IS_BETTER_TRENDS: ReadonlySet<string> = new Set([
  "leverage_trend",
]);

export interface TrendObservation {
  sector: string | null;
  /** Trend signal name -> value; null when the signal was not computable. */
  values: Record<string, number | null>;
}

/** sector -> trend signal name -> the computable values of that sector's companies. */
export type TrendDistributions = Map<string, Map<string, number[]>>;

/** The values of a company's trend signals; null where a signal was not computable. */
export function trendValuesOf(
  improvement: ScoreSignal[],
): Record<string, number | null> {
  return Object.fromEntries(
    improvement.map((signal) => [
      signal.name,
      signal.status === "not_computable" ? null : signal.value,
    ]),
  );
}

export function buildTrendDistributions(
  observations: TrendObservation[],
  minimumPeers: number = DEFAULT_MIN_PEERS,
): TrendDistributions {
  const collected = new Map<string, Map<string, number[]>>();
  for (const observation of observations) {
    if (!observation.sector) continue;
    const bySignal =
      collected.get(observation.sector) ?? new Map<string, number[]>();
    for (const [name, value] of Object.entries(observation.values)) {
      if (value === null) continue;
      const values = bySignal.get(name) ?? [];
      values.push(value);
      bySignal.set(name, values);
    }
    collected.set(observation.sector, bySignal);
  }
  const distributions: TrendDistributions = new Map();
  for (const [sector, bySignal] of collected) {
    const kept = new Map<string, number[]>();
    for (const [name, values] of bySignal) {
      if (values.length >= minimumPeers) kept.set(name, values);
    }
    if (kept.size > 0) distributions.set(sector, kept);
  }
  return distributions;
}

/**
 * Mid-rank percentile (0 to 100, higher is better) of `value` among the sector's values for this signal:
 * (companies strictly worse + half the companies equal, itself included) / companies. Null when the sector
 * is unknown or has too few computable values for the signal.
 */
export function trendPercentile(
  distributions: TrendDistributions,
  sector: string | null,
  signalName: string,
  value: number,
): number | null {
  if (!sector) return null;
  const values = distributions.get(sector)?.get(signalName);
  if (!values) return null;
  const direction = LOWER_IS_BETTER_TRENDS.has(signalName) ? -1 : 1;
  const own = direction * value;
  const adjusted = values.map((other) => direction * other);
  const worse = adjusted.filter((other) => other < own).length;
  const equal = adjusted.filter((other) => other === own).length;
  return (100 * (worse + 0.5 * equal)) / adjusted.length;
}
