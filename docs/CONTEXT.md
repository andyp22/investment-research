# Investment Research App: Project Context

Last updated: 2026-11-25. Keep this file current; it is the handoff between chat sessions.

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
- Data: free sources. SEC EDGAR for fundamentals. Price source: **Tiingo's free tier (chosen 2026-11-25, subject to the monitoring listed under session 2)**; see "Price-source spike" below.
- Paid price plan (Tiingo Power): not an option for now (owner's decision, 2026-11-24).
- Automation first: prefer rules computed from data (for example which companies get prices) over manual lists or hand edits (owner's preference, 2026-11-24).
- Hosting: local now. AWS later (container on ECS Fargate or App Runner, RDS Postgres, EventBridge for scheduled jobs).
- Fidelity: all accounts, daily sync, data stored in the cloud. No public Fidelity API, so use SnapTrade Personal (free, read-only, OAuth). Never scrape. CSV import as fallback. NOT BUILT YET.
- Scorers skip any company whose newest annual record is unusable, missing, or has STALE_SERIES (decided 2026-11-25). The UI shows the reason ("stale data") instead of ranking on old numbers. Prices are still fetched for such companies. Implemented as `assessScorability()` in `src/lib/sec/scorability.ts`.

## Stack and environment

Next.js (App Router) + TypeScript, Postgres 17 in Docker, Drizzle ORM, pnpm, Node 24, Vitest, tsx, Zod, Recharts.
Editor: VS Code, working in WSL at `/mnt/e/Git/investment-research`.
Env in `.env.local`: `DATABASE_URL=postgres://app:localdev@localhost:5432/investment`, `SEC_USER_AGENT="Name email"`, `TIINGO_API_KEY` (spike only, for now).
Scripts load env with `tsx --env-file=.env.local`. pnpm passes script args directly: `pnpm run ingest universe` (no `--`).
Reset DB: `docker compose down -v && docker compose up -d && pnpm run db:push`.
`.gitignore` should include `data/price-spike/` (spike snapshots).

## fin-ratios (github.com/piyushgupta344/fin-ratios)

Young library (v1.0.x, few users). Use ONLY for scoring math (Piotroski, Altman Z, Beneish, moat, fair value, reverse DCF, Magic Formula).
Do NOT use its fetchers: the EDGAR fetcher requested the ticker map from the wrong host (404; we patched it), and it mixed quarterly values into annual records (corrupt rows, missing years, unsorted).
Before calling any scorer, check its real input types in `node_modules/fin-ratios` (README and examples have been inconsistent). Validate outputs by hand on a few known companies.

## Code layout (relative imports inside `src/lib`; no `@/` alias, so tsx and Vitest work)

```
data/
  sp500_companies.csv       S&P 500 list (Wikipedia/datahub export)
  price-spike/              spike snapshots, one CSV per ticker (gitignored)
docs/
  CONTEXT.md                handoff file between chat sessions
  README.md                 points to other documentation
  sp500-data-ingestion.md   setup instructions for loading the S&P 500 universe and SEC facts
patches/
  fin-ratios+1.0.2.patch    patches node_modules/fin-ratios 1.0.2: edgar fetcher (index.js and index.cjs) COMPANY_TICKERS_URL changed from data.sec.gov to www.sec.gov/files/company_tickers.json (fixes the 404); every other hunk is a file-mode change only
scripts/
  asof-smoke.ts             print as-of annual records from sec_facts for chosen tickers and dates; flags look-ahead (LEAK)
  fetch-sp500.ts            scrapes Wikipedia's S&P 500 constituents table with cheerio and writes the CSV (default data/sp500_companies.csv, or argv[2]); no DB access; throws if expected columns are missing or zero rows parse
  ingest.test.ts            Vitest: classify() routing and CSV parsing (parseCsv, parseUniverseCsv); pure functions only, no DB or network
  ingest.ts                 CLI: universe [csv], facts TICKER... | --all [--force] [--max-age-days=N]
  price-spike.ts            spike runner: downloads Tiingo EOD history (CSV) for 13 tickers, runs the checks, saves snapshots to data/price-spike/, compares with the previous run, projects bandwidth; no DB access; needs TIINGO_API_KEY
  price-spike-checks.ts     pure spike checks: parseTiingoCsv, checkSplits, checkRawVsAdjusted, checkMissedSplits, checkLargeDividends, checkCalendarGaps, checkFreshness, checkDividends, checkKnownCloses, compareSnapshots, projectBandwidth
  price-spike-checks.test.ts  Vitest, 20 tests on synthetic rows
  price-universe.ts         prints which companies would get prices under the automated selection rules (src/lib/ingest/price-universe.ts); read-only; there is no price_fetch_state table yet, so nothing counts as fetched this month
  asof-universe-report.ts   session 1c: runs the as-of extractor over every current universe member under BOTH tag policies and prints issue-code counts, field coverage, cells fallback fills, revenue tag used per record, revenue/gross-profit filing mismatches; optional --json=path. Usage: `pnpm tsx --env-file=.env.local scripts/asof-universe-report.ts [YYYY-MM-DD] [--universe=sp500] [--years=10] [--json=path]`. Read-only.
  sec-inspect.ts            live SEC companyfacts inspector. Default mode diagnoses why a company has 0 stored rows (taxonomies, forms, rows factsToRows keeps). `--tags='Revenue|Sales'` lists us-gaap tags with annual 10-K values (QUOTE the regex: an unquoted | is a shell pipe). Needed because sec_facts stores only tracked tags. Read-only.
  smoke.ts                  probe of fin-ratios' own exports and its EDGAR fetcher on AAPL (prints revenue, net income, gross profit per year)
src/lib/db/
  index.ts                  Shared pg Pool + Drizzle client (exports db, pool, schema); needs DATABASE_URL at import; scripts must call pool.end()
  schema.ts                 Drizzle schema (see below); db/index.ts = pool + client
src/lib/ingest/
  classify.ts               scoring route from GICS sector, else SIC (financial / real_estate / industrial / excluded)
  facts.ts                  fetch + store sec_facts; skip if fetched within max-age
  price-universe.ts         selectPriceUniverse(candidates, options): pure; which companies get prices under the 500-symbol monthly cap (route not excluded, newest record usable, at least 3 usable records, reserve of 5, SPY and open positions always kept, STALE_SERIES is an alert only)
  price-universe.test.ts    Vitest, 10 tests
  sp500-csv.ts              parse constituents CSV (needs Symbol column)
  universe.ts               upsert companies + universe_members (re-runnable; marks removed members)
src/lib/sec/
  annual.ts                 isAnnualFact(): 10-K only, 350-380 day durations, instants have no start
  asof.ts                   buildRecords(rows, {asOf, numYears, tagPolicy, adjustShares}): pure as-of records; latestFirstFiled(record, fields)
  asof-db.ts                loadFactRows(companyId), getRecordsAsOf(companyId, options): the only DB reader
  asof.test.ts              Vitest, 16 tests (includes the ETN zero-revenue case)
  client.ts                 SecClient: User-Agent, 150ms throttle, retries; ticker map (www.sec.gov), companyfacts and submissions (data.sec.gov)
  concepts.ts               XBRL tag priority lists per field; debt and cost tags. revenue ends with RegulatedAndUnregulatedOperatingRevenue (added 2026-11-23 for DTE and XEL; used for 49 industrial records today); totalLiabilities (Liabilities) and retainedEarnings (RetainedEarningsAccumulatedDeficit) added 2026-11-24 for Altman Z; requires ingest facts --all --force
  finratios.ts              toFinRatiosSeries(records) and FinRatiosAnnual: usable records, oldest first, string years, missing values omitted; drops sharesOutstanding from every record when any record has SHARES_JUMP
  fixtures.ts               synthetic CompanyFacts builders for tests: dur() (duration fact, defaults to 364 days, 10-K), inst() (instant fact), usd(), shares(), makeFacts(), appleLikeFacts() (3 fiscal years, FY18-FY20, with the traps below), plus FY18/FY19/FY20 constants. Numbers are illustrative, not real filings.
  index.ts                  public API barrel: re-exports SecClient, SecHttpError, normalizeTicker, toFinRatiosSeries and FinRatiosAnnual, validateRecord, NUMERIC_FIELDS and the types; asof-db.ts is deliberately not re-exported, because importing it needs DATABASE_URL
  rows.test.ts              Vitest, 6 tests on appleLikeFacts(): drops quarterly and 10-Q values, keeps every filing's version of a period, instants have null periodStart, shares unit, untracked tags ignored, TRACKED_TAGS includes debt, cost-of-sales and Revenues tags
  rows.ts                   factsToRows(): reduce payload to tracked annual tags, keep EVERY filing's version
  scorability.ts            assessScorability(records): scorable / no_records / newest_unusable / stale_data, with a UI reason; only the newest record decides
  scorability.test.ts       Vitest, 7 tests (includes real as-of records on the Apple fixture)
  validate.test.ts          Vitest, 6 tests: record validation codes (gross profit above revenue, missing assets, YEAR_GAP, STALE_SERIES) and toFinRatiosSeries (ordering, no null fields, shares dropped for the whole series on SHARES_JUMP)
  validate.ts               validateRecord() (single-record sanity checks) and validateSeries() (year gaps, revenue jumps, stale series); used by asof.ts
  types.ts                  SEC payload shapes (CompanyFacts, SecFact, SecConcept, TickerEntry), NUMERIC_FIELDS, AnnualRecord (with per-field Provenance and Issues), SubmissionsSummary
```

## Data model (Drizzle, Postgres)

- `companies` (keyed by CIK; ticker, SIC, `scoring_route`), `universe_members` (universe, added/removed dates)
- `sec_facts`: one row per (company, XBRL tag, period end, FILING accession) with filed_date. Versioned so "what was known on date X" = `filed_date <= X`, latest filing per tag and period. Derived fields (gross profit, total debt) are computed at read time, never stored.
- `sec_fetch_state` (last fetch per company), `price_daily` (raw close plus adj_close), `corporate_actions` (splits, dividends), `analysis_snapshots` (dated scores + methodology_version + detail jsonb), `positions` (entry, target, stop, time stop, source manual|snaptrade).
- `price_daily` and `corporate_actions` are defined but unused. The price-source spike is done (Tiingo free tier); schema changes, including a price_fetch_state table that counts every symbol fetched in the calendar month, belong to session 2.

## Design rules learned the hard way

- Never mix quarterly and annual values. Group by period END date, not the `fy` field.
- Latest-filed value reflects restatements; keep `firstFiled` per value to avoid look-ahead.
- Banks, insurers, REITs must not go through industrial models (route via `scoring_route`).
- Use one XBRL tag per company across the whole series where possible (JPM switched cash tags between years). Tags are chosen once per field per window, by period coverage, using only facts filed by asOf.
- tagPolicy is "fallback" (DEFAULT since 2026-11-23: use the other tag and add TAG_SWITCH) or "strict" (opt in: leave a null and add TAG_GAP). Chosen from the 1c report (see "As-of universe report"). Scorers must keep TAG_SWITCH warnings visible.
- sec_facts stores only tags listed in concepts.ts. Adding a tag needs a refetch for the companies that use it (`pnpm run ingest facts TICKER --force`); tags already stored never need a re-download.
- totalLiabilities (Liabilities) and retainedEarnings (RetainedEarningsAccumulatedDeficit) added 2026-11-24 for Altman Z; requires ingest facts --all --force.
- Related fields can come from different filings (the latest filing wins per tag independently), so a record can mix restatement vintages. See known issue 10.
- Total debt and derived gross profit still fall through per period.
- Null means unknown, not zero (e.g. no debt tagged).
- Store raw closes; compute split and dividend adjustments from `corporate_actions`.
- Dates are `YYYY-MM-DD` strings. No top-level await in scripts (CJS output).
- Label every external fact as vendor-sourced or third-party, and as checked or unchecked.

## Minimum Viable Product Status

| Area                               | State                                                                                                                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local env, Postgres, schema pushed | Done, verified                                                                                                                                                                    |
| SEC extractor                      | Verified with `asof-smoke.ts`                                                                                                                                                     |
| Universe and facts ingestion       | Written; pure parts tested (28 tests). DB paths verified on AAPL, JPM, WMT, COST. Full S&P 500 run done 2026-11-23 (3 companies have no 10-K facts, see report section)           |
| As-of extraction from `sec_facts`  | Done. The pure logic is tested (16 tests), and the DB path checked on AAPL, JPM and COST                                                                                          |
| As-of universe report (1c)         | Done 2026-11-23 (as-of 2026-11-23 and 2022-12-31). Results and open items below                                                                                                   |
| Price-source spike (1b)            | Done 2026-11-25: Tiingo free tier chosen. Reruns pass (PASS 91, WARN 1 (GOOGL large dividend), FAIL 0). Revisions checked over about 2 days only; monitoring moves into session 2 |
| Price universe selection           | Built: pure function (10 tests) and read-only script. First real run: 495 symbols selected, 6 dropped. Not yet wired to a fetch job                                               |
| Scorability gate                   | Built: assessScorability (7 tests). Not yet used by a scorer                                                                                                                      |
| Price data and splits              | Not started (spike done; plan around the 500-symbol cap and 50 requests/hour)                                                                                                     |
| Scoring pipeline (fin-ratios)      | Not started. Fundamentals-only part (3a) can start now; valuation part (3b) is blocked on prices                                                                                  |
| Screener and company UI            | Not started                                                                                                                                                                       |
| Auth                               | Not started                                                                                                                                                                       |
| Fidelity (SnapTrade) sync          | Not started                                                                                                                                                                       |
| Backtest and forward test          | Not started                                                                                                                                                                       |
| AWS deploy                         | Not started                                                                                                                                                                       |

## Price-source spike (session 1b)

Candidate: **Tiingo free tier**. Chosen because its daily endpoint returns raw close, adjusted close, `divCash` (non-zero on the ex-date) and `splitFactor` (not 1 on the ex-date) in one call, with long history.

Limits and terms (checked on 2026-11-22 from web pages; live results are below):

- Free plan: 50 requests/hour, 1,000/day, 1 GB bandwidth/month, internal use only (Tiingo's own product pages).
- 500 unique symbols/month: confirmed on Tiingo's pricing page by the project owner (2026-11-24). Unknown: whether the month is calendar or rolling, and whether failed lookups count.
- Paid Power plan: $30/month on Tiingo's product pages (an older review said $10).
- Not read: Tiingo's full terms of service.
- Rejected on stated limits: Massive/Polygon free (2 years of history, per its own page), Marketstack free (100 requests/month and 12 months, per its own page).
- Not checked at the vendor: Twelve Data (third-party list says 800/day, 8/min; backup candidate), Alpha Vantage (25/day), yfinance (unofficial, ban risk, terms unread, conflicts with the "never scrape" rule).

Design constraints this already implies for session 2:

1. The universe is 500 current S&P 500 companies (by CIK, from `universe_members`) plus SPY = 501, one over the 500-symbol cap. Handled by the automated price-universe rule below.
2. 50 requests/hour means about 10 hours for one pass over 503 tickers, for the backfill and for each daily refresh. The client must be throttled and resumable; run the daily job overnight.
3. No all-tickers latest-EOD endpoint found (third-party client docs and tutorials all make one request per ticker; Tiingo's own documentation was not read). Plan on one request per ticker.
4. Ticker format: Tiingo uses `BRK-B` (verified in the spike). `companies.ticker` already stores the dash form (`normalizeTicker`).
5. Full-backfill bandwidth measured: 126 bytes/row, about 269 MB for 503 symbols (decoded CSV; how Tiingo counts compressed transfers is unknown).
6. Internal-use-only: fine for a personal app; the "multiple users" upgrade may need a redistribution license.

Run: `pnpm tsx --env-file=.env.local scripts/price-spike.ts` (13 requests per run). Run again a few days later to test for revised raw closes, and at different times of day to learn when the day's bar appears.

Pass criteria for going with Tiingo:

- Every expected split passes (date and factor).
- Raw close jumps at each split and adjClose is smooth.
- At most 3 missing trading days per ticker versus SPY.
- The two AAPL known closes match (they are from memory; confirm any WARN against a second source first).
- `BRK-B` resolves.
- A rerun a few days later shows zero revised raw closes.

If it passes: session 2 plans around the symbol cap and pacing, and we decide free versus the $30 plan. If it fails: check Twelve Data first.

Results, run 1 (2026-11-23; 13 tickers, vendor data, spot-checked only against my own memory and a few known corporate actions):

- All 11 expected splits present with the right date and factor. Tiingo's factors are rounded (AAPL 2014 returned 7.000007), so compare with a tolerance and store a clean numerator/denominator.
- Raw close jumps at every split and adjClose is smooth. No missing trading days versus SPY. BRK-B resolves. Newest bar was the prior trading day.
- Real splits not on my list also appeared: KO 2012-08-13 (2:1) and BRK-B 2010-01-21 (50:1).
- GOOGL 2014-04-03 (class C share distribution): Tiingo books it as a $567.97 cash dividend with splitFactor 1. adjClose is smooth and gives the right total return (+0.39% that day), but raw divCash would show a ~50% dividend and the share-count doubling is not recorded as a split. The ingest must treat any dividend of 20% or more of the prior raw close as a split-like event (ratio from the price change, rounded to a simple fraction) and keep it out of dividend features.
- Bandwidth: 126 bytes/row, about 269 MB for a full 503-symbol backfill. Pacing: about 10.1 hours per full pass at 50 requests/hour.
- Run 1 reported one FAIL (AAPL 2014: factor 7.000007 vs 7). That was a too-tight tolerance in my check, fixed (relative 1e-4). The two unlisted splits (KO, BRK-B) are now on the expected list (13 expected splits).
- Reruns after the fix and after adding the large-dividends check: TOTAL PASS 91, WARN 1, FAIL 0, INFO 26. This matches the hand count, which assumes every ticker's revision check passed (no revised raw closes, no vanished dates). Interval since run 1: 2 days. The only WARN is GOOGL 2014-04-03 (large-dividends).
- NOT YET TESTED: when the day's bar appears, revisions over a longer interval, whether an all-tickers EOD endpoint exists, Power plan limits (not an option now).

### 1b outcome (2026-11-25)

Decision: go with Tiingo's free tier. Passed: 13 expected splits, raw close jumps with smooth adjClose, no missing trading days versus SPY, known closes, BRK-B resolves, bandwidth and pacing measured, symbol cap confirmed. Understood: the GOOGL 2014 share distribution booked as cash (see the ingest rules below).

Left for session 2, as built-in monitoring rather than another spike:

1. Revisions: each refresh re-pulls the last 5 trading days and compares them with the stored raw closes; log counts and dates. Revisions on dates older than a few days reopen this decision (versioned price history, or Twelve Data as the first fallback to check).
2. Bar timing: record when each day's bar first appears. Until it is known, start the nightly job late in the evening Eastern.
3. Terms: read Tiingo's full terms before the "multiple users" upgrade or any display of data to others.

Unknown: whether the 500-symbol month is calendar or rolling, and whether failed lookups count. The reserve of 5 symbols and the "already fetched this month stays in" rule are the protection; watch the first full backfill.

### Price universe selection (automated; built, not yet wired to a fetch job)

Goal: stay under 500 unique symbols/month with no manual lists. Computed from the same as-of records on every refresh:

1. Active universe member (`removed_on` is null) and `scoring_route` is not `excluded` (no company is `excluded` today).
2. Newest as-of record is usable under the fallback policy (the default). From `data/asof-report.json` (as-of 2026-11-23): 500 members, 3 with no records (XOM, HONA, VYLR), 0 unusable under fallback (EW, FTV, TMO, KEYS are unusable under strict only). That gives 497 eligible, 498 with SPY.
3. At least 3 usable records (threshold confirmed by the owner, 2026-11-25). It drops SKYD (2 records): 496 eligible, 497 with SPY.
4. Budget guard: keep a reserve of 5 symbols under 500 (default, configurable). Always keep SPY and companies with open positions; drop the shortest histories first. Symbols already fetched this month stay in the set (assumption: they count once per month).
5. STALE_SERIES (CLX, SKYD, FERG) is an alert, not an exclusion rule.
6. A company that becomes eligible later (new 10-K) is backfilled automatically.

Result, first run on real data (2026-11-25, script `scripts/price-universe.ts`): 500 members, 495 symbols selected including SPY (capacity 495). Dropped 6: NO_RECORDS HONA, VYLR, XOM; TOO_FEW_USABLE FDXF (2), Q (2), SKYD (1). No OVER_BUDGET drops: the budget guard was idle. Alerts (kept): CLX, FERG (STALE_SERIES), not yet examined.
Session 2 requirement: the symbol budget must count every symbol fetched this calendar month, including removed members; the script cannot see them (no price_fetch_state table yet).

### Ingest rules for session 2 (from the spike results)

- Compare split factors with a relative tolerance and store a clean numerator/denominator (Tiingo returns rounded factors, for example 7.000007).
- A dividend of 20% or more of the prior raw close is a share distribution booked as cash (GOOGL 2014-04-03). Record it as a split-like event with ratio = prior close / new close, rounded to a simple fraction if within about 5%; otherwise quarantine it for review. Keep these out of dividend features and log every event. The 20% and 5% thresholds are my choices, tested only on this one event.
- Keep the missed-split scan: any one-day raw move of -45% or +80% with no recorded split is listed for review.
- Store raw close and adjClose as given; compute share and dividend adjustments from `corporate_actions`.
- If later reruns show revised raw closes (none seen so far), re-pull the last few trading days on each run.

## As-of universe report (session 1c)

Run on 2026-11-23 after `pnpm run ingest facts --all`, for as-of 2026-11-23 and 2022-12-31. Universe: 500 current S&P 500 members (402 industrial, 69 financial, 29 real_estate). Saved JSON: `data/asof-report.json` (today) and `data/asof-report-2022-12-31.json`. Numbers below are from the script output; explanations marked "inferred" were NOT verified.

**Strict vs fallback (industrial records):**

| Measure                            | Strict | Fallback |
| ---------------------------------- | ------ | -------- |
| Revenue coverage, as-of today      | 97.5%  | 99.8%    |
| Revenue coverage, as-of 2022-12-31 | 72.3%  | 99.1%    |
| Newest record unusable, today      | 4      | 0        |
| Newest record unusable, 2022-12-31 | 6      | 0        |

- Newest unusable under strict today: EW, FTV, TMO, KEYS (all MISSING_NET_INCOME). At 2022-12-31 (all routes): A, AVY, BR, IFF, KKR, SYY, WST; one non-industrial company is still unusable under fallback and was not identified.
- Today fallback fills mostly interestExpense (346 cells) and ebt (317). Inferred cause: tags are chosen by coverage over the window, so a company that moved to a newer tag loses the years on the other side (the ASC 606 switch around 2018 looks like the main case).
- Cost of fallback: a few extra warnings. Today: GROSS_PROFIT_EXCEEDS_REVENUE 4 to 5 records, REVENUE_JUMP 17 to 18. At 2022-12-31: REVENUE_JUMP 9 to 17, EBIT_EXCEEDS_REVENUE 1 to 5, NONPOSITIVE_REVENUE 0 to 5, GROSS_PROFIT_EXCEEDS_REVENUE 1 to 3. Most flagged REVENUE_JUMPs are cruise lines, casinos, LYV, MRNA, DASH and TSLA (plausible real swings; checked only against general knowledge, not filings).
- Partial revenue tags (SalesRevenueGoodsNet, SalesRevenueServicesNet) supply 143 industrial records at 2022-12-31 and 3 today. None of the flagged records used them. Not verified whether those values are right.
- **Decision: fallback is now the default** (applied 2026-11-23): `asof.ts` default and AsOfOptions comment changed, `asof-smoke.ts` now takes `--strict` to opt out. The strict and fallback tests in `asof.test.ts` pass the policy explicitly. The full test run after this change was not seen by the assistant; confirmed passing after the issue 7 cleanup (2026-11-23).
- All 44 unusable industrial records today are explained: 38 MISSING_TOTAL_ASSETS (one per company), 5 GROSS_PROFIT_EXCEEDS_REVENUE (DD 1, NI 4), 1 CASH_EXCEEDS_ASSETS.

**Companies with no records (decision: leave them unscorable, option 1).** Today XOM, HONA, VYLR have companyfacts HTTP 200 but only 10-Q facts and no 10-K, so factsToRows keeps 0 rows. The stored CIKs are 2115436 (ExxonMobil Holdings Corporation), 2089271 (Honeywell Aerospace Inc.) and 2128626 (Vylor Inc.). Inferred, not checked on EDGAR: new registrants or successor CIKs with no annual report yet. Scorers must treat zero records as "unscorable", not as an error. Follow-up if XOM is wanted in the screen: an alias-CIK table so a predecessor CIK's facts are stored under the same company_id (the sec_facts unique index includes accn, so no collision); the predecessor CIK must be checked on EDGAR first. Not appropriate for a spin-off like HONA. At 2022-12-31, 20 companies have no records: APO, BLK, BG, CEG, CRH, XOM, FDXF, GEHC, GEV, HONA, Q, RDDT, SNDK, SKYD, SW, SOLV, TKO, VLTO, VYLR, FERG. Consistent with spin-offs, IPOs and new CIKs; individually unverified. A backtest cannot score them at that date.

## Now: what can be worked on while price ingestion (session 2) is built

Safe to work on:

1. **DONE (2026-11-23): full S&P 500 fundamentals run plus the as-of universe report.** See "As-of universe report (session 1c)". Remaining: the open items in Known issues 9 to 16.
2. **Session 3a: fundamentals-only scoring** (safety gates, quality, improving-fundamentals signals). Cautions, from the standard formulas and NOT yet checked against the installed library:
   - Skip any Piotroski test that uses share counts until shares are adjusted.
   - Beneish probably needs fields not in `NUMERIC_FIELDS` (for example SG&A and PP&E), so `concepts.ts` may need new fields first.
   - The original Altman Z uses market value of equity, which needs a price; a book-equity variant does not.
3. **Session 6: Auth (single user).** Independent of everything else.
4. **DONE (2026-11-25): pure price-universe selection function** (`src/lib/ingest/price-universe.ts`, 10 tests, plus read-only `scripts/price-universe.ts`). First real run: 495 symbols selected, 6 dropped.

Wait for session 2 (price data):

- Valuation scoring, entry signals, split adjustment, backtests.
- Schema changes to `price_daily` and `corporate_actions` (and any price_fetch_state or symbol-budget table).
- A full UI (if you build one early, define the typed interface first and use fixtures).
- SnapTrade and AWS are not blocked, but have little payoff before scoring works.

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
2. **DONE (2026-11-23)**: `toFinRatiosSeries` drops `sharesOutstanding` from every record when any record has SHARES_JUMP (a split distorts both sides of it). Tested in `validate.test.ts`.
3. Home Depot: tested in the 1c report; its newest record has only a TAG_GAP under strict (fallback fills it). Small companies not tested (the universe is the S&P 500 only).
4. Unverified: SEC submissions endpoint returns `sic`/`sicDescription` as assumed.
5. Survivorship bias: the universe is today's S&P 500. Wikipedia's changes table could rebuild history later.
6. **DONE (2026-11-23)**: fallback is the default (see the 1c section).
7. **DONE (2026-11-23)**: legacy `extract.ts` path retired. Validators moved to `validate.ts`, `toFinRatiosSeries` to `finratios.ts`, `availableDate`, `ExtractOptions`, `ExtractionResult` and `extract-smoke.ts` removed; `extract.test.ts` replaced by `validate.test.ts`. `asof.ts` is the only extraction path. The live no-DB check against SEC is gone; `sec-inspect.ts` covers raw SEC payloads, `asof-smoke.ts` the DB path.
8. Price source: Tiingo free tier chosen (2026-11-25); see "Price-source spike" and "Price universe selection". Open, moved to session 2: revision monitoring, bar timing, terms, how the monthly symbol cap is counted.
9. **No-10-K companies**: XOM, HONA, VYLR have 0 rows (see 1c section). Left unscorable by decision. Option 2 (alias CIK) deferred.
10. **Mixed filing vintages**: revenue and tagged GrossProfit come from different filings in 107 of 1,822 industrial records with both fields (today). Implied margin above 90% or below 0 in 4: DD 2017 and 2018, NI 2018 and 2019. DD FY2018 (margin 0.91) is flagged by no check. Verified in sec_facts for DD: revenue was restated twice (FY2018: 85,977M in the 2019 filing, 22,594M in the 2020 filing) while GrossProfit exists only in the 2019 filing. Impact looks small; not fixed. At as-of 2022-12-31 NI also has margin 1.00 in 2016 and 2017, so NI's tagged GrossProfit equals revenue in every year (see issue 11), and the mismatch count there is 231 of 1,803 records. The report does not measure distortion in the other ~103 mismatched records. If it needs fixing: derive gross profit from revenue and cost taken from the same filing as the revenue.
11. **NI (NiSource) scope mismatch**: GrossProfit equals total revenue (4,874.6M FY2017) but the fallback revenue tag covers only customer-contract revenue (4,730.2M), so GROSS_PROFIT_EXCEEDS_REVENUE on 2016 to 2019 (4 unusable records today). Inferred from the numbers; left as is.
12. **Zero revenue shadows other tags (ETN)**: `Revenues` is 0 for FY2012 to FY2015 in every filing (verified in sec_facts), and it is first in priority, so it wins; likely also skews tag choice. Appears only at older as-of dates (not in today's window). VRT FY2017 also has NONPOSITIVE_REVENUE. **FIXED in code (2026-11-23):** a non-positive revenue value is skipped when another candidate tag has a positive value for the same period, in both tag choice (`chooseTags`) and the per-period lookup (`findPositiveFirst`); unit test added in `asof.test.ts`. **VERIFIED on real data (2026-11-24)** by re-running the report: at 2022-12-31 (fallback, industrial) NONPOSITIVE_REVENUE fell from 5 to 1 and EBIT_EXCEEDS_REVENUE from 5 to 1 (ETN's four zero-revenue years each produced both); REVENUE_JUMP (17) and GROSS_PROFIT_EXCEEDS_REVENUE (3) unchanged; SalesRevenueGoodsNet plus SalesRevenueServicesNet still total 143 records. Today's report is identical to before (ETN's zero years are outside the 10-year window). Checked from aggregate counts only, not per company. VRT FY2017 still has NONPOSITIVE_REVENUE, and that is correct, not a bug: checked with `sec-inspect.ts` and `asof-smoke.ts` (2026-11-24). No other revenue-like tag has a value for that period, and FY2016 and FY2017 are shell years (null or zero revenue and assets, unusable). Inferred, not checked on EDGAR: CIK 1674101 is the SPAC that merged with Vertiv in 2020. The follow-on problem is issue 17.
13. **ACCEPTED LIMITATION, cause unverified (2026-11-24)**: revenue still missing under fallback (industrial, today): 9 records in 3 companies, counted over the whole 10-year window (the report JSON shows only each company's newest record, so only APA and LHX appear there). VRT is the third: its FY2016 record is the SPAC shell year (null revenue, unusable; see issues 12 and 17), 1 record, nothing to fix. That leaves 8 records for APA and LHX; the split between them was not counted. `sec-inspect.ts APA LHX VRT --tags='.'` shows no tracked or untracked us-gaap tag with a revenue-sized annual 10-K value at the newest period (largest: about 6.4B for APA `CostsAndExpenses`, 3.4B for LHX `SellingGeneralAndAdministrativeExpense`), while net income, operating income and cash flow all have values. A live-payload tag list shows the standard revenue tags DO exist: LHX has Revenues, RevenueFromContractWithCustomerExcludingAssessedTax, SalesRevenueNet, SalesRevenueGoodsNet, SalesRevenueServicesNet and the untracked SegmentReportingEntityConsolidatedRevenue; APA has only RevenueFromContractWithCustomerIncludingAssessedTax (tracked) and BusinessAcquisitionsProFormaRevenue. So an extension-tag explanation fits APA at best and is weakened for LHX. The facts behind those tags were NOT inspected (form, duration, period), so we do not know whether they fail the annual 10-K filter, stop before the newest year, or sit under another tag. Decision: leave as is, no code change. Deriving revenue from costs plus operating income is rejected (it would pull in other income; compare issue 11). Scorers must tolerate null revenue (margins, asset turnover, Piotroski turnover test); 2 of 402 industrial companies. If it ever matters: dump the last facts of the revenue tags from the saved companyfacts JSON (`jq`, unfiltered); a candidate to test is adding SegmentReportingEntityConsolidatedRevenue last in the `revenue` list in `concepts.ts`, then `ingest facts LHX --force` and a report re-run.
14. **STALE_SERIES**: CLX, FERG (SKYD also flagged earlier; not examined).

- FERG explained (2026-11-25): fiscal year-end changed from July 31 to December 31; the five-month transition period (Aug 1 to Dec 31, 2025) was filed on a 10-KT on 2026-02-27. Its income statement is about 153 days, so the 350-380 day filter drops it and the newest record is FY ended 2025-07-31. Alert is correct; clears with the first full-year 10-K under the new year-end (about Feb 2027), which will also show a YEAR_GAP. Stored CIK 2011641 is the new Ferguson Enterprises, consistent with the short history in issue 16 (older years probably under the old CIK; not checked).
  - CLX (2026-11-25): explained, upstream gap. Not a fetch failure: sec_fetch_state shows status 200 at 2026-11-24 22:45 UTC. The raw companyfacts payload (curl + jq) contains NO facts from the FY2026 10-K (EDGAR accession 0000021076-26-000034): its newest filings are 10-Q 2026-02-03, 10-Q 2026-04-30, S-3ASR, 424B2, DEF 14A 2026-10-07 and 10-Q 2026-11-02. FY2026 net income (601M) appears only under the DEF 14A, which isAnnualFact correctly ignores. The newest record stays FY2025 and STALE_SERIES fires. No code change: once SEC adds the 10-K facts, the next `ingest facts CLX` stores them. Only 3 of 500 companies are stale, so a fallback extractor (SEC bulk data sets or the filing's own XBRL) is deferred unless more cases appear.

15. **MISSING_TOTAL_ASSETS**: 38 industrial records, one per company (38 of the 44 unusable records). Which year they fall in was not checked (guess: the oldest year in the window).
16. **Short histories**: 36 companies have fewer than 10 records today; 15 have 5 or fewer (SKYD 2; FDXF, Q 3; BLK, FERG, GEV, RDDT, SNDK, SOLV, SW 4; BG, CRH, GEHC, TKO, VLTO 5). Some are recent registrants; BLK, BG, SW, CRH may be CIK changes after reorganizations. Unverified.
17. **Mixed-entity record (VRT FY2018, SPAC predecessor)**: shown by `asof-smoke.ts VRT 2026-11-24 --years=10`. FY2018 is usable=true with revenue 4,286M and net income -314M next to total assets 697M, and every check passes. Inferred, not checked on EDGAR: revenue and net income come from the FY2020 10-K's three-year income statement (Vertiv), while the 2018 balance sheet exists only in the SPAC's own FY2018 10-K (mostly its trust account). From FY2019 the fields are consistent. Also SHARES_JUMP at FY2020 is a merger recapitalization, not a split. Likely affects other SPAC-merger and reverse-merger companies; not measured. Candidate check, NOT built: warn when the earliest and latest `firstFiled` among revenue, netIncome and totalAssets are more than about 365 days apart (VRT FY2018: 2019-03-13 vs 2021-03-01; normal records take all three from one 10-K). It may also fire on tag switches whose newer tag first appears as a later comparative, so measure it across the universe in `asof-universe-report.ts` before making it a validator. Until then, scorers should not trust a record whose income-statement and balance-sheet fields have very different scales.
18. **Tiingo books some share distributions as cash dividends** (GOOGL 2014-04-03: $567.97 dividend, splitFactor 1). adjClose is right, raw divCash and splitFactor are not. See "Ingest rules for session 2". Only one case seen in 13 tickers; the full backfill will show how many.

## Suggested sessions (one chat each; attach this file plus only the files named)

1. **DONE**: As-of extractor refactor (reads sec_facts; one-tag-per-series). Split adjustment is only a hook (adjustShares), finished in session 2. Files: `src/lib/sec/*`, `schema.ts`.
   - 1b. **DONE (2026-11-25)**: Price-source spike. Decision: go with Tiingo's free tier. Leftovers moved to session 2: revision monitoring, bar-time logging, terms review.
   - 1c. **DONE (2026-11-23)**: Universe-wide as-of report (`scripts/asof-universe-report.ts`, plus `scripts/sec-inspect.ts`). Open items: known issues 9 to 16.
2. Price and corporate-action ingestion (Tiingo free tier; use `selectPriceUniverse` for which symbols get prices; throttled, resumable client at 50 requests/hour, one request per ticker, run overnight; a price_fetch_state table counting every symbol fetched this calendar month, including removed members; ingest rules above; revision monitoring (re-pull the last 5 trading days and compare raw closes); log when each day's bar first appears; finish split adjustment through the `adjustShares` hook). Files: `schema.ts`, `src/lib/ingest/facts.ts`, `src/lib/sec/asof.ts`, spike results.
3. Scoring pipeline. Files: extractor output types, fin-ratios types.
   - 3a. Fundamentals-only: safety gates, quality, improvement signals. Can start now.
     - Call `assessScorability()` (decided 2026-11-25: skip companies with no records, an unusable newest record or STALE_SERIES; show the reason as "stale data") before any scorer, and store its status and reason with the snapshot.
   - 3b. Valuation, momentum inputs and snapshots. Needs prices.
4. Entry-trigger signals (momentum vs SPY, trend, volume, earnings-date flag).
5. UI: ranked candidates table, company detail page, positions.
6. Auth (single user). Can start now.
7. SnapTrade/Fidelity sync and exit-rule alerts.
8. Forward-test tracking and backtests.
9. AWS deployment (Docker, RDS, scheduled jobs).

## How to collaborate

- Say what was actually run versus only reasoned about. Flag anything untested.
- Check library behaviour against installed code and types before relying on README examples.
- Keep modules independent: extraction, scoring, and UI should only communicate through typed interfaces and the database.
- Ask before changing a decision listed above.
