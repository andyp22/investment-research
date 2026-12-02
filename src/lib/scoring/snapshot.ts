import type { analysisSnapshots } from "../db/schema";
import type { FundamentalsResult } from "./fundamentals";
import {
  FUNDAMENTALS_METHODOLOGY_VERSION,
  IMPROVEMENT_METHOD,
  type FundamentalsScore,
  type RankingParameters,
} from "./ranking";
import type { SafetyGateThresholds } from "./safety-gates";

/**
 * Maps one company's fundamentals result, score and rank to an `analysis_snapshots` row. Pure: no DB, no
 * network (the type import is erased). The row is what makes an honest forward test possible: what the
 * system said on a given as-of date, with the rules that produced it.
 *
 * Column use in this methodology (fundamentals-only): quality_score = Piotroski share, overall_score =
 * fundamentals score (candidates only); the improvement score and each trend percentile are in `detail.score`. valuation_score, momentum_score, risk_score, price and fair values
 * stay null: valuation, momentum and prices are not built yet.
 */
export type SnapshotRow = typeof analysisSnapshots.$inferInsert;

export interface SnapshotParameters {
  ranking: RankingParameters;
  thresholds: SafetyGateThresholds;
  trendWindowYears: number;
  minimumPeers: number;
}

export const SNAPSHOT_CAVEATS: readonly string[] = [
  "GICS sector and universe membership are today's, not point-in-time: a snapshot with a past as-of date is optimistic (survivorship and classification bias).",
  "The improvement score is relative: it is a percentile within the GICS sector, so it depends on the other companies in the sector and universe on that date. The Piotroski tests are binary pass/fail.",
  "Weights, minimum counts and thresholds are the author's choices and unvalidated; forward-test before trusting the ranking.",
  "Valuation, momentum and prices are not included, so overall_score is a fundamentals-only score.",
];

export interface SnapshotInput {
  companyId: number;
  asOf: string;
  universe: string;
  tagPolicy: string;
  scoringRoute: string;
  sector: string | null;
  result: FundamentalsResult;
  score: FundamentalsScore;
  /** Competition rank among candidates, or null for a non-candidate. */
  rank: number | null;
  candidateCount: number;
  parameters: SnapshotParameters;
}

export function buildSnapshotRow(input: SnapshotInput): SnapshotRow {
  return {
    companyId: input.companyId,
    asOfDate: input.asOf,
    methodologyVersion: FUNDAMENTALS_METHODOLOGY_VERSION,
    qualityScore: input.score.qualityScore,
    valuationScore: null,
    momentumScore: null,
    riskScore: null,
    overallScore: input.score.overallScore,
    price: null,
    fairValueBear: null,
    fairValueBase: null,
    fairValueBull: null,
    detail: {
      kind: "fundamentals",
      methodologyVersion: FUNDAMENTALS_METHODOLOGY_VERSION,
      asOf: input.asOf,
      universe: input.universe,
      tagPolicy: input.tagPolicy,
      scoringRoute: input.scoringRoute,
      sector: input.sector,
      rank: input.rank,
      candidateCount: input.candidateCount,
      improvementMethod: IMPROVEMENT_METHOD,
      score: input.score,
      result: input.result,
      parameters: input.parameters,
      caveats: SNAPSHOT_CAVEATS,
    },
  };
}
