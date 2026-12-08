import { and, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema";
import { companies, universeMembers } from "../db/schema";
import type { SecClient } from "../sec/client";
import { classify } from "./classify";
import type { UniverseEntry } from "./sp500-csv";

type Db = NodePgDatabase<typeof schema>;

export interface UniverseResult {
  loaded: number;
  unresolved: string[];
  /** Extra share-class tickers that map to a company already loaded (e.g. GOOG after GOOGL). */
  duplicateShareClasses: string[];
  failed: { ticker: string; error: string }[];
  removed: number;
}

/**
 * Load a universe (e.g. the S&P 500) into `companies` and `universe_members`.
 * Safe to re-run: companies are upserted by CIK, and members missing from the list are
 * marked removed rather than deleted.
 */
export async function ingestUniverse(
  db: Db,
  client: SecClient,
  entries: UniverseEntry[],
  universe = "sp500",
  log: (msg: string) => void = console.log,
): Promise<UniverseResult> {
  const result: UniverseResult = {
    loaded: 0,
    unresolved: [],
    duplicateShareClasses: [],
    failed: [],
    removed: 0,
  };
  const seenCiks = new Set<number>();
  const keptCompanyIds: number[] = [];
  const failedCiks: number[] = [];
  const today = new Date().toISOString().slice(0, 10);

  for (const [position, entry] of entries.entries()) {
    try {
      const cik =
        entry.cik ?? (await client.lookupTicker(entry.ticker))?.cik ?? null;
      if (cik === null) {
        result.unresolved.push(entry.ticker);
        continue;
      }
      if (seenCiks.has(cik)) {
        result.duplicateShareClasses.push(entry.ticker);
        continue;
      }
      seenCiks.add(cik);

      const sub = await client.getSubmissions(cik);
      const route = classify({ sic: sub.sic, gicsSector: entry.gicsSector });

      const [row] = await db
        .insert(companies)
        .values({
          cik,
          ticker: entry.ticker,
          name: entry.name ?? sub.name,
          sic: sub.sic,
          sicDescription: sub.sicDescription,
          gicsSector: entry.gicsSector,
          gicsSubIndustry: entry.gicsSubIndustry,
          exchange: sub.exchanges[0] ?? null,
          scoringRoute: route,
        })
        .onConflictDoUpdate({
          target: companies.cik,
          set: {
            ticker: entry.ticker,
            name: entry.name ?? sub.name,
            sic: sub.sic,
            sicDescription: sub.sicDescription,
            gicsSector: entry.gicsSector,
            gicsSubIndustry: entry.gicsSubIndustry,
            exchange: sub.exchanges[0] ?? null,
            scoringRoute: route,
            updatedAt: new Date(),
          },
        })
        .returning({ id: companies.id });
      if (!row) throw new Error("upsert returned no row");

      await db
        .insert(universeMembers)
        .values({
          universe,
          companyId: row.id,
          addedOn: entry.dateAdded,
          removedOn: null,
        })
        .onConflictDoUpdate({
          target: [universeMembers.universe, universeMembers.companyId],
          set: {
            removedOn: null,
            // A list without a date must not erase the stored one.
            ...(entry.dateAdded ? { addedOn: entry.dateAdded } : {}),
          },
        });

      keptCompanyIds.push(row.id);
      result.loaded++;
      if ((position + 1) % 25 === 0) log(`  universe: ${position + 1}/${entries.length}`);
    } catch (error) {
      if (entry.cik !== null) failedCiks.push(entry.cik);
      result.failed.push({
        ticker: entry.ticker,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Anyone not in this load is no longer a member. Only do this if the load looks healthy.
  if (keptCompanyIds.length > 0 && result.failed.length < entries.length / 10) {
    // A failed entry is still on the list. Its lookup failing says nothing about membership.
    if (result.failed.length > 0) {
      const onListButFailed = await db
        .select({ id: companies.id })
        .from(companies)
        .where(
          or(
            inArray(companies.ticker, result.failed.map((failure) => failure.ticker)),
            inArray(companies.cik, failedCiks),
          ),
        );
      keptCompanyIds.push(...onListButFailed.map((company) => company.id));
    }
    const gone = await db
      .update(universeMembers)
      .set({ removedOn: today })
      .where(
        and(
          eq(universeMembers.universe, universe),
          isNull(universeMembers.removedOn),
          notInArray(universeMembers.companyId, keptCompanyIds),
        ),
      )
      .returning({ id: universeMembers.id });
    result.removed = gone.length;
  } else if (result.failed.length > 0) {
    log("  skipped marking removed members because too many lookups failed");
  }

  return result;
}
