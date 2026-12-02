import { latestFirstFiled } from "../sec/asof";
import type { AnnualRecord, NumericField } from "../sec/types";
import { evaluateAltmanPrime } from "./altman";
import { checkEligibility, type IneligibleReason } from "./eligibility";
import { DEFAULT_TREND_WINDOW_YEARS, evaluateImprovement } from "./improvement";
import {
  evaluatePiotroski,
  scorePiotroski,
  type PiotroskiScore,
} from "./piotroski";
import {
  NO_PEER_BENCHMARKS,
  type PeerBenchmarks,
  type PeerObservation,
} from "./peers";
import {
  DEFAULT_SAFETY_THRESHOLDS,
  currentRatioOf,
  evaluateSafetyGates,
  interestCoverageOf,
} from "./safety-gates";
import type { ScoreSignal } from "./types";

/**
 * One combined fundamentals result for a company on its as-of records. Pure: no DB, no network.
 * It reports facts and does NOT turn them into a rank or a verdict: which gates failed, which could
 * not be checked, how many Piotroski tests passed out of how many could be computed.
 * The caller stores it with the snapshot (the shape is JSON-friendly).
 */

/** Issue codes a scorer must keep visible (CONTEXT: tag switches, split jumps, derived liabilities). */
export const CARRIED_WARNING_CODES = [
  "TAG_SWITCH",
  "TAG_GAP",
  "LIABILITIES_DERIVED",
  "SHARES_JUMP",
] as const;

export type FundamentalsResult =
  | { scored: false; reason: IneligibleReason; message: string }
  | {
      scored: true;
      newestPeriodEnd: string;
      /** The record before the newest one, or null. Year-over-year tests still require it to be the previous fiscal year. */
      priorPeriodEnd: string | null;
      /** The safety gates. Only these count toward failedGates and uncheckedGates. */
      gates: ScoreSignal[];
      /**
       * Computed and kept for context, never counted as a failed or unchecked gate. Currently Altman Z'
       * (demoted 2026-11-28: on the S&P 500 it is driven mostly by retained earnings and asset turnover, not
       * near-term solvency). A "fail" status here only means the distress zone, not a failed gate.
       */
      informational: ScoreSignal[];
      /** The sector benchmarks the peer-relative gates used, for the audit trail (null entries when none). */
      peerBenchmarks: PeerBenchmarks;
      failedGates: string[];
      /** Gates that could not be evaluated (unknown is not a pass). */
      uncheckedGates: string[];
      piotroski: { signals: ScoreSignal[]; score: PiotroskiScore };
      improvement: ScoreSignal[];
      /**
       * Latest first-public date over every input used, across every record used (newest, prior and the
       * trend window), so a restated comparative counts. Never later than the as-of date by construction.
       */
      inputsFirstPublicOn: string | null;
      /** Distinct codes from CARRIED_WARNING_CODES found on the newest record, sorted. */
      carriedWarnings: string[];
    };

export interface FundamentalsOptions {
  /** Fiscal years in the trend window. Default 3. */
  trendWindowYears?: number;
  /**
   * Sector benchmarks for the peer-relative gates. Without them the current-ratio gate is not computable,
   * and interest coverage is only computable at or above its absolute floor.
   */
  peerBenchmarks?: PeerBenchmarks | null;
}

export function computeFundamentals(
  scoringRoute: string,
  records: AnnualRecord[],
  options: FundamentalsOptions = {},
): FundamentalsResult {
  const trendWindowYears =
    options.trendWindowYears ?? DEFAULT_TREND_WINDOW_YEARS;
  const eligibility = checkEligibility(scoringRoute, records);
  if (!eligibility.eligible) {
    return {
      scored: false,
      reason: eligibility.reason,
      message: eligibility.message,
    };
  }

  const { newestRecord, usableRecords } = eligibility;
  const newestIndex = usableRecords.indexOf(newestRecord);
  const priorRecord = newestIndex > 0 ? usableRecords[newestIndex - 1]! : null;

  const gates = evaluateSafetyGates(
    newestRecord,
    DEFAULT_SAFETY_THRESHOLDS,
    options.peerBenchmarks,
  );
  const informational = [evaluateAltmanPrime(newestRecord)];
  const piotroskiSignals = evaluatePiotroski(newestRecord, priorRecord);
  const improvement = evaluateImprovement(usableRecords, trendWindowYears);

  const everySignal = [
    ...gates,
    ...informational,
    ...piotroskiSignals,
    ...improvement,
  ];
  const fieldsUsed: NumericField[] = [
    ...new Set(everySignal.flatMap((signal) => signal.fieldsUsed)),
  ];
  const recordsUsed = new Set<AnnualRecord>([
    newestRecord,
    ...(priorRecord ? [priorRecord] : []),
    ...usableRecords.slice(-trendWindowYears),
  ]);
  let inputsFirstPublicOn: string | null = null;
  for (const record of recordsUsed) {
    const firstPublic = latestFirstFiled(record, fieldsUsed);
    if (
      firstPublic &&
      (inputsFirstPublicOn === null || firstPublic > inputsFirstPublicOn)
    ) {
      inputsFirstPublicOn = firstPublic;
    }
  }

  const carriedWarnings = [
    ...new Set(
      newestRecord.issues
        .map((issue) => issue.code)
        .filter((code) =>
          (CARRIED_WARNING_CODES as readonly string[]).includes(code),
        ),
    ),
  ].sort();

  return {
    scored: true,
    newestPeriodEnd: newestRecord.periodEnd,
    priorPeriodEnd: priorRecord?.periodEnd ?? null,
    gates,
    informational,
    peerBenchmarks: options.peerBenchmarks ?? NO_PEER_BENCHMARKS,
    failedGates: gates
      .filter((signal) => signal.status === "fail")
      .map((signal) => signal.name),
    uncheckedGates: gates
      .filter((signal) => signal.status === "not_computable")
      .map((signal) => signal.name),
    piotroski: {
      signals: piotroskiSignals,
      score: scorePiotroski(piotroskiSignals),
    },
    improvement,
    inputsFirstPublicOn,
    carriedWarnings,
  };
}

/**
 * First pass of peer scoring: this company's current ratio and interest coverage on its newest record, or null
 * when it would not be scored at all (so it does not count as a peer). Build the sector benchmarks from these
 * with buildPeerBenchmarks.
 */
export function peerObservation(
  scoringRoute: string,
  sector: string | null,
  records: AnnualRecord[],
): PeerObservation | null {
  const eligibility = checkEligibility(scoringRoute, records);
  if (!eligibility.eligible) return null;
  return {
    sector,
    currentRatio: currentRatioOf(eligibility.newestRecord),
    interestCoverage: interestCoverageOf(eligibility.newestRecord),
  };
}
