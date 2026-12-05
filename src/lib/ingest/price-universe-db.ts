import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "../db";
import { buildRecords } from "../sec/asof";
import { loadFactRows } from "../sec/asof-db";
import type { PriceUniverseCandidate } from "./price-universe";

/**
 * Builds the input for selectPriceUniverse from the DB. Same logic as scripts/price-universe.ts
 * (current members, open positions, as-of records with the fallback tag policy),
 * plus the "already counted this month" flag. Needs DATABASE_URL at import.
 */

export interface LoadedCandidates {
  candidates: PriceUniverseCandidate[];
  /** Upper-case ticker to company id, for every current member that loaded. */
  companyIdByTicker: Map<string, number>;
  failures: string[];
}

export interface LoadCandidatesOptions {
  /** "YYYY-MM-DD" */
  asOf: string;
  universe: string;
  /** Symbols that already count toward this month's cap. Upper case. */
  countedSymbols: ReadonlySet<string>;
}

export async function loadPriceUniverseCandidates(
  options: LoadCandidatesOptions,
): Promise<LoadedCandidates> {
  const members = await db
    .select({
      id: schema.companies.id,
      ticker: schema.companies.ticker,
      route: schema.companies.scoringRoute,
    })
    .from(schema.universeMembers)
    .innerJoin(
      schema.companies,
      eq(schema.universeMembers.companyId, schema.companies.id),
    )
    .where(
      and(
        eq(schema.universeMembers.universe, options.universe),
        isNull(schema.universeMembers.removedOn),
      ),
    );
  const openPositions = await db
    .select({ companyId: schema.positions.companyId })
    .from(schema.positions)
    .where(eq(schema.positions.isOpen, true));
  const heldCompanyIds = new Set(
    openPositions.map((position) => position.companyId),
  );

  const candidates: PriceUniverseCandidate[] = [];
  const companyIdByTicker = new Map<string, number>();
  const failures: string[] = [];

  for (const member of members) {
    try {
      const rows = await loadFactRows(member.id);
      const ticker = member.ticker.toUpperCase();
      candidates.push({
        ticker: member.ticker,
        route: member.route,
        records: buildRecords(rows, {
          asOf: options.asOf,
          numYears: 10,
          tagPolicy: "fallback",
        }),
        hasOpenPosition: heldCompanyIds.has(member.id),
        fetchedThisMonth: options.countedSymbols.has(ticker),
      });
      companyIdByTicker.set(ticker, member.id);
    } catch (error) {
      failures.push(
        `${member.ticker}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { candidates, companyIdByTicker, failures };
}
