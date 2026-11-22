import { and, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema";
import {
  companies,
  secFacts,
  secFetchState,
  universeMembers,
} from "../db/schema";
import type { SecClient } from "../sec/client";
import { factsToRows } from "../sec/rows";

type Db = NodePgDatabase<typeof schema>;

const CHUNK = 1000;

export interface TargetCompany {
  id: number;
  cik: number;
  ticker: string;
}

/** Fetch one company's SEC facts and store every annual value for the tags we use. */
export async function ingestCompanyFacts(
  db: Db,
  client: SecClient,
  company: TargetCompany,
): Promise<{ rows: number; latestFiled: string | null }> {
  const facts = await client.getCompanyFacts(company.cik);
  const rows = factsToRows(facts).map((r) => ({ companyId: company.id, ...r }));

  for (let i = 0; i < rows.length; i += CHUNK) {
    await db
      .insert(secFacts)
      .values(rows.slice(i, i + CHUNK))
      .onConflictDoNothing();
  }

  const latestFiled = rows.reduce<string | null>(
    (m, r) => (m === null || r.filedDate > m ? r.filedDate : m),
    null,
  );
  const now = new Date();
  await db
    .insert(secFetchState)
    .values({
      companyId: company.id,
      lastFetchedAt: now,
      latestFiledDate: latestFiled,
      lastStatus: 200,
    })
    .onConflictDoUpdate({
      target: secFetchState.companyId,
      set: {
        lastFetchedAt: now,
        latestFiledDate: latestFiled,
        lastStatus: 200,
      },
    });

  return { rows: rows.length, latestFiled };
}

/** Current members of a universe, with when each was last fetched. */
export async function listUniverseCompanies(db: Db, universe = "sp500") {
  return db
    .select({
      id: companies.id,
      cik: companies.cik,
      ticker: companies.ticker,
      lastFetchedAt: secFetchState.lastFetchedAt,
    })
    .from(companies)
    .innerJoin(universeMembers, eq(universeMembers.companyId, companies.id))
    .leftJoin(secFetchState, eq(secFetchState.companyId, companies.id))
    .where(
      and(
        eq(universeMembers.universe, universe),
        isNull(universeMembers.removedOn),
      ),
    )
    .orderBy(companies.ticker);
}
