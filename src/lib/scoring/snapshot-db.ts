import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "../db";
import type { AsOfOptions } from "../sec/asof";
import { getRecordsAsOf } from "../sec/asof-db";
import type { AnnualRecord } from "../sec/types";
import { DEFAULT_MIN_PEERS } from "./peers";
import {
  DEFAULT_RANKING_PARAMETERS,
  type RankingParameters,
} from "./ranking";
import { DEFAULT_SAFETY_THRESHOLDS } from "./safety-gates";
import type { SnapshotParameters, SnapshotRow } from "./snapshot";
import {
  buildSnapshotsFromMembers,
  type BuiltSnapshots,
  type SnapshotMember,
} from "./snapshot-build";
import { DEFAULT_TREND_WINDOW_YEARS } from "./improvement";
import { saveSnapshotRows } from "./snapshot-save-db";

/**
 * The DB-touching part of snapshotting, kept apart from the pure modules so they can be tested without
 * DATABASE_URL. Needs `companies.gics_sector` (run `pnpm run db:push`, then `pnpm run ingest universe`).
 */

export type {
  BuiltSnapshots,
  SnapshotEntry,
} from "./snapshot-build";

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

  const members: SnapshotMember[] = await db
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

  const recordsByCompany = new Map<number, AnnualRecord[]>();
  for (const member of members) {
    recordsByCompany.set(
      member.id,
      await getRecordsAsOf(member.id, {
        asOf: options.asOf,
        numYears: 10,
        tagPolicy,
      }),
    );
  }

  return buildSnapshotsFromMembers(members, recordsByCompany, {
    asOf: options.asOf,
    universe,
    tagPolicy,
    parameters,
  });
}

/** Upserts the rows into the real database. See `saveSnapshotRows` for the rules. */
export async function saveSnapshots(rows: SnapshotRow[]): Promise<number> {
  return saveSnapshotRows(db, rows);
}
