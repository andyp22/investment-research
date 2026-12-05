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

5. Prices are optional and use the Tiingo budget (500 symbols a month). Run a dry run first, and read the docs before using `--run`:

   ```bash
   pnpm tsx --env-file=.env.local scripts/price-sync.ts
   ```

6. Start the app and verify the setup:

   ```bash
   pnpm dev       # http://localhost:3000
   pnpm verify    # tests and typecheck
   ```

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
