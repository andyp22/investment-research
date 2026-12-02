import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { AsOfOptions } from "../sec/asof";
import { getRecordsAsOf } from "../sec/asof-db";
import type { AnnualRecord } from "../sec/types";
import {
  computeFundamentals,
  peerObservation,
  type FundamentalsResult,
} from "./fundamentals";
import {
  DEFAULT_MIN_PEERS,
  benchmarksForSector,
  buildPeerBenchmarks,
  type PeerObservation,
} from "./peers";
import {
  DEFAULT_RANKING_PARAMETERS,
  rankCandidates,
  scoreFundamentals,
  type FundamentalsScore,
  type RankingParameters,
} from "./ranking";
import { DEFAULT_SAFETY_THRESHOLDS } from "./safety-gates";
import {
  buildSnapshotRow,
  type SnapshotParameters,
  type SnapshotRow,
} from "./snapshot";
import { DEFAULT_TREND_WINDOW_YEARS } from "./improvement";
import { buildTrendDistributions, trendValuesOf } from "./trend-percentiles";

/**
 * The DB-touching part of snapshotting, kept apart from the pure modules so they can be tested without
 * DATABASE_URL. Needs `companies.gics_sector` (run `pnpm run db:push`, then `pnpm run ingest universe`).
 */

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

export async function buildFundamentalsSnapshots(options: {
  asOf: string;
  universe?: string;
  tagPolicy?: AsOfOptions["tagPolicy"];
  ranking?: RankingParameters;
  minimumPeers?: number;
  trendWindowYears?: number;
}): Promise<BuiltSnapshots> {
  const universe = options.universe ?? "sp500";
  const tagPolicy = options.tagPolicy ?? "fallback";
  const parameters: SnapshotParameters = {
    ranking: options.ranking ?? DEFAULT_RANKING_PARAMETERS,
    thresholds: DEFAULT_SAFETY_THRESHOLDS,
    trendWindowYears: options.trendWindowYears ?? DEFAULT_TREND_WINDOW_YEARS,
    minimumPeers: options.minimumPeers ?? DEFAULT_MIN_PEERS,
  };

  const members = await db
    .select({
      id: schema.companies.id,
      ticker: schema.companies.ticker,
      route: schema.companies.scoringRoute,
      sector: schema.companies.gicsSector,
    })
    .from(schema.universeMembers)
    .innerJoin(
      schema.companies,
      eq(schema.universeMembers.companyId, schema.companies.id),
    )
    .where(
      and(
        eq(schema.universeMembers.universe, universe),
        isNull(schema.universeMembers.removedOn),
      ),
    )
    .orderBy(schema.companies.ticker);

  // Pass 1: every member's records, and the sector benchmarks from the companies that would be scored.
  const recordsByCompany = new Map<number, AnnualRecord[]>();
  const observations: PeerObservation[] = [];
  for (const member of members) {
    const records = await getRecordsAsOf(member.id, {
      asOf: options.asOf,
      numYears: 10,
      tagPolicy,
    });
    recordsByCompany.set(member.id, records);
    const observation = peerObservation(member.route, member.sector, records);
    if (observation) observations.push(observation);
  }
  const benchmarkTable = buildPeerBenchmarks(
    observations,
    parameters.minimumPeers,
  );

  // Pass 2: results (the gates need the sector benchmarks).
  const results = members.map((member) => ({
    member,
    result: computeFundamentals(
      member.route,
      recordsByCompany.get(member.id)!,
      {
        peerBenchmarks: benchmarksForSector(benchmarkTable, member.sector),
        trendWindowYears: parameters.trendWindowYears,
      },
    ),
  }));

  // Pass 3: sector percentiles of the trend values over every scored company, then scores and ranks.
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
        universe,
        tagPolicy,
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

const CHUNK_SIZE = 100;

/**
 * Upsert on (company, as-of date, methodology version). Re-running the same date with the same version
 * OVERWRITES that day's snapshot, so bump FUNDAMENTALS_METHODOLOGY_VERSION whenever a rule changes.
 */
export async function saveSnapshots(rows: SnapshotRow[]): Promise<number> {
  for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
    await db
      .insert(schema.analysisSnapshots)
      .values(rows.slice(start, start + CHUNK_SIZE))
      .onConflictDoUpdate({
        target: [
          schema.analysisSnapshots.companyId,
          schema.analysisSnapshots.asOfDate,
          schema.analysisSnapshots.methodologyVersion,
        ],
        set: {
          qualityScore: sql`excluded.quality_score`,
          valuationScore: sql`excluded.valuation_score`,
          momentumScore: sql`excluded.momentum_score`,
          riskScore: sql`excluded.risk_score`,
          overallScore: sql`excluded.overall_score`,
          price: sql`excluded.price`,
          fairValueBear: sql`excluded.fair_value_bear`,
          fairValueBase: sql`excluded.fair_value_base`,
          fairValueBull: sql`excluded.fair_value_bull`,
          detail: sql`excluded.detail`,
          createdAt: sql`now()`,
        },
      });
  }
  return rows.length;
}
