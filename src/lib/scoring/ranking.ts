import type { FundamentalsResult } from "./fundamentals";
import { trendPercentile, type TrendDistributions } from "./trend-percentiles";

/**
 * Turns a FundamentalsResult into a fundamentals-only score and a rank. Pure: no DB, no network.
 *
 * What it is: safety gates decide who is a candidate; candidates are ranked by an equal-weight blend of
 *   quality     = share of the computable Piotroski tests passed (0 to 100)
 *   improvement = mean sector percentile of the computable 3-year trend values (0 to 100; leverage inverted)
 * What it is not: a valuation. Valuation and momentum are not built yet, so this is not "undervalued", only
 * "sound and improving". Every parameter below is the author's choice and unvalidated; the snapshots store
 * them so a forward test can tell which version said what.
 * The improvement score is RELATIVE: it depends on the other companies in the sector and universe on that
 * date. The Piotroski tests are binary pass/fail.
 *
 * fundamentals-1 (superseded 2026-11-29): improvement was the share of trend signals passed (binary), which
 * left 17 companies tied at 100; and a company with both leverage gates unchecked could still be a candidate.
 * Bump FUNDAMENTALS_METHODOLOGY_VERSION whenever a rule, weight or threshold changes.
 */
export const FUNDAMENTALS_METHODOLOGY_VERSION = "fundamentals-3";

export const IMPROVEMENT_METHOD =
  "mean sector percentile of the computable 3-year trend values (revenue growth, operating margin, ROA, leverage inverted)";

export interface RankingParameters {
  /** Fewer computable Piotroski tests than this: no quality score, not a candidate. */
  minPiotroskiComputable: number;
  /** Fewer trend signals with a sector percentile than this: no improvement score, not a candidate. */
  minImprovementComputable: number;
  /** More unchecked (not_computable) safety gates than this: not a candidate. */
  maxUncheckedGates: number;
  /** Not a candidate when interest_coverage AND debt_to_assets are both unchecked (no leverage check at all). */
  requireLeverageGateChecked: boolean;
  qualityWeight: number;
  improvementWeight: number;
}

export const DEFAULT_RANKING_PARAMETERS: RankingParameters = {
  minPiotroskiComputable: 5,
  minImprovementComputable: 3,
  maxUncheckedGates: 2,
  requireLeverageGateChecked: true,
  qualityWeight: 0.5,
  improvementWeight: 0.5,
};

/** The sector context the improvement percentiles need. */
export interface TrendContext {
  sector: string | null;
  distributions: TrendDistributions;
}

export interface FundamentalsScore {
  /** Scored, no failed gate, few enough unchecked gates, a leverage gate checked, both components computable. */
  candidate: boolean;
  /** Why not, as short codes with details; empty for a candidate. */
  notCandidateReasons: string[];
  /** 0 to 100, or null when too few Piotroski tests could be computed. Set even when a gate failed. */
  qualityScore: number | null;
  /** 0 to 100, or null when too few trend percentiles could be computed. Set even when a gate failed. */
  improvementScore: number | null;
  /** Each trend signal's sector percentile (null where there is none), for the audit trail. */
  trendPercentiles: Record<string, number | null>;
  /** 0 to 100, only for candidates. */
  overallScore: number | null;
}

