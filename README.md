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
   pnpm verify    # tests and typecheck
   ```

## Backup and restore

Backups go to `/mnt/f/InvestmentAppDbBackups` (override with `BACKUP_DIR`). They live outside the Docker volume, so `docker compose down -v` does not delete them. Nothing schedules the backup yet, so run it by hand.

**Back up:**

```bash
pnpm run db:backup
```

It writes three files per run, named with a timestamp:

- `investment-TIMESTAMP.dump`: full custom-format dump, checked for readability
- `investment-TIMESTAMP-snapshots.sql.gz`: readable copy of `analysis_snapshots` and `positions`
- `investment-TIMESTAMP-manifest.txt`: row counts and the dump's SHA-256

Daily files older than 14 days (`KEEP_DAYS`) are deleted. Backups made on the 1st of a month are kept.

**Test a restore** into a scratch database. Do this first, and it does not touch live data:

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
docker compose down -v          # wipes the Docker volume
docker compose up -d
# wait until the database accepts connections: docker compose exec db pg_isready -U app
docker compose exec -T db pg_restore -U app -d investment --no-owner < "$dump_file"
```

Do not run `pnpm run db:push` first, because the dump already contains the schema. Then re-create the read-only role (installation step 5) and run `pnpm tsx --env-file=.env.local scripts/db-counts.ts` to check the counts. `pnpm run db:reset` runs a backup before it wipes anything.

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
| vitest | Tests |
| tsx | Run scripts |
| drizzle-kit | Schema push |
| eslint, eslint-config-next | Linting |
| tailwindcss, @tailwindcss/turbopack | Styling |
| patch-package | Applies the fin-ratios patch |

## Documentation

- [docs/handoff.md](docs/handoff.md): current state and next work
- [docs/architecture.md](docs/architecture.md): code layout, data model, design rules
- [docs/roadmap.md](docs/roadmap.md): goal and plan
- [docs/decisions.md](docs/decisions.md): standing decisions
- [docs/known-issues.md](docs/known-issues.md) and [docs/risks.md](docs/risks.md)
