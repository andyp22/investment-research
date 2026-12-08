# Investment Research

A personal web app that finds undervalued US companies, flags favourable entry points, and tracks exit rules. It starts with the S&P 500 and benchmarks everything against SPY. Fundamentals come from SEC EDGAR and prices from the Tiingo free tier. It is a research tool, not financial advice.

Work so far covers data ingestion and a fundamentals-only quality score. The screener UI, auth, brokerage sync and backtests are not built yet. Current state: [docs/handoff.md](docs/handoff.md).

## Requirements

- Node.js 24 (see `.nvmrc`)
- pnpm
- Docker, for Postgres 17
- A Tiingo API key (free tier)
- An email-style User-Agent string for SEC requests

## Installation

1. Install dependencies:

   ```bash
   pnpm install
   ```

   The `postinstall` script applies the `fin-ratios` patch in `patches/`.

2. Create `.env.local` in the project root:

   ```
   DATABASE_URL=postgres://app:localdev@localhost:5432/investment
   SEC_USER_AGENT="Your Name you@example.com"
   TIINGO_API_KEY=your_tiingo_key
   ```

3. Start Postgres and create the schema:

   ```bash
   docker compose up -d
   pnpm run db:push
   ```

4. Load the S&P 500 universe and SEC facts (takes a while):

   ```bash
   pnpm run ingest universe
   pnpm run ingest facts --all
   ```

   Do not put `--` before the arguments. Details: [docs/sp500-data-ingestion.md](docs/sp500-data-ingestion.md).

5. Optional: create a read-only database role for count checks (`scripts/db-counts.ts`). Choose a password, run the command below, then add `DATABASE_URL_READONLY=postgres://readonly_app:PASSWORD@localhost:5432/investment` to `.env.local`:

   ```bash
   docker compose exec -T db psql -U app -d investment -v ro_password=PASSWORD < scripts/sql/create-readonly-role.sql
   ```

6. Prices are optional and use the Tiingo budget (500 symbols a month). Run a dry run first, and read the docs before using `--run`:

   ```bash
   pnpm tsx --env-file=.env.local scripts/price-sync.ts
   ```

7. Start the app and verify the setup:

   ```bash
   pnpm dev       # http://localhost:3000
   pnpm verify    # tests, typecheck and lint
   ```

## Backup and restore

Backups go to `/mnt/f/InvestmentAppDbBackups` (override with `BACKUP_DIR`). They live outside the Docker volume, so `docker compose down -v` does not delete them. The nightly job (`scripts/nightly.sh`) runs the backup after the price sync and the snapshot. You can run it by hand too.

**Back up:**

```bash
pnpm run db:backup
```

It writes three files per run, named with a timestamp:

- `investment-TIMESTAMP.dump`: full custom-format dump, checked for readability
- `investment-TIMESTAMP-snapshots.sql.gz`: readable copy of `analysis_snapshots` and `positions`
- `investment-TIMESTAMP-manifest.txt`: row counts and the dump's SHA-256

Daily files older than 14 days (`KEEP_DAYS`) are deleted. Backups made on the 1st of a month are kept.

