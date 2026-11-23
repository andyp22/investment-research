# Investment Research App: Project Context

Last updated: 2026-11-22. Keep this file current; it is the handoff between chat sessions.

## Goal

A personal web app that finds undervalued US companies likely to increase in value, then helps decide when to buy and sell.
Holding period: short ("sell as soon as possible"), which conflicts with slow value theses, so the design is:

1. **Candidate list (weekly):** safety gates, then valuation (margin of safety, reverse DCF), quality, improving fundamentals.
2. **Entry trigger (daily):** only flag candidates when price action turns favourable (trend, relative strength vs SPY, volume). Earnings dates are a risk flag.
3. **Exit rules set at entry:** profit target, stop loss, time stop. Alerts from the Fidelity holdings sync.

Honest framing: this is a research tool, not advice. Benchmark everything against SPY. Free data makes backtests optimistic (survivorship and look-ahead bias), so log picks daily and forward-test. Short holds are taxed as short-term gains in a taxable account.

## Decisions

- Users: just me (personal). Login later (Auth.js or Better Auth, single user).
- Universe: US stocks. Start with S&P 500, widen to whole market later (`universe_members` table supports this).
- Data: free sources (SEC EDGAR for fundamentals, a free price source TBD).
- Hosting: local now. AWS later (container on ECS Fargate or App Runner, RDS Postgres, EventBridge for scheduled jobs).
- Fidelity: all accounts, daily sync, data stored in the cloud. No public Fidelity API, so use SnapTrade Personal (free, read-only, OAuth). Never scrape. CSV import as fallback. NOT BUILT YET.

## Stack and environment

Next.js (App Router) + TypeScript, Postgres 17 in Docker, Drizzle ORM, pnpm, Node 24, Vitest, tsx, Zod, Recharts.
Editor: VS Code, working in WSL at `/mnt/e/Git/investment-research`.
Env in `.env.local`: `DATABASE_URL=postgres://app:localdev@localhost:5432/investment`, `SEC_USER_AGENT="Name email"`.
Scripts load env with `tsx --env-file=.env.local`. pnpm passes script args directly: `pnpm run ingest universe` (no `--`).
Reset DB: `docker compose down -v && docker compose up -d && pnpm run db:push`.

## fin-ratios (github.com/piyushgupta344/fin-ratios)

Young library (v1.0.x, few users). Use ONLY for scoring math (Piotroski, Altman Z, Beneish, moat, fair value, reverse DCF, Magic Formula).
Do NOT use its fetchers: the EDGAR fetcher requested the ticker map from the wrong host (404; we patched it), and it mixed quarterly values into annual records (corrupt rows, missing years, unsorted).
Before calling any scorer, check its real input types in `node_modules/fin-ratios` (README and examples have been inconsistent). Validate outputs by hand on a few known companies.

## Code layout (relative imports inside `src/lib`; no `@/` alias, so tsx and Vitest work)