export function scoreFundamentals(
  result: FundamentalsResult,
  trend: TrendContext,
  parameters: RankingParameters = DEFAULT_RANKING_PARAMETERS,
): FundamentalsScore {
  const totalWeight = parameters.qualityWeight + parameters.improvementWeight;
  if (
    parameters.qualityWeight < 0 ||
    parameters.improvementWeight < 0 ||
    totalWeight <= 0
  ) {
    throw new RangeError(
      "Ranking weights must not be negative and must not both be zero.",
    );
  }
  if (!result.scored) {
    return {
      candidate: false,
      notCandidateReasons: [`NOT_SCORED: ${result.reason}`],
      qualityScore: null,
      improvementScore: null,
      trendPercentiles: {},
      overallScore: null,
    };
  }

  const quality = {
    passed: result.piotroski.score.passedCount,
    computable: result.piotroski.score.computableCount,
  };
  const qualityScore =
    quality.computable >= parameters.minPiotroskiComputable
      ? (100 * quality.passed) / quality.computable
      : null;

  const trendPercentiles: Record<string, number | null> = {};
  for (const signal of result.improvement) {
    trendPercentiles[signal.name] =
      signal.status === "not_computable" || signal.value === null
        ? null
        : trendPercentile(
            trend.distributions,
            trend.sector,
            signal.name,
            signal.value,
          );
  }
  const percentiles = Object.values(trendPercentiles).filter(
    (value): value is number => value !== null,
  );
  const improvementScore =
    percentiles.length >= parameters.minImprovementComputable
      ? percentiles.reduce((sum, value) => sum + value, 0) / percentiles.length
      : null;

  const reasons: string[] = [];
  if (result.failedGates.length > 0) {
    reasons.push(`FAILED_GATES: ${result.failedGates.join(", ")}`);
  }
  if (result.uncheckedGates.length > parameters.maxUncheckedGates) {
    reasons.push(
      `TOO_MANY_UNCHECKED_GATES: ${result.uncheckedGates.join(", ")} (maximum ${parameters.maxUncheckedGates})`,
    );
  }
  if (
    parameters.requireLeverageGateChecked &&
    result.uncheckedGates.includes("interest_coverage") &&
    result.uncheckedGates.includes("debt_to_assets")
  ) {
    reasons.push(
      "NO_LEVERAGE_GATE_CHECKED: interest_coverage and debt_to_assets are both unchecked",
    );
  }
  if (qualityScore === null) {
    reasons.push(
      `INSUFFICIENT_PIOTROSKI: ${quality.computable} computable tests (minimum ${parameters.minPiotroskiComputable})`,
    );
  }
  if (improvementScore === null) {
    reasons.push(
      `INSUFFICIENT_IMPROVEMENT: ${percentiles.length} trend percentiles (minimum ${parameters.minImprovementComputable})`,
    );
  }

  const candidate = reasons.length === 0;
  const overallScore =
    candidate && qualityScore !== null && improvementScore !== null
      ? (parameters.qualityWeight * qualityScore +
          parameters.improvementWeight * improvementScore) /
        totalWeight
      : null;
  return {
    candidate,
    notCandidateReasons: reasons,
    qualityScore,
    improvementScore,
    trendPercentiles,
    overallScore,
  };
}

export interface RankEntry {
  key: string;
  overallScore: number | null;
  qualityScore: number | null;
  /** Safety gates that could not be checked. Optional; used only to order ties for display. */
  uncheckedGateCount?: number | null;
  /** Piotroski tests that could be computed. Optional; used only to order ties for display. */
  piotroskiComputable?: number | null;
}

/**
 * Competition ranking of the entries that have an overall score: equal scores share a rank (1, 2, 2, 4).
 * Entries without an overall score get no rank.
 */
export function rankCandidates(entries: RankEntry[]): Map<string, number> {
  const scored = entries.filter(
    (entry): entry is RankEntry & { overallScore: number } =>
      entry.overallScore !== null,
  );
  const ranks = new Map<string, number>();
  for (const entry of scored) {
    const better = scored.filter(
      (other) => other.overallScore > entry.overallScore,
    ).length;
    ranks.set(entry.key, better + 1);
  }
  return ranks;
}

/**
 * Display order, which never changes a score or a rank: overall score (high first); then fewer unchecked
 * safety gates (more of the company was verified); then more computable Piotroski tests (more evidence);
 * then quality score (high first); then key. A missing count sorts after a present one.
 */
export function compareForDisplay(first: RankEntry, second: RankEntry): number {
  const byOverall = (second.overallScore ?? -1) - (first.overallScore ?? -1);
  if (byOverall !== 0) return byOverall;
  const firstUnchecked = first.uncheckedGateCount ?? Number.POSITIVE_INFINITY;
  const secondUnchecked = second.uncheckedGateCount ?? Number.POSITIVE_INFINITY;
  if (firstUnchecked !== secondUnchecked)
    return firstUnchecked < secondUnchecked ? -1 : 1;
  const byComputable =
    (second.piotroskiComputable ?? -1) - (first.piotroskiComputable ?? -1);
  if (byComputable !== 0) return byComputable;
  const byQuality = (second.qualityScore ?? -1) - (first.qualityScore ?? -1);
  if (byQuality !== 0) return byQuality;
  return first.key < second.key ? -1 : first.key > second.key ? 1 : 0;
}
