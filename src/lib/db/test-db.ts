import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import {
  assertSafeTestDatabaseUrl,
  DEFAULT_TEST_DATABASE_URL,
} from "./test-db-guard";

/**
 * A connection to the throwaway test database, for integration tests only.
 * The guard runs before any connection opens. Start the database with `pnpm test:db:up`
 * and create the tables with `pnpm test:db:push`.
 */
export interface TestDb {
  db: NodePgDatabase<typeof schema>;
  pool: Pool;
  /** Empties every table and restarts id counters. Call in beforeEach. */
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export function connectTestDb(): TestDb {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
  // The integration config sets DATABASE_URL to the test URL so app modules use the test database.
  // In that case there is no production URL left to compare with: the config already checked it.
  const productionUrl =
    process.env.DATABASE_URL === url ? undefined : process.env.DATABASE_URL;
  assertSafeTestDatabaseUrl(url, productionUrl);
  const pool = new Pool({ connectionString: url, max: 4 });
  const db = drizzle({ client: pool, schema });

  const reset = async () => {
    const tables = await pool.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    if (tables.rows.length === 0) {
      throw new Error(
        "The test database has no tables. Run `pnpm test:db:push` first.",
      );
    }
    const names = tables.rows.map((row) => `"${row.tablename}"`).join(", ");
    await pool.query(`TRUNCATE ${names} RESTART IDENTITY CASCADE`);
  };

  return { db, pool, reset, close: () => pool.end() };
}