```
data/
  sp500_companies.csv       S&P 500 list (Wikipedia/datahub export)
docs/
  CONTEXT.md                handoff file between chat sessions
  README.md                 points to other documentation
  sp500-data-ingestion.md   setup instructions for loading the S&P 500 universe and SEC facts
patches/
  fin-ratios+1.0.2.patch    patches node_modules/fin-ratios 1.0.2: edgar fetcher (index.js and index.cjs) COMPANY_TICKERS_URL changed from data.sec.gov to www.sec.gov/
                            files/company_tickers.json (fixes the 404); every other hunk is a file-mode change only
scripts/
  asof-smoke.ts             print as-of annual records from sec_facts for chosen tickers and dates; flags look-ahead (LEAK)
  extract-smoke.ts          print annual records for one ticker (checks extractor on live SEC)
  fetch-sp500.ts            scrapes Wikipedia's S&P 500 constituents table with cheerio and writes the CSV (default data/sp500_companies.csv, or argv[2]); no DB access;
                            throws if expected columns are missing or zero rows parse
  ingest.test.ts            Vitest: classify() routing and CSV parsing (parseCsv, parseUniverseCsv); pure functions only, no DB or network
  ingest.ts                 CLI: universe [csv], facts TICKER... | --all [--force] [--max-age-days=N]
  smoke.ts                  probe of fin-ratios' own exports and its EDGAR fetcher on AAPL (prints revenue, net income, gross profit per year); exploratory only, the app
                            uses extract-smoke.ts instead
src/lib/db/
  index.ts                  Shared pg Pool + Drizzle client (exports db, pool, schema); needs DATABASE_URL at import; scripts must call pool.end()
  schema.ts                 Drizzle schema (see below); db/index.ts = pool + client
src/lib/ingest/
  classify.ts               scoring route from GICS sector, else SIC (financial / real_estate / industrial / excluded)
  facts.ts                  fetch + store sec_facts; skip if fetched within max-age
  sp500-csv.ts              parse constituents CSV (needs Symbol column)
  universe.ts               upsert companies + universe_members (re-runnable; marks removed members)
src/lib/sec/
  annual.ts                 isAnnualFact(): 10-K only, 350-380 day durations, instants have no start
  asof.ts                   buildRecords(rows, {asOf, numYears, tagPolicy, adjustShares}): pure as-of records; latestFirstFiled(record, fields)
  asof-db.ts                loadFactRows(companyId), getRecordsAsOf(companyId, options): the only DB reader
  asof.test.ts              Vitest, 14 tests
  client.ts                 SecClient: User-Agent, 150ms throttle, retries; ticker map (www.sec.gov), companyfacts and submissions (data.sec.gov)
  concepts.ts               XBRL tag priority lists per field; debt and cost tags
  extract.test.ts           Vitest, 15 tests on synthetic fixtures: quarterly/10-Q exclusion, tag fall-through, restatement vs firstFiled, derived gross profit, debt
                            combination, null-not-guessed, validation codes (GROSS_PROFIT_EXCEEDS_REVENUE, MISSING_TOTAL_ASSETS, YEAR_GAP, STALE_SERIES), toFinRatiosSeries
  extract.ts                extractAnnualRecords(): clean annual records + validation; toFinRatiosSeries(), validateSeries exported; availableDate deprecated (optional)
  fixtures.ts               synthetic CompanyFacts builders for tests: dur() (duration fact, defaults to 364 days, 10-K), inst() (instant fact), usd(), shares(),
                            makeFacts(), appleLikeFacts() (3 fiscal years, FY18-FY20, with the traps below), plus FY18/FY19/FY20 constants. Numbers are illustrative, not
                            real filings.
  index.ts                  public API barrel: re-exports SecClient, SecHttpError, normalizeTicker, extractAnnualRecords, toFinRatiosSeries, validateRecord,
                            NUMERIC_FIELDS and the types; adds getAnnualRecords(client, ticker, options?) = ticker lookup + companyfacts fetch + extractAnnualRecords
                            (live-SEC path, bypasses the DB); asof-db.ts is deliberately not re-exported, because importing it needs DATABASE_URL
  rows.test.ts              Vitest, 6 tests on appleLikeFacts(): drops quarterly and 10-Q values, keeps every filing's version of a period, instants have null
                            periodStart, shares unit, untracked tags ignored, TRACKED_TAGS includes debt, cost-of-sales and Revenues tags
  rows.ts                   factsToRows(): reduce payload to tracked annual tags, keep EVERY filing's version
  types.ts                  SEC payload shapes (CompanyFacts, SecFact, SecConcept, TickerEntry), NUMERIC_FIELDS, AnnualRecord (with per-field Provenance and Issues),
                            ExtractionResult, ExtractOptions, SubmissionsSummary
```

## Data model (Drizzle, Postgres)

- `companies` (keyed by CIK; ticker, SIC, `scoring_route`), `universe_members` (universe, added/removed dates)
- `sec_facts`: one row per (company, XBRL tag, period end, FILING accession) with filed_date. Versioned so "what was known on date X" = `filed_date <= X`, latest filing per tag and period. Derived fields (gross profit, total debt) are computed at read time, never stored.
- `sec_fetch_state` (last fetch per company), `price_daily` (raw close plus adj_close), `corporate_actions` (splits, dividends), `analysis_snapshots` (dated scores + methodology_version + detail jsonb), `positions` (entry, target, stop, time stop, source manual|snaptrade).

