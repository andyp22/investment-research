# Investment Research App

Personal web app. It finds undervalued US companies, flags favorable entries, and tracks exit rules.
It is a research tool, not financial advice. Benchmark everything against SPY.

## Current state

@docs/handoff.md

## Stack

- Next.js (App Router), TypeScript, Postgres 17 in Docker, Drizzle, pnpm, Node 24, Vitest, tsx, Zod, Recharts.
- Work in WSL at `/mnt/e/Git/investment-research`.
- Env lives in `.env.local`: `DATABASE_URL`, `SEC_USER_AGENT`, `TIINGO_API_KEY`.
- Never read or edit `.env.local`. Scripts load it with `--env-file`.

## Commands

- Check (tests + typecheck + lint): `pnpm verify`. One test file: `pnpm test PATH`
- Coverage: `pnpm test:coverage`. Integration tests and the test database (port 5433): `pnpm test:db:up`, `pnpm test:db:push`, `pnpm test:integration`. Details: `README.md`, section "Testing".
- Typecheck: `pnpm tsc --noEmit`
- Script: `pnpm tsx --env-file=.env.local scripts/NAME.ts`
- Ingest: `pnpm run ingest universe` or `pnpm run ingest facts TICKER` (no `--` before args)
- Reset database: `pnpm run db:reset` (backs up first, then wipes and re-creates the schema). Re-create the read-only role afterwards. It stops if `companies` or `price_daily` is empty; manual steps: `README.md`, section "Backup and restore".
- Backup: `pnpm run db:backup`. Restore steps: `README.md`, section "Backup and restore".
- Row counts (read-only role): `pnpm tsx --env-file=.env.local scripts/db-counts.ts`

## Standing decisions

Full list and reasons: `docs/decisions.md`. Ask the owner before you change any decision.

- Single user. S&P 500 first. Free data only.
- Fundamentals come from SEC EDGAR. Prices come from the Tiingo free tier.
- A paid price plan is not an option for now.
- Prefer rules computed from data over manual lists.
- Piotroski and Altman Z' are our own code in `src/lib/scoring`.
- A company with no records, an unusable newest record, or a stale series is not scored.
- The current ranking is `fundamentals-4`. It is a quality filter, not a valuation.
- Fidelity sync uses SnapTrade, read-only. Never scrape.

## Code rules

- Use meaningful variable names. Never use one-letter names. A hook enforces this.
- Use relative imports inside `src/lib`. Do not use the `@/` alias.
- Keep modules independent. Extraction, scoring, and UI talk only through typed interfaces and the database.
- Keep scorers and extractors pure. Only `asof-db.ts` and `*-db.ts` files touch the database.
- Scripts must call `pool.end()`. Do not use top-level await in scripts.
- Store dates as `YYYY-MM-DD` strings.
- Check library behavior against installed types before you trust a README.
- Bump `FUNDAMENTALS_METHODOLOGY_VERSION` when any scoring rule changes.

## Data rules

- Never use data filed after the as-of date.
- Store raw prices. Compute adjustments from `corporate_actions`.
- Never spend Tiingo budget without approval. The cap is 500 symbols per month.
- Never mix quarterly and annual values.

## How to report

- Say what you ran and what you only reasoned about.
- Tag external facts: [verified], [inferred], [unchecked], [owner-reported].
- Label each source as vendor-sourced or third-party.
- Flag anything untested.

## Agents (`.claude/agents/`)

| Agent                 | Use it for                                                   |
| --------------------- | ------------------------------------------------------------ |
| `senior-developer`    | Review staged changes before every commit.                   |
| `look-ahead-reviewer` | Check as-of, scoring, price, and backtest changes for leaks. |
| `data-auditor`        | Check script output after any run.                           |
| `test-writer`         | Write Vitest tests for a named module.                       |
| `doc-curator`         | Update docs at session end.                                  |
| `project-manager`     | Plan sessions, track risks, write status.                    |
| `investment-expert`   | Advise on valuation, signals, exits, and validation.         |

## Skills (`.claude/skills/`)

- `/pre-commit-check`: run before every commit.
- `/end-of-session`: run when work stops.
- `/add-xbrl-tag`: add or reorder an XBRL tag.
- `/bump-methodology`: change the methodology version.
- `/save-investigation`: save results to `docs/investigation/`.

## Docs: read when needed

- Code layout, data model, design rules: `docs/architecture.md`
- Plan and session requirements: `docs/roadmap.md`
- Open problems: `docs/known-issues.md`
- Finished work: `docs/CHANGELOG.md`
- Evidence behind decisions: `docs/investigation/`. Open one only to check numbers.
- Path rules load by themselves from `.claude/rules/`.

## Doc upkeep

- Keep this file under about 150 lines.
- When work is done and verified, it leaves the handoff and known issues. It becomes one CHANGELOG line.
- Never renumber known issues.
- Never edit history.
- Put long output in `docs/investigation/`. Link the conclusion.
