# Changelog

One line per finished item, newest first. Add a line when something graduates out of `handoff.md` or `known-issues.md`. Git history keeps the detail. Issue numbers refer to old known-issues entries.

## 2026-12-07

- A facts refresh that yields 0 rows for a company with stored facts now fails (closes issue 50), test first. The fetch state is not updated, so the company is retried and the nightly job reports `FAILED`. A partial loss (one tag or unit) is still not caught. Nor is a company with no stored rows yet. There is no override: a company that really has no facts left fails every night until it leaves the universe. Unit tests 1055, integration 133 [verified].
- Checked issue 15 (closed): 40 records have `MISSING_TOTAL_ASSETS`, 39 the oldest in the window and CIEN FY2018 the second oldest [verified]. No effect on companies with 5 or more records [inferred]. Examined SKYD (issue 14).
- Share count unit scale errors are ignored at read time (closes issue 29), test first, owner-approved rule. A value more than 500x from the company's typical count is dropped, so another filed value or tag is used; otherwise the field is null with a `SHARES_SCALE` warning. MCD FY2023-2025 and COP FY2016-2019 are now empty. A filed zero is also dropped, with `SHARES_ZERO`. Candidates and gates are unaffected (dry run: 305), so no version bump; a stored row's `inputsFirstPublicOn` and `carriedWarnings` can differ. Year-ends 2009-2025: 583 of 56,480 values changed, none from good to bad. `shares-audit.ts --threshold=1.4`: 9 steps remain, from 11. Unit tests 1055, integration 131 [verified].
- Bumped to `fundamentals-4` (closes issue 49). Dry run for 2026-12-07: 500 rows, 305 candidates, nobody enters or leaves [verified]. Not written by hand; the nightly job writes the first snapshot.
- Total debt now has a floor (issue 49), test first, owner approved: the largest of `DebtLongtermAndShorttermCombinedAmount`, `NotesPayable` and `SeniorNotes` replaces a smaller total; they are never added. Re-fetched all 500 companies (500 ok). 275 records in 63 companies changed, none lower and none above total liabilities; candidates stay 305; PHM 32.8 to 44.9, PTC 52.5 to 58.5, LYV 40.9 to 43.1. Unit tests 1042, integration 131 [verified, before the bump]. Review fix: a floor value's `firstFiled` now waits for the parts of the sum it replaces.

## 2026-12-06