## Design rules learned the hard way

- Never mix quarterly and annual values. Group by period END date, not the `fy` field.
- Latest-filed value reflects restatements; keep `firstFiled` per value to avoid look-ahead.
- Banks, insurers, REITs must not go through industrial models (route via `scoring_route`).
- Use one XBRL tag per company across the whole series where possible (JPM switched cash tags between years). Tags are chosen once per field per window, by period coverage, using only facts filed by asOf.
- Null means unknown, not zero (e.g. no debt tagged).
- Store raw closes; compute split and dividend adjustments from `corporate_actions`.
- Dates are `YYYY-MM-DD` strings. No top-level await in scripts (CJS output).
- tagPolicy is "strict" (default: leave a null and add TAG_GAP) or "fallback" (use the other tag and add TAG_SWITCH).
- Total debt and derived gross profit still fall through per period.

## Minimum Viable Product Status

| Area                               | State                                                                                     |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| Local env, Postgres, schema pushed | Done, verified                                                                            |
| SEC extractor                      | Verified on AAPL (10 clean years) and JPM (banks lack gross profit and debt, as expected) |
| Universe and facts ingestion       | Written; pure parts tested (28 tests). DB paths verified on AAPL, JPM, WMT, COST          |
| As-of extraction from `sec_facts`  | Done. The pure logic is tested (14 tests), and the DB path checked on AAPL, JPM and COST. |
| Price data and splits              | Not started                                                                               |
| Scoring pipeline (fin-ratios)      | Not started                                                                               |
| Screener and company UI            | Not started                                                                               |
| Auth                               | Not started                                                                               |
| Fidelity (SnapTrade) sync          | Not started                                                                               |
| Backtest and forward test          | Not started                                                                               |
| AWS deploy                         | Not started                                                                               |

## Upgrades after Minimum Viable Product

1. Decision Performance Tracking
2. Decision Performance Improvement
3. Multiple Users
4. Optional paid data sources
5. Risk metrics
6. International stocks
7. Personal financial tracking and goals with planning

## Known issues and TODO

1. **Share-split distortion**: older years aren't restated (Apple FY2019 shows 17,773M vs FY2018 4,755M after the 2020 4-for-1 split). SHARES_JUMP warns, and adjustShares in asof.ts is a no-op until corporate_actions exists. Do NOT feed sharesOutstanding to scorers until it is adjusted.
2. `toFinRatiosSeries` still passes flagged shares through; drop them before scoring.
3. Home Depot and small companies not yet tested.
4. Unverified: SEC submissions endpoint returns `sic`/`sicDescription` as assumed.
5. Survivorship bias: the universe is today's S&P 500. Wikipedia's changes table could rebuild history later.
6. Decide the strict versus fallback default from real data.
7. Retire the legacy extractAnnualRecords path, then remove availableDate.

## Suggested sessions (one chat each; attach this file plus only the files named)

1. **DONE**: As-of extractor refactor (reads sec_facts; one-tag-per-series). Split adjustment is only a hook (adjustShares), finished in session 2. Files: src/lib/sec/\*, schema.ts.
   1b. Price-source spike (1-2 hours): pull daily prices and splits for about 10 tickers from the candidate free source, compare against known values, and check terms and reliability. Outcome decides session 2.
2. Price and corporate-action ingestion (free source; verify terms and reliability). Files: `schema.ts`, `src/lib/ingest/facts.ts`, `src/lib/sec/asof.ts`.
3. Scoring pipeline (safety gates, valuation, quality, improvement signals, snapshots). Files: extractor output types, fin-ratios types.
4. Entry-trigger signals (momentum vs SPY, trend, volume, earnings-date flag).
5. UI: ranked candidates table, company detail page, positions.
6. Auth (single user).
7. SnapTrade/Fidelity sync and exit-rule alerts.
8. Forward-test tracking and backtests.
9. AWS deployment (Docker, RDS, scheduled jobs).

## How to collaborate

- Say what was actually run versus only reasoned about. Flag anything untested.
- Check library behaviour against installed code and types before relying on README examples.
- Keep modules independent: extraction, scoring, and UI should only communicate through typed interfaces and the database.
- Ask before changing a decision listed above.
