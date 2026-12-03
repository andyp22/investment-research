# Changelog

One line per finished item, newest first. Add a line when something graduates out of `CONTEXT.md` or `known-issues.md`. Git history keeps the detail. Issue numbers refer to old known-issues entries.

## 2026-12-02

- Split CONTEXT.md into `CONTEXT.md`, `decisions.md`, `architecture.md`, `known-issues.md`, `roadmap.md`, `changelog.md` and `investigations/`.
- Verified first `fundamentals-2` snapshot write: 500 rows, 301 candidates, 7 expected companies have no overall score.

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
