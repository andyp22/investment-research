# Changelog

One line per finished item, newest first. Add a line when something graduates out of `handoff.md` or `known-issues.md`. Git history keeps the detail. Issue numbers refer to old known-issues entries.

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
