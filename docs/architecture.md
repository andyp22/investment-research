# Architecture

Code layout, data model and design rules. Most files carry a header comment with usage; this file gives one line per file and the rules that are not obvious from the code. Relative imports inside `src/lib` (no `@/` alias, so tsx and Vitest work).

## Code layout

```
data/
  sp500_companies.csv        S&P 500 list (Wikipedia/datahub export)
  price-spike/               spike snapshots, one CSV per ticker (gitignored)
  asof-report*.json          saved 1c report output
docs/                        this documentation
patches/
  fin-ratios+1.0.2.patch     fixes the edgar fetcher ticker URL (www.sec.gov/files/company_tickers.json); other hunks are file-mode only

scripts/                     (run with: pnpm tsx --env-file=.env.local scripts/NAME.ts)
  fetch-sp500.ts             scrape Wikipedia constituents into the CSV; no DB
  ingest.ts                  CLI: universe [csv] | facts TICKER... | facts --all [--force] [--max-age-days=N]
  ingest.test.ts             Vitest: classify and CSV parsing
  asof-smoke.ts              print as-of records for tickers and dates; flags look-ahead (LEAK)
  asof-universe-report.ts    universe-wide as-of report under both tag policies; --json=path; read-only
  sec-inspect.ts             live SEC companyfacts inspector; default diagnoses 0-row companies; --tags='regex' (quote it) lists candidate tags
  smoke.ts                   probe of fin-ratios exports and its EDGAR fetcher
  score-smoke.ts             eligibility, gates, Altman Z', Piotroski for tickers; cross-checks fin-ratios; LEAK check
  gate-peers.ts              read-only evaluation of gates against sector peers (sections 0 to 5); see docs/investigation/gate-peers.md
  snapshot-fundamentals.ts   preview of the fundamentals ranking; writes analysis_snapshots only with --write
  price-universe.ts          prints which companies get prices under the selection rules; read-only
  price-spike.ts             Tiingo spike runner (13 tickers); saves snapshots, compares reruns
  price-spike-checks.ts      pure spike checks; price-spike-checks.test.ts has 20 tests
  price-sync.ts              Tiingo sync CLI; dry run unless --run; --only=A,B  --max=N  --backfill (needs --only)  --force
  split-smoke.ts             raw vs split-adjusted share counts per ticker; --split=DATE:NUM:DEN overrides the DB
  distribution-check.ts      compares SEC share counts across old share_distribution events (evidence tool)
  shares-audit.ts            share steps before and after adjustment for every company with splits; --threshold=1.4

src/lib/db/
  index.ts                   shared pg Pool + Drizzle client (exports db, pool, schema); needs DATABASE_URL at import; scripts must call pool.end()
  schema.ts                  Drizzle schema (see Data model)

src/lib/ingest/
  classify.ts                scoring route from GICS sector, else SIC
  sp500-csv.ts               parse constituents CSV (header names normalized, so "GICS Sector" and "gics_sector" both match)
  universe.ts                upsert companies and universe_members; re-runnable; marks removed members
  facts.ts                   fetch and store sec_facts; skip if fetched within max-age
  price-universe.ts          selectPriceUniverse(candidates, options): pure; 10 tests in price-universe.test.ts
  split-fraction.ts          toSplitFraction: factor to clean fraction, relative tolerance 1e-4
  corporate-actions.ts       classifyCorporateActions (split | dividend | review), findUnexplainedMoves
  tiingo-csv.ts              parseTiingoDailyCsv: columns by header name; a bad required value throws
  tiingo-client.ts           one request, one ticker; never throws on HTTP errors (status 0 = network failure)
  request-throttle.ts        msUntilNextRequest: rolling hour and day windows over a durable request log
  symbol-budget.ts           classifyFetchOutcome, calendar-month (UTC) symbol budget, canFetchSymbol
  price-sync.ts              planFetchWindow (14-day overlap), planPriceSync (new bars, revisions, actions, unexplained moves)
  price-queue.ts             buildFetchQueue (SPY, empty series, stalest first; flags likely delistings), isCurrent (target-date skip rule, see decisions.md), runStopReason
  price-store.ts             all DB reads and writes for prices (not unit tested)
  price-universe-db.ts       builds selectPriceUniverse candidates from the DB
  price-job.ts               runPriceJob: select, queue, throttle, fetch, plan, save, log
  *.test.ts                  corporate-actions, price-sync, price-queue, throttle-and-budget

src/lib/sec/
  client.ts                  SecClient: User-Agent, 150 ms throttle, retries; ticker map, companyfacts, submissions
  types.ts                   SEC payload shapes, NUMERIC_FIELDS, AnnualRecord (with Provenance and Issues), SubmissionsSummary
  annual.ts                  isAnnualFact(): 10-K only, 350 to 380 day durations, instants have no start
  concepts.ts                XBRL tag priority lists per field; debt and cost tags
  rows.ts                    factsToRows(): keep tracked annual tags, EVERY filing's version
  asof.ts                    buildRecords(rows, {asOf, numYears, tagPolicy, adjustShares}); latestFirstFiled(); the `adjustShares` hook gets (periodEnd, value, asOf, filedDate, firstReported)
  asof-db.ts                 loadFactRows, getRecordsAsOf, loadSplits, getRecordsAsOfSplitAdjusted (opt-in; scoring does not use it yet): the only DB reader of sec_facts
  validate.ts                validateRecord (single record) and validateSeries (gaps, jumps, stale)
  scorability.ts             assessScorability(records): ok | no_records | newest_unusable | stale_data
  finratios.ts               toFinRatiosSeries(records)
  fixtures.ts                synthetic CompanyFacts builders (dur, inst, usd, shares, makeFacts, appleLikeFacts)
  index.ts                   barrel; asof-db.ts is deliberately NOT re-exported (importing it needs DATABASE_URL)
  *.test.ts                  asof, rows, scorability, validate
  share-adjust.ts            buildShareAdjuster(splits): restatement-aware adjustShares hook; share-adjust.test.ts

src/lib/scoring/             unit tests and tsc clean (owner-reported 2026-11-28)
  types.ts                   ScoreSignal (name, status pass|fail|not_computable, value, rule, reason, fieldsUsed, caveats)
  eligibility.ts             checkEligibility(route, records): industrial route only; delegates record rules to assessScorability
  safety-gates.ts            five gates (see below); currentRatioOf, interestCoverageOf exported
  altman.ts                  Altman Z' (book-equity variant); informational only
  piotroski.ts               evaluatePiotroski, scorePiotroski
  improvement.ts             3-year trends: revenue_growth, operating_margin_trend, roa_trend, leverage_trend
  peers.ts, peers-db.ts      sector benchmarks (GICS sector, 5+ computable peers) and the first DB pass
  trend-percentiles.ts       sector percentiles of the trend values
  fundamentals.ts            computeFundamentals(route, records, options): one JSON-friendly result; facts only, no rank
  ranking.ts                 methodology version, RankingParameters, scoreFundamentals, rankCandidates, compareForDisplay
  snapshot.ts                buildSnapshotRow (pure)
  snapshot-db.ts             buildFundamentalsSnapshots (two passes over the universe), saveSnapshots (upsert; overwrites same-day rows)
  test-records.ts            makeRecord for tests
  *.test.ts                  altman, piotroski, safety-gates (also covers eligibility)
```

