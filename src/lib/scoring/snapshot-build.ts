import type { AnnualRecord } from "../sec/types";
import {
  computeFundamentals,
  peerObservation,
  type FundamentalsResult,
} from "./fundamentals";
import {
  benchmarksForSector,
  buildPeerBenchmarks,
  type PeerObservation,
} from "./peers";
import {
  rankCandidates,
  scoreFundamentals,
  type FundamentalsScore,
} from "./ranking";
import {
  buildSnapshotRow,
  type SnapshotParameters,
  type SnapshotRow,
} from "./snapshot";
import { buildTrendDistributions, trendValuesOf } from "./trend-percentiles";

/**
 * The pure part of snapshotting: from each member's as-of records to scores, ranks and rows. No DB,
 * no network, no clock. `snapshot-db.ts` loads the members and records, then calls this.
 * Every member gets exactly one row, scored or not (an unscored company has null scores and the reason).
 */

export interface SnapshotMember {
  id: number;
  ticker: string;
  route: string;
  /** GICS sector. Null when unknown. */
  sector: string | null;
}

export interface SnapshotEntry {
  ticker: string;
  sector: string | null;
  scoringRoute: string;
  result: FundamentalsResult;
  score: FundamentalsScore;
  /** Competition rank among candidates; null for a non-candidate. */
  rank: number | null;
}

export interface BuiltSnapshots {
  rows: SnapshotRow[];
  entries: SnapshotEntry[];
  parameters: SnapshotParameters;
  candidateCount: number;
}

export interface BuildSnapshotsOptions {
  /** "YYYY-MM-DD". The records must already be limited to what was public on this date. */
  asOf: string;
  universe: string;
  tagPolicy: string;
  parameters: SnapshotParameters;
}

export function buildSnapshotsFromMembers(
  members: readonly SnapshotMember[],
  recordsByCompany: ReadonlyMap<number, AnnualRecord[]>,
  options: BuildSnapshotsOptions,
): BuiltSnapshots {
  const { parameters } = options;
  const recordsOf = (member: SnapshotMember): AnnualRecord[] => {
    const records = recordsByCompany.get(member.id);
    if (records === undefined) {
      throw new Error(
        `No records were loaded for ${member.ticker} (company ${member.id}). Every member needs an entry, even an empty one.`,
      );
    }
    return records;
  };

  // Sector benchmarks come from the companies that would be scored.
  const observations: PeerObservation[] = [];
  for (const member of members) {
    const observation = peerObservation(
      member.route,
      member.sector,
      recordsOf(member),
    );
    if (observation) observations.push(observation);
  }
  const benchmarkTable = buildPeerBenchmarks(
    observations,
    parameters.minimumPeers,
  );

  // Results (the gates need the sector benchmarks).
  const results = members.map((member) => ({
    member,
    result: computeFundamentals(member.route, recordsOf(member), {
      peerBenchmarks: benchmarksForSector(benchmarkTable, member.sector),
      trendWindowYears: parameters.trendWindowYears,
    }),
  }));

  // Sector percentiles of the trend values over every scored company, then scores and ranks.
  const trendDistributions = buildTrendDistributions(
    results.flatMap(({ member, result }) =>
      result.scored
        ? [{ sector: member.sector, values: trendValuesOf(result.improvement) }]
        : [],
    ),
    parameters.minimumPeers,
  );
  const interim = results.map(({ member, result }) => ({
    member,
    result,
    score: scoreFundamentals(
      result,
      { sector: member.sector, distributions: trendDistributions },
      parameters.ranking,
    ),
  }));
  const ranks = rankCandidates(
    interim.map((item) => ({
      key: item.member.ticker,
      overallScore: item.score.overallScore,
      qualityScore: item.score.qualityScore,
    })),
  );
  const candidateCount = interim.filter((item) => item.score.candidate).length;

  const entries: SnapshotEntry[] = [];
  const rows: SnapshotRow[] = [];
  for (const { member, result, score } of interim) {
    const rank = ranks.get(member.ticker) ?? null;
    entries.push({
      ticker: member.ticker,
      sector: member.sector,
      scoringRoute: member.route,
      result,
      score,
      rank,
    });
    rows.push(
      buildSnapshotRow({
        companyId: member.id,
        asOf: options.asOf,
        universe: options.universe,
        tagPolicy: options.tagPolicy,
        scoringRoute: member.route,
        sector: member.sector,
        result,
        score,
        rank,
        candidateCount,
        parameters,
      }),
    );
  }
  return { rows, entries, parameters, candidateCount };
}
