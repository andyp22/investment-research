/**
 * Prints row counts for every table, snapshot rows per as-of date and methodology
 * version, and the price revision count. Read-only.
 *
 * Usage: pnpm tsx --env-file=.env.local scripts/db-counts.ts
 *
 * Connects with DATABASE_URL_READONLY (role readonly_app, see
 * scripts/sql/create-readonly-role.sql). It never falls back to DATABASE_URL,
 * so it cannot write even by mistake.
 */
import { Pool } from "pg";

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL_READONLY;
  if (!connectionString) {
    throw new Error("DATABASE_URL_READONLY is not set (see scripts/sql/create-readonly-role.sql)");
  }
  const pool = new Pool({ connectionString, max: 1 });
  try {
    const tables = await pool.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' order by tablename",
    );
    console.log("Row counts");
    for (const table of tables.rows) {
      // Names come from pg_tables, and are quoted.
      const result = await pool.query<{ row_count: string }>(
        `select count(*) as row_count from "${table.tablename}"`,
      );
      console.log(`  ${table.tablename}: ${result.rows[0].row_count}`);
    }

    const snapshots = await pool.query(
      `select as_of_date::text as as_of_date, methodology_version,
              count(*) as rows, count(overall_score) as with_overall_score
         from analysis_snapshots
        group by 1, 2
        order by 1 desc, 2`,
    );
    console.log("\nSnapshots (as-of date, methodology, rows, rows with an overall score)");
    for (const row of snapshots.rows) {
      console.log(
        `  ${row.as_of_date}  ${row.methodology_version}  ${row.rows}  ${row.with_overall_score}`,
      );
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
