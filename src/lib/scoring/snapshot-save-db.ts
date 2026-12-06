import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import type { SnapshotRow } from "./snapshot";

type Db = NodePgDatabase<typeof schema>;

const CHUNK_SIZE = 100;

/**
 * Upsert on (company, as-of date, methodology version). Re-running the same date with the same version
 * OVERWRITES that day's snapshot, so bump FUNDAMENTALS_METHODOLOGY_VERSION whenever a rule changes.
 * All chunks go in one transaction: a day's snapshot is written whole or not at all. Every row's rank and
 * candidate count describe the whole universe, so a half-written day would look complete but not be.
 * The database is a parameter so integration tests can use the throwaway test database.
 */
export async function saveSnapshotRows(
  database: Db,
  rows: SnapshotRow[],
): Promise<number> {
  await database.transaction(async (transaction) => {
    for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
      await transaction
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
  });
  return rows.length;
}