- `ingest universe` no longer marks a company as removed when its lookup fails (found in review of issue 39), test first. Unit tests 1029, integration tests 131 [verified].
- The SEC client now checks the shape of the ticker list, companyfacts and submissions with Zod (`src/lib/sec/schemas.ts`), test first, and fails with `SecShapeError` (issue 39). It checks only tracked us-gaap tags. Tiingo needs no new schema: `tiingo-csv.ts` already rejects missing columns and bad values. Live check: all 500 members passed [verified]. All 500 returned a SIC (closes issue 4). Unit tests 1029 [verified]. A `dei` tag added in 3b must be added to the schema too.
- Bumped to `fundamentals-3` (closes issue 38). Stored the 2026-12-06 snapshot next to the `fundamentals-2` one: 500 rows, 305 candidates against 301. CI, ELV, HUM, TPL and UNH entered; WMB left [verified]. WMB likely left because TPL joined the Energy peer medians [inferred].
- GICS now beats SIC in `classify` (issue 38), test first. `ingest universe` moved CI, CNC, ELV, HUM, TPL and UNH to `industrial` and filled `added_on` for 500 members [verified].
- Added `SeniorNotes` as the last long-term debt fallback (VRSN, issue 26), test first. Refetched 96 companies with a debt gap; then tightened after the look-ahead review (owner approved): it counts only when above 0 and no long-term debt tag has a value in the record window. At as-of 2026-12-06 only VRSN changes, and the stored `fundamentals-3` scores match a rebuild. Unit tests 1005 [verified].
- Fixed issue 40, test first: a price-sync dry run now looks SPY up (read only) and reports its target date. A real dry run printed 2026-12-04 and about 2 to fetch [verified].
- Fixed the `added_on` part of issue 27, test first: `ingest universe` now fills it on existing members and never erases it. Stored rows fill at the next load. Unit tests 990, integration tests 128 [verified].
- Closed the rest of issue 22: `score-smoke.ts 2022-12-31` on AAPL, COST, HD, KO, VRT showed no LEAK lines, and the library cross-check agreed [verified].
- Renamed all 275 one-letter names in 29 TypeScript files (generic type parameters kept). A compiler check confirmed every identifier binds to the same declaration; a parser scan finds none left. Unit tests 988, integration tests 123 [verified].
- Fixed issues 41, 46, 47 and 48: removed a redundant line in `fundamentals.ts` (no scoring change); `backup-db.sh` now reports a failed identity query and checks for empty tables without a full count; lint is clean and `pnpm verify` now runs it. Tests for 46 and 47 failed before the fix. Unit tests 988 [verified]. The new probe query returned 1 for both tables on the real database [verified]; no full backup was run.
- Added a throwaway test Postgres (`db-test`, port 5433, tmpfs) with a guard (`src/lib/db/test-db-guard.ts`) and commands `test:db:up`, `test:db:push`, `test:integration`, `test:db:down`, `test:coverage`, `test:coverage:integration`. README has a "Testing" section. Unit tests 41 files, 960 tests; integration 8 files, 123 tests. `pnpm verify` and `pnpm test:integration` passed [verified].
- Added tests for price-job, validate, asof-db, snapshot build/db/save, scoring rules, peers-db, tiingo-csv, price-sync, corporate-actions, split-fraction, classify, eligibility, SEC client, facts, price-store, price-universe-db, concepts, CLI parsers, snapshot-report, and the `backup-db.sh` (21) and `nightly.sh` (29) shell scripts. About 250 hand-made mutants checked falsifiability; every survivor is covered or equivalent [verified].
- Fixed `saveSnapshots` partial writes: one transaction, chunks of 100 (`snapshot-save-db.ts`). `snapshot-db.ts` is now a thin loader around pure `snapshot-build.ts`.
- Fixed `tiingo-csv.ts`: wrong line numbers after blank lines; impossible dates (2024-02-30) and duplicate dates are now rejected.
- Fixed `corporate-actions.ts`: moves of exactly -45% or +80% were missed (tolerance 1e-9); a split factor within 1e-4 of 1 no longer makes a 1-for-1 split row.
- `runPriceJob` stops with `BENCHMARK_OVER_BUDGET` and a warning when SPY is over the monthly cap (`decisions.md`). It now throws on an invalid `maxRequests` (NaN, Infinity, negative, fractional); before, `--max=ten` removed the request limit. The CLI parser (`price-sync-args.ts`) also refuses unknown options, stray words and an empty `--only`. `--only` symbols are now upper-cased.
- Fixed `snapshot-fundamentals.ts`: a mistyped date (`2026-1-5`) fell back to today and `--write` overwrote today's rows; now an error. First report bin prints `00-09`. Logic is in `snapshot-report.ts`.
- Fixed `ingest.ts facts`: a mistyped `--max-age-days` refreshed nobody and unknown options were ignored; now errors (`ingest-args.ts`).
- Removed a guard in `improvement.ts` that could never fire. No scoring rule changed; `FUNDAMENTALS_METHODOLOGY_VERSION` stays `fundamentals-2` and a test pins it.
- Backup incident: from 19:49 on 2026-12-05 Docker Desktop's WSL integration took over `/var/run/docker.sock`, so four backups (stamps 195304, 195658, 195720, 200005) dumped a stale empty copy (price_daily 0, 5.1 MB) [verified]. Good backups: 162108, 194904, 231410, 233110. Owner turned the integration off and restarted WSL [owner-reported].
- `backup-db.sh` now compares the dump target's `system_identifier` with the app connection's (`scripts/db-identity.ts`) and refuses on mismatch; the manifest records the identity.
- Restore of backup 233110 into a scratch cluster matched 8 table counts, 24 indexes, 10 foreign keys and the price sum [verified]. README now says to create `readonly_app` before a restore into a new cluster.
- Fixed the senior-developer review findings, test first (issues 42 and 44, both proven by running them first): the test-database guard now refuses any URL with a query string (`?port=` and `?host=` overrode the checked host and port), and `corporate-actions.ts` no longer records a 1-for-1 split row, or hides a large dividend, for a factor between 1.0001 and 1.00010001. Unit tests 972, integration tests 123 [verified].
- Fixed issues 43 and 45, test first: the test-database guard now always refuses port 5432 (`PRODUCTION_PORT`, checked against `docker-compose.yml` by a unit test) and treats `localhost`, `127.0.0.1` and `[::1]` as one host; `backup-db.sh` now refuses before any dump when `companies` or `price_daily` has 0 rows or the count fails. README and the CLAUDE.md reset line updated. Unit tests 985, integration tests 123 [verified]. The backup check was only tested against stubbed docker and pnpm, not a real database.