## Scoring rules at a glance

Reasons and evidence are in `decisions.md` and `docs/investigation/gate-peers.md`.

- **Eligibility:** industrial route only; zero records, an unusable newest record, or STALE_SERIES means not scored (reasons NOT_INDUSTRIAL, NO_RECORDS, NEWEST_RECORD_UNUSABLE, STALE_DATA).
- **Five safety gates:** `positive_equity_or_profitable`; `interest_coverage` (pass at 3 or above; below 3 fails only if also below 0.5 x sector median; not_computable without a benchmark); `debt_to_assets` (at most 0.6; bounded by total liabilities / total assets when debt is untagged, never fails on the bound); `current_ratio_vs_peers` (at least 0.5 x sector median); `operating_cash_flow_positive`.
- **Informational:** Altman Z' (published coefficients 0.717, 0.847, 3.107, 0.420, 0.998; distress below 1.23, safe above 2.9). Never counted in `failedGates` or `uncheckedGates`.
- **Piotroski:** own implementation. ROA uses same-year assets; leverage uses total debt / assets (strictly lower passes); `no_dilution` stays not_computable until the conditions in known issue 33 are met; year-over-year tests need a prior record 330 to 400 days earlier.
- **Peer groups:** GICS sector, current classification (not point-in-time); each metric needs 5+ computable companies in the sector, else the benchmark is null.
- **Candidate:** scored, no failed gate, at most 2 unchecked gates, a leverage gate checked, both ranking components computable.
- **Ranking:** quality = share of computable Piotroski tests passed x 100 (binary); improvement = mean sector percentile of the computable 3-year trend values (leverage inverted). Ties share a rank; `compareForDisplay` orders ties for display only.

