# Roadmap

Plan for upcoming work. Read this file when planning or starting a session. Current state lives in `handoff.md`. Finished work lives in `CHANGELOG.md`.

## Goal and design

A personal web app that finds undervalued US companies likely to increase in value, then helps decide when to buy and sell.
The holding period is short ("sell as soon as possible"), set to 3 months by the owner on 2026-12-06. That conflicts with slow value theses (risk R8), so the design is:

1. **Candidate list (weekly):** safety gates, then valuation (margin of safety; reverse DCF for display only), quality, improving fundamentals.
2. **Entry trigger (daily):** flag candidates only when price action turns favourable (trend, relative strength vs SPY, volume). Earnings dates are a risk flag.
3. **Exit rules set at entry:** profit target, stop loss, time stop. Alerts come from the Fidelity holdings sync.

This is a research tool, not advice. Benchmark everything against SPY. Free data makes backtests optimistic (survivorship and look-ahead bias), so log picks daily and forward-test. Short holds are taxed as short-term gains in a taxable account (risk R13).

## Suggested sessions (one chat each)

1. **DONE:** As-of extractor refactor, price-source spike (1b), universe-wide as-of report (1c).
2. **Price and corporate-action ingestion. DONE 2026-12-03** (nightly job scheduled 2026-12-05; first weekday nights still to check).
3. **Scoring pipeline.**
   - 3a. Fundamentals only: **DONE 2026-12-01** (first stored snapshot verified 2026-12-05).
   - 3b. Valuation, momentum inputs and snapshots. Prices exist now. Plan: separate `valuation-1` methodology, sector percentile ranks of EBIT/EV, FCF/market cap and earnings yield, with the current `fundamentals-N` as a pass/fail filter. Needs the cover-page share count first. Annual flows only; every row shows data age. Decisions: `decisions.md`, section "Valuation and validation".
   - 3c. Forward-test logging (moved ahead of the UI, owner 2026-12-06). Log picks daily (add signals when session 4 lands), with 1, 3 and 6 month returns. The 3 month return is the primary result. Benchmarks: SPY and the equal-weight scored universe. Returns need the spin-off and dividend adjustment (known issue 31).
4. Entry-trigger signals: momentum vs SPY, trend, volume, earnings-date flag.
5. UI: ranked candidates table, company detail page, positions. Define the typed interface first and use fixtures if built early.
6. Auth (single user). Can start now.
7. SnapTrade and Fidelity sync, exit-rule alerts.
8. Backtests and forward-test reporting (the daily log itself is session 3c).
9. AWS deployment: Docker, RDS, scheduled jobs.

## What can start now

- Auth (session 6).
- The daily snapshot runs as step 3 of `scripts/nightly.sh` (EventBridge later on AWS). SEC facts refresh weekly (`ingest facts --all --max-age-days=7`) runs just before it.
- Smaller open items in `known-issues.md`.
- The nightly job (`scripts/nightly.sh`: price sync, SEC facts refresh, snapshot, then backup) runs from Windows Task Scheduler at 7 pm local time (set up 2026-12-05). Watch the first weekday nights.
- After each pass, report the likely delisted symbols and any symbol whose newest bar is older than SPY's (the job already logs the first).
- `no_dilution` waits for the cover-page share count (decided 2026-12-06, known issue 33).
- A nightly split sanity warning. For each new split, compare the raw price ratio with the split ratio. Warn when it is more than 25% off. About 30 lines, pure function, with tests. Reverse splits on the same day as a spin-off or merger will warn. That is expected.

## Unblocked by session 2

- Valuation scoring (3b), entry signals and backtests are no longer blocked.

## Session 2 requirements

**DONE.** See `architecture.md` and `docs/investigation/price-spike.md`. Open: revision monitoring over several nights, Tiingo's full terms (read them before any multi-user upgrade).

## Upgrades after the Minimum Viable Product

1. Decision performance tracking
2. Decision performance improvement
3. Multiple users
4. Optional paid data sources
5. Risk metrics
6. International stocks
7. Personal financial tracking and goals with planning