## 2026-12-05

- `nightly.sh` now runs `ingest facts --all --max-age-days=7` after the price sync (about weekly per company, failures retried nightly; a failed company makes the run exit 1). Skipped on a dry run. Not yet run live.
- `nightly.sh` now runs `snapshot-fundamentals.ts --write` after the price sync and before the backup, dated with the Eastern date the run started. A dry run (`NIGHTLY_SYNC_ARGS=`) leaves the snapshot as a dry run. Not yet run live.
- Scheduled the nightly job in Windows Task Scheduler (`InvestmentNightly`, daily 7 pm local). First live run 2026-12-05: requested 2, skipped 493, backup OK [owner-reported log]. Added `scripts/nightly.sh`: starts the database, waits out the first 3 hours of a UTC month, runs the price sync, then `db:backup`, logs to `data/price-sync-DATE.log`, exits 1 on any failure. 
- Owner confirmed the 5 day and 7 day delisting parameters (`decisions.md`). `backup-db.sh` now refuses to run when its `/mnt/<drive>` target is not mounted.
- Verified the first `fundamentals-2` snapshot with `db-counts.ts`: 500 rows, 301 with an overall score (risk R10 closed). Other counts that day: price_daily 1,970,700; sec_facts 510,354; price_fetch_state 495; price_revisions 0.
- Added a backup and restore section to `README.md`. `CLAUDE.md` now points to `db:reset`, which backs up first.
- Backups now go to `/mnt/f/InvestmentAppDbBackups`. Restore test: row counts and checksum matched the manifest [owner-reported] (risk R15).
- Added read-only Postgres role `readonly_app` (`scripts/sql/create-readonly-role.sql`) and `scripts/db-counts.ts`, which uses `DATABASE_URL_READONLY`. Owner confirmed a write is refused [owner-reported]. Re-create the role after `docker compose down -v`.
- Retired `CONTEXT.md`. Its goal moved to `roadmap.md`. Current state is `handoff.md` only. Standard check command is `pnpm verify`. Fixed stale paths and script names in docs and `.claude/`.
- Built the data-based skip rule (owner approved): SPY first, skip symbols at SPY's newest bar, flag likely delistings. `--skip-hours` is removed; `--force` is new. Owner ran vitest, tsc and one real run: requested 2, skipped as current 493, likely delisted 0 (the flag lags one run).
- Second manual price pass: 455 requested, 566 new bars, 0 revisions, no errors. A rerun of 39 symbols with `--skip-hours=0` fixed the gap. 494 of 495 symbols are current to 2026-12-04.
- The 12 hour skip window skipped 39 symbols (OMC to REG) that the first pass fetched before the close. Replaced by the data-based rule (`decisions.md`).
- AES stops at 2026-12-02, likely delisted after an acquisition due to close that day (known issue 36).

## 2026-12-04

- First nightly price sync (manual run from 04:39 UTC): finished, 375 requests, 374 new bars, 0 revisions. The 18 hour skip rule skipped 120 symbols. Fix: 12 hours.
- SPY bar timing: the 2026-12-04 bar existed at 5:15 pm ET and was unchanged at 6 pm and 7 pm (SPY only).

## 2026-12-03

