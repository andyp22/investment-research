import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "../db";
import type { AsOfOptions } from "../sec/asof";
import { getRecordsAsOf } from "../sec/asof-db";
import { peerObservation } from "./fundamentals";
import {
  DEFAULT_MIN_PEERS,
  buildPeerBenchmarks,
  type PeerBenchmarkTable,
  type PeerObservation,
} from "./peers";

/**
 * The only DB-touching part of peer benchmarking, kept apart from peers.ts so the pure logic can be tested
 * without DATABASE_URL. First pass over the universe: each current member that would be scored contributes
 * its newest current ratio and interest coverage; the benchmarks are the per-sector medians. Needs `companies.gics_sector`
 * (run `pnpm run db:push`, then `pnpm run ingest universe`).
 */
export async function loadPeerBenchmarks(options: {
  asOf: string;
  universe?: string;
  minimumPeers?: number;
  numYears?: number;
  tagPolicy?: AsOfOptions["tagPolicy"];
}): Promise<PeerBenchmarkTable> {
  const members = await db
    .select({
      id: schema.companies.id,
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
        eq(schema.universeMembers.universe, options.universe ?? "sp500"),
        isNull(schema.universeMembers.removedOn),
      ),
    );

  const observations: PeerObservation[] = [];
  for (const member of members) {
    const records = await getRecordsAsOf(member.id, {
      asOf: options.asOf,
      numYears: options.numYears ?? 10,
      tagPolicy: options.tagPolicy ?? "fallback",
    });
    const observation = peerObservation(member.route, member.sector, records);
    if (observation) observations.push(observation);
  }
  return buildPeerBenchmarks(
    observations,
    options.minimumPeers ?? DEFAULT_MIN_PEERS,
  );
}