## Data model (Drizzle, Postgres)

- `companies`: keyed by CIK; ticker, SIC, `scoring_route`, `gics_sector`, `gics_sub_industry`. `universe_members`: universe, added and removed dates.
- `sec_facts`: one row per (company, XBRL tag, period end, FILING accession) with `filed_date`. Versioned so "what was known on date X" is `filed_date <= X`, latest filing per tag and period. Derived fields (gross profit, total debt, total liabilities) are computed at read time, never stored.
- `sec_fetch_state`: last fetch per company.
- `price_daily`: raw close and adjClose as given by Tiingo. SPY is stored as a company with route `excluded`, outside `universe_members`.
- `corporate_actions`: kind is `split` (vendor splits with a clean fraction), `dividend`, or `review`. A `review` row carries its number in `amount` and its reason in `note`.
  - `UNRECOGNISED_SPLIT_FACTOR`: amount is the vendor factor, a price factor (mostly spin-offs). Share counts do not change.
  - `LARGE_DIVIDEND`: amount is cash per share. A special dividend or a spin-off booked as cash.
- `price_fetch_state`: one row per symbol per UTC month. `counts_toward_cap` turns true once and stays true.
- `price_request_log`: every request that reached Tiingo. The throttle reads it.
- `price_bar_first_seen`: when each bar first appeared. A backfill does not fill it.
- `price_revisions`: a stored raw close that a later pull changed.
- `analysis_snapshots`: dated scores, `methodology_version`, `detail` jsonb with the full inputs and outputs for audit.
- `positions`: entry, target, stop, time stop, source manual or snaptrade.

## Design rules learned the hard way

- Never mix quarterly and annual values. Group by period END date, not the `fy` field.
- The latest-filed value reflects restatements; keep `firstFiled` per value to avoid look-ahead.
- Banks, insurers and REITs must not go through industrial models (route via `scoring_route`).
- Use one XBRL tag per field across the whole window (JPM switched cash tags between years). Tags are chosen once per field per window by period coverage, using only facts filed by asOf.
- `sec_facts` stores only tags listed in `concepts.ts`. Adding a tag needs a refetch for companies that use it (`pnpm run ingest facts TICKER --force`); tags already stored never need a re-download.
- Related fields can come from different filings (latest filing wins per tag independently), so a record can mix restatement vintages (issue 10).
- Total debt, derived gross profit and derived total liabilities fall through per period.
- Dates are `YYYY-MM-DD` strings. No top-level await in scripts (CJS output).
- Scorers must tolerate null revenue (margins, asset turnover, Piotroski turnover test).
- Until issue 17 is handled, scorers should not trust a record whose income-statement and balance-sheet fields have very different scales.
- Do not feed `sharesOutstanding` to scorers until the conditions in issue 33 are met (issue 1).
- Stored `adj_close` goes stale on old rows after a later split or dividend. Compute adjustments from the raw close and `corporate_actions`.
- Never apply `review` rows to share counts.
- A filing date does not tell you whether a share count was restated. HWM repeated old counts in later filings after a reverse split. Compare the latest value with the first reported value.
- Raw closes drop at spin-offs and large dividends. Momentum and returns need the `review` amounts.
- The first bar of an incremental price window has no prior bar. Drop its actions. They are already stored.
- A reverse split can fall on the same day as a spin-off or merger. Keep the vendor ratio for share counts. The raw price ratio will differ.

## fin-ratios (github.com/piyushgupta344/fin-ratios)

Young library (v1.0.x, few users). Use ONLY for scoring math. Before calling any scorer, check its real input types in `node_modules/fin-ratios` (README and examples have been inconsistent) and validate outputs by hand on a few known companies.

Input types read from the installed 1.0.2 declarations on 2026-11-26 (types live in hashed chunks under `dist`; the hashes change between versions):

- `piotroskiFScore({current, prior})`: every field is a required `number`, including `sharesOutstanding`; uses `longTermDebt`, which we do not store. Returns `{score, signals, interpretation}`.
- `altmanZScore` requires `marketCap` (no book-equity option); returns `AltmanResult | null`.
- `beneishMScore` requires `ppGross` and `sgaExpense`.
- `AnnualFinancialData` and `AnnualQualityData` (used by `moatScore`, `qualityScore`, `earningsQualityScore`): all fields optional, named like our `NUMERIC_FIELDS`; oldest first, minimum 2 years, so `toFinRatiosSeries` output fits. `[unchecked]` how they handle gaps or estimate WACC.