- Docs reconciled after session 2: issues 29 to 35 added, issue 18 closed, issues 1 and 8 rewritten, one handoff file (`handoff.md`), file name references fixed, risks R19 to R21 added.
- Split sanity check on all 166 splits: every split has a bar on its ex-date. 162 show a raw price jump within 25% of the split ratio. The other 4 (HLT, LDOS, MSI, TMUS) are reverse splits that coincide with a spin-off or merger.
- Share audit with `--threshold=1.4` on 114 companies with splits: 58 raw series with a step, 47 fixed, 11 remain. 5 match mergers (CNC, GPN, OKE, TMUS, WAB), 3 are source data issues (PCAR, WSM, CRWD), 3 are weighted average or share structure effects (AMCR, DD, CVNA). No rule failure found.
- Share adjuster detects restatement by comparing the latest value with the first reported value (`buildShareAdjuster`). Verified on AAPL and HWM. Audit at the 2x level: 41 of 44 share jumps fixed.
- Large dividends (20% or more of the prior close) are now `review` rows (`LARGE_DIVIDEND`), never splits. The old rule promoted 8 events and 4 changed no share count.
- `corporate_actions.amount` holds the numeric factor or dividend for `review` rows. 56 old rows were filled from `note`.
- Full Tiingo backfill: 493 symbols plus SPY and AAPL, 495 of 500 symbols counted for 2026-12. 0 raw close revisions. 166 splits and 64 review rows.
- Price job built: `scripts/price-sync.ts`, throttle (48/hour, 950/day), symbol budget, queue, store. It runs as a dry run unless you pass `--run`.
- `adjustShares` hook wired to `corporate_actions` (`getRecordsAsOfSplitAdjusted`, opt-in). Scoring does not use it yet.
- Price tables added: `price_fetch_state`, `price_request_log`, `price_bar_first_seen`, `price_revisions`. Column `corporate_actions.note` added.
- Corporate action classifier and split fraction converter built and tested.

## 2026-12-02

- Split CONTEXT.md into `CONTEXT.md`, `decisions.md`, `architecture.md`, `known-issues.md`, `roadmap.md`, `CHANGELOG.md` and `investigations/`.
- Verified first `fundamentals-2` snapshot write: 500 rows, 301 candidates, 7 expected companies have no overall score.
- Split-adjusted share counts (buildShareAdjuster, getRecordsAsOfSplitAdjusted) verified on AAPL.

## 2026-12-01

- Debt bound for `debt_to_assets` verified by dry run: 308 candidates; the leverage rule now drops only AES, GEV, GM, WSM.
- Owner raised the minimum trend percentiles from 2 to 3 (expected 301 candidates).
- Owner started the first `--write` of `fundamentals-2` snapshots. Output not seen; verify (see handoff).

## 2026-11-30

- Debt bound for untagged total debt written (known issue 28).
- `fundamentals-2` dry run: 288 candidates, ties fully broken.

## 2026-11-29

- Owner chose `fundamentals-2` (graded improvement, leverage-gate rule).
- `fundamentals-1` dry run: 308 candidates, 17 tied at rank 1.

## 2026-11-28

- Interest coverage gate: absolute fail AND below 0.5 x sector median (issue 25).
- Altman Z' demoted to informational (issue 25).
- `positive_equity_or_profitable` gate implemented (issue 25).
- Owner confirmed own Piotroski and Altman implementations.
- `current_ratio_vs_peers` ran end to end; Vitest and tsc pass (issue 23).

## 2026-11-26

- Scoring modules written: eligibility, safety gates, Altman Z', Piotroski; `score-smoke.ts` added.
- `checkEligibility` delegates to `assessScorability` (issue 20).
- Piotroski cross-check against fin-ratios on 5 companies agrees (issue 22).
- CSV header mismatch fixed; GICS sector and date added now parsed; routes corrected for 14 companies (issue 27).
- Derived total liabilities fallback added.
- Current ratio gate: GICS sector peers chosen and implemented (issue 23).

## 2026-11-25

- Tiingo free tier chosen (price-source spike 1b passed).
- Price universe selection function and script built; first run 495 symbols.
- Scorability rule decided and `assessScorability` built.
- CLX and FERG STALE_SERIES explained (issue 14).

## 2026-11-24

- `Liabilities` and `RetainedEarningsAccumulatedDeficit` tags added; full refetch run.
- ETN zero-revenue fix verified on real data (issue 12).
- VRT FY2017 NONPOSITIVE_REVENUE confirmed correct, not a bug.

## 2026-11-23

- Full S&P 500 facts run and 1c as-of universe report.
- Fallback tag policy made the default (issue 6).
- Legacy `extract.ts` retired; `asof.ts` is the only extraction path (issue 7).
- `toFinRatiosSeries` drops `sharesOutstanding` when any record has SHARES_JUMP (issue 2).
- Zero-revenue handling fixed in `asof.ts` (issue 12).
- `RegulatedAndUnregulatedOperatingRevenue` added for DTE and XEL.
