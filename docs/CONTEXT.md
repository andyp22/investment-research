# Investment Research App: Project Context

Last updated: 2026-12-03. This is the core handoff file. Attach it every session, plus only the files named in "Which files to attach".

## Goal

A personal web app that finds undervalued US companies likely to increase in value, then helps decide when to buy and sell.
Holding period: short ("sell as soon as possible"), which conflicts with slow value theses, so the design is:

1. **Candidate list (weekly):** safety gates, then valuation (margin of safety, reverse DCF), quality, improving fundamentals.
2. **Entry trigger (daily):** only flag candidates when price action turns favourable (trend, relative strength vs SPY, volume). Earnings dates are a risk flag.
3. **Exit rules set at entry:** profit target, stop loss, time stop. Alerts from the Fidelity holdings sync.

Honest framing: this is a research tool, not advice. Benchmark everything against SPY. Free data makes backtests optimistic (survivorship and look-ahead bias), so log picks daily and forward-test. Short holds are taxed as short-term gains in a taxable account.

## Stack and environment

Next.js (App Router) + TypeScript, Postgres 17 in Docker, Drizzle ORM, pnpm, Node 24, Vitest, tsx, Zod, Recharts.
Editor: VS Code, working in WSL at `/mnt/e/Git/investment-research`.
Env in `.env.local`: `DATABASE_URL=postgres://app:localdev@localhost:5432/investment`, `SEC_USER_AGENT="Name email"`, `TIINGO_API_KEY` (price sync and the spike).
Scripts load env with `tsx --env-file=.env.local`. pnpm passes script args directly: `pnpm run ingest universe` (no `--`).
Reset DB: `docker compose down -v && docker compose up -d && pnpm run db:push`.
`.gitignore` should include `data/price-spike/` (spike snapshots) and `data/price-sync-*.log` (sync logs).

## Standing decisions (one line each; full list with reasons in `decisions.md`)

- Single user, S&P 500 universe first, free data sources (SEC EDGAR for fundamentals, Tiingo free tier for prices). Paid price plan is not an option for now.
- Automation first: prefer rules computed from data over manual lists.
- Local hosting now, AWS later. Fidelity via SnapTrade Personal (read-only), never scrape. Not built.
- Piotroski and Altman Z' are our own implementations in `src/lib/scoring`, not fin-ratios (owner-confirmed).
- Companies with no records, an unusable newest record or STALE_SERIES are not scored; the UI shows the reason.
- Current ranking methodology: `fundamentals-2`. It is a fundamentals-only quality filter, not a valuation.
- **Ask before changing any decision in `decisions.md`.**
- Prices: Tiingo free tier through `scripts/price-sync.ts`. Raw close is stored. Large dividends and spin-off factors are `review` rows and never change share counts.

## Status

| Area                               | State                                                                                                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local env, Postgres, schema        | Done, verified                                                                                                                                                                                                       |
| SEC extractor and as-of extraction | Done, verified (`asof-smoke.ts`, unit tests)                                                                                                                                                                         |
| Universe and facts ingestion       | Done. Full S&P 500 run 2026-11-23; 3 companies have no 10-K facts (issue 9)                                                                                                                                          |
| As-of universe report (1c)         | Done 2026-11-23. Detail: `investigations/as-of-universe-report.md`                                                                                                                                                   |
| Price-source spike (1b)            | Done 2026-11-25. Tiingo free tier chosen. Detail: `investigations/price-spike.md`                                                                                                                                    |
| Price universe selection           | Done. Wired to the fetch job (`price-universe-db.ts`). 495 symbols counted for 2026-12.                                                                                                                              |
| Scorability gate                   | Built (7 tests); `checkEligibility` delegates to it                                                                                                                                                                  |
| Price data and splits (session 2)  | Done 2026-12-03, except the nightly schedule. 493 symbols plus SPY and AAPL backfilled from 2010. 166 splits, 64 review rows, 0 revisions. Detail: `architecture.md`, `investigations/price-backfill-2026-12-03.md`. |
| Nightly price sync runner          | Next session. The job and its data-based skip rule are verified (2026-12-05); only the scheduler is missing.                                                                                                         |
| Scoring pipeline 3a / 3b           | 3a done, verified. 3b (valuation) is no longer blocked.                                                                                                                                                              |
| Screener and company UI            | Not started                                                                                                                                                                                                          |
| Auth                               | Not started                                                                                                                                                                                                          |
| Fidelity (SnapTrade) sync          | Not started                                                                                                                                                                                                          |
| Backtest and forward test          | Not started                                                                                                                                                                                                          |
| AWS deploy                         | Not started                                                                                                                                                                                                          |

## Handoff

See `handoff.md`. It is rewritten at the end of every session.

## Which files to attach

| Task                                 | Attach (besides this file)                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Scoring changes (gates, ranking, 3b) | `architecture.md`, `decisions.md`, `known-issues.md`, `src/lib/scoring/*`, `scripts/snapshot-fundamentals.ts`, `src/lib/sec/types.ts` |
| Changing a gate threshold            | `decisions.md`, `investigations/gate-peers.md`, `scripts/gate-peers.ts`, `src/lib/scoring/safety-gates.ts`                            |
| Changing ranking rules               | `decisions.md`, `investigations/ranking-evolution.md`, `src/lib/scoring/ranking.ts`                                                   |
| Fixing extraction or data gaps       | `architecture.md`, `known-issues.md`, `investigations/as-of-universe-report.md`, `src/lib/sec/*`                                      |
| Planning                             | `roadmap.md`, `known-issues.md`                                                                                                       |
| Auth, UI, SnapTrade, AWS             | `roadmap.md`, `architecture.md`                                                                                                       |
| Price job work                       | `architecture.md`, `src/lib/ingest/price-job.ts`, `price-store.ts`, `price-sync.ts`, `src/lib/db/schema.ts`                           |
| Share adjustment or dilution         | `src/lib/sec/share-adjust.ts`, `asof.ts`, `asof-db.ts`, `scripts/shares-audit.ts`, `known-issues.md`                                  |

`investigations/*` files are evidence archives. Attach one only when you need the numbers behind a decision.

## How to collaborate

- Say what was actually run versus only reasoned about. Flag anything untested.
- Check library behaviour against installed code and types before relying on README examples.
- Keep modules independent: extraction, scoring and UI communicate only through typed interfaces and the database.
- Label every external fact as vendor-sourced or third-party, and as checked or unchecked. Short tags: `[verified]`, `[inferred]`, `[unchecked]`, `[owner-reported]`.
- Do not use one letter variable names; use meaningful, human readable names.

## Keeping these docs small

1. Size budget: this file stays under about 200 lines.
2. Graduation: when something is DONE and verified, it leaves this file and `known-issues.md` and becomes one line in `CHANGELOG.md`. Git keeps the detail.
3. End of session: rewrite `handoff.md`, append to `CHANGELOG.md`, add or close issues, add decisions to `decisions.md`. Do not edit history.
4. Raw script output and long explorations go in `investigations/`, with the conclusion linked from the docs.
5. Never renumber known issues; other text refers to them by number.
