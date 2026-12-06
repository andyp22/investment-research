import { pool } from "../src/lib/db";

/** Prints the system identifier of the Postgres server the app connects to. Used by backup-db.sh. */
async function main() {
  const result = await pool.query("select system_identifier::text as identifier from pg_control_system()");
  console.log(result.rows[0].identifier);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
