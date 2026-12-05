# Roadmap

Plan for upcoming work. Attach this file when planning or starting a session. Status of finished work lives in `CONTEXT.md` and `CHANGELOG.md`.

## Suggested sessions (one chat each)

1. **DONE:** As-of extractor refactor, price-source spike (1b), universe-wide as-of report (1c).
2. **Price and corporate-action ingestion. DONE 2026-12-03** (nightly schedule remains; see "What can start now").
3. **Scoring pipeline.**
   - 3a. Fundamentals only: **DONE 2026-12-01**, apart from verifying the first stored snapshot.
   - 3b. Valuation, momentum inputs and snapshots. Prices exist now.
4. Entry-trigger signals: momentum vs SPY, trend, volume, earnings-date flag.
5. UI: ranked candidates table, company detail page, positions. Define the typed interface first and use fixtures if built early.
6. Auth (single user). Can start now.
7. SnapTrade and Fidelity sync, exit-rule alerts.
8. Forward-test tracking and backtests.
9. AWS deployment: Docker, RDS, scheduled jobs.

## What can start now

- Auth (session 6).
- A scheduled daily snapshot runner. The script is ready; it needs a runner (EventBridge later on AWS).
- Smaller open items in `known-issues.md`.
- A nightly runner for `scripts/price-sync.ts`, starting at 7 pm ET. The data-based skip rule is built and verified (2026-12-05). The runner is the next session.
- After each pass, report the likely delisted symbols and any symbol whose newest bar is older than SPY's (the job already logs the first).
- Decide on `no_dilution` (known issue 33).
- Fix share unit scale errors (known issue 29).
- A nightly split sanity warning. For each new split, compare the raw price ratio with the split ratio. Warn when it is more than 25% off. About 30 lines, pure function, with tests. Reverse splits on the same day as a spin-off or merger will warn. That is expected.

## Unblocked by session 2

- Valuation scoring (3b), entry signals and backtests are no longer blocked.

## Session 2 requirements

**DONE.** See `architecture.md` and `investigations/price-spike.md`. Open: nightly schedule, revision monitoring over several nights, Tiingo's full terms (read them before any multi-user upgrade).

## Upgrades after the Minimum Viable Product

1. Decision performance tracking
2. Decision performance improvement
3. Multiple users
4. Optional paid data sources
5. Risk metrics
6. International stocks
7. Personal financial tracking and goals with planning