Before it dumps anything, the script compares the Postgres server it would dump with the server the app connects to (`scripts/db-identity.ts`). If they differ, it stops with "not the app database" and writes no file. This can happen when WSL reaches two Docker engines (the native `dockerd` and Docker Desktop's). Keep Docker Desktop's WSL integration off for Ubuntu. The manifest records the server's `system_identifier`.

The script also refuses when `companies` or `price_daily` has 0 rows, or when the count fails. Matching identities do not prove the database has data: if the app and `docker compose` both reach the same stale engine, they agree and an empty copy would be backed up (the 2026-12-05 incident). A side effect: `pnpm run db:reset` stops at its backup step on an empty or half-built database, because the backup comes first. To reset such a database, first check which Docker engine `docker compose` reaches (`ls -l /var/run/docker.sock` should show the native `dockerd`), because `down -v` deletes that engine's volume. Then skip the script and run the steps by hand: `docker compose down -v && docker compose up -d && pnpm run db:push`, then re-create the read-only role. Only do this when you have checked that nothing in the database is worth keeping.

**Test a restore** into a scratch database. Do this first, and it does not touch live data. The scratch database lives in the live cluster, where the read-only role already exists. To restore into a new, empty cluster instead, create that role first (see "Restore for real"):

```bash
backup_dir=/mnt/f/InvestmentAppDbBackups
dump_file=$(ls -t $backup_dir/investment-*.dump | head -1)
docker compose exec db createdb -U app restore_test
docker compose exec -T db pg_restore -U app -d restore_test --no-owner < "$dump_file"
```

Compare the restored counts with the manifest, and check the checksum:

```bash
manifest=$(ls -t $backup_dir/investment-*-manifest.txt | head -1)
tables="companies universe_members sec_facts sec_fetch_state price_daily corporate_actions analysis_snapshots positions"
diff <(grep -E "^($(echo $tables | tr ' ' '|')):" "$manifest") \
     <(for table_name in $tables; do
         echo "$table_name: $(docker compose exec -T db psql -U app -d restore_test -tAc "select count(*) from $table_name" | tr -d '\r')"
       done) && echo "COUNTS MATCH"
sha256sum "$dump_file" | diff - <(tail -1 "$manifest") && echo "CHECKSUM MATCH"
docker compose exec db dropdb -U app restore_test
```

A few extra rows in `price_daily` are expected if a price sync ran between the dump and the manifest. Any other difference is not.

**Restore for real** (this replaces the live database; only do it after a data loss):

```bash
docker compose down -v          # wipes the Docker volume, and the roles with it
docker compose up -d
# wait until the database accepts connections: docker compose exec db pg_isready -U app
# Create the read-only role BEFORE the restore (installation step 5). The dump grants privileges
# to it, and a new cluster does not have it. Without it the restore fails at
# "GRANT USAGE ON SCHEMA public TO readonly_app" with "role does not exist"
# (seen with pg_restore --exit-on-error).
docker compose exec -T db psql -U app -d investment -v ro_password=PASSWORD < scripts/sql/create-readonly-role.sql
docker compose exec -T db pg_restore -U app -d investment --no-owner < "$dump_file"
```

Do not run `pnpm run db:push` first, because the dump already contains the schema. Use the same password as before, so `DATABASE_URL_READONLY` in `.env.local` stays valid. Then run `pnpm tsx --env-file=.env.local scripts/db-counts.ts` to check the counts. `pnpm run db:reset` runs a backup before it wipes anything.

## Testing

Tests are written test first. Every test must be able to fail, and a bug claim needs a failing test as proof.

| Command | What it runs | Needs Docker |
| --- | --- | --- |
| `pnpm test` | Unit tests. Skips `*.integration.test.ts`. | No |
| `pnpm verify` | Unit tests, the typecheck and lint. | No |
| `pnpm test:coverage` | Unit tests with a coverage report for `src/lib`. HTML is in `coverage/`. | No |
| `pnpm test:integration` | Integration tests against the test database. | Yes |

### The test database

Integration tests need a real Postgres, because the code under test uses transactions, upserts and constraints. They run against a second, throwaway database. They never touch the real one.

| | Real database | Test database |
| --- | --- | --- |
| Docker service | `db` | `db-test` (profile `test`) |
| Host port | 5432 | 5433 |
| Database name | `investment` | `investment_test` |
| Data | Docker volume `pgdata` | In memory only. It is gone when the container stops. |
| Connection | `DATABASE_URL` in `.env.local` | `postgres://app:localdev@localhost:5433/investment_test`, or `TEST_DATABASE_URL` |

**Use it:**

```bash
pnpm test:db:up         # start the container and wait until it is healthy
pnpm test:db:push       # create the tables (run again after a schema change)
pnpm test:integration   # run the integration tests
pnpm test:db:down       # stop and remove the container
```

The container is not started by `docker compose up`, and `pnpm run db:reset` does not touch it. A restart or `test:db:down` empties it, so run `test:db:push` again after `test:db:up`.

**Write an integration test:** name the file `something.integration.test.ts`, next to the code it tests.

```ts
import { afterAll, beforeEach } from "vitest";
import { connectTestDb } from "../db/test-db";

const testDb = connectTestDb();   // testDb.db is a Drizzle client, testDb.pool is the pg pool
beforeEach(() => testDb.reset()); // empties every table and restarts the id counters
afterAll(() => testDb.close());
```

Code under test that imports `src/lib/db` (for example `asof-db.ts` and `snapshot-db.ts`) works as is: during `pnpm test:integration` the config sets `DATABASE_URL` to the test database, so those modules cannot reach the real one. Seed rows through `testDb.db` and call the real functions. `src/lib/sec/asof-db.integration.test.ts` is an example of this.

Each test starts with empty tables, so insert the rows the test needs. Integration test files run one at a time because they share one database. `src/lib/db/test-db.integration.test.ts` is a working example.

**Safety:** `connectTestDb()` and `drizzle.test.config.ts` call `assertSafeTestDatabaseUrl` (`src/lib/db/test-db-guard.ts`) before they connect. It refuses a URL with a query string (it could override the host and port), a host that is not local, and any database name that does not end in `_test`. It always refuses port 5432, the production port, so it does not depend on `DATABASE_URL`. Tests do not load `.env.local`, so that variable is usually unset. When it is set, the guard also refuses the same machine and port, and it treats `localhost`, `127.0.0.1` and `[::1]` as one machine. The test database config never reads `.env.local`. Any CI Postgres service for these tests must not use port 5432, or the guard refuses it. Do not point `TEST_DATABASE_URL` at the real database: the tests would wipe it, and the guard exists to stop that.

**Not covered:** a production-sized dataset. The test database holds only what a test inserts.

## Dependencies

Runtime:

| Package | Use |
| --- | --- |
| next, react, react-dom | App framework (Next.js App Router) |
| drizzle-orm, pg | Postgres access |
| zod | Validation |
| recharts | Charts |
| fin-ratios | Scoring math cross-check (patched, see `patches/`) |
| cheerio, domhandler | HTML parsing (S&P 500 list) |

Development:

| Package | Use |
| --- | --- |
| typescript, @types/* | Types |
| vitest, @vitest/coverage-v8 | Tests and coverage |
| tsx | Run scripts |
| drizzle-kit | Schema push |
| eslint, eslint-config-next | Linting |
| tailwindcss, @tailwindcss/turbopack | Styling |
| patch-package | Applies the fin-ratios patch |

## Documentation

- [Testing](#testing): test commands and the test database (above)
- [docs/handoff.md](docs/handoff.md): current state and next work
- [docs/architecture.md](docs/architecture.md): code layout, data model, design rules
- [docs/roadmap.md](docs/roadmap.md): goal and plan
- [docs/decisions.md](docs/decisions.md): standing decisions
- [docs/known-issues.md](docs/known-issues.md) and [docs/risks.md](docs/risks.md)
