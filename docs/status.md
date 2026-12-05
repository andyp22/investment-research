# Status

Owner: `project-manager` agent. Date: 2026-12-03.
Rewrite this file at each status request. Keep it to one page.
Sources: `handoff.md`, `roadmap.md`, `risks.md`, `CHANGELOG.md`.

## Overall: AMBER

- Scoring works. Prices do not exist yet. Prices block valuation, signals, and tests.
- The forward-test data has no backup yet (R15).
- The first stored snapshot is unseen (R10).

## Done since last status

- Session 3a finished. Fundamentals scoring works end to end. [owner-reported]
- First `fundamentals-2` snapshot written: 500 rows, 301 candidates. [owner-reported]
- Docs split into context, decisions, architecture, known issues, roadmap, and changelog. [verified: changelog 2026-12-02]
- Claude Code setup drafted: rules, agents, skills, settings, `CLAUDE.md`, handoff, roadmap, risks, backup script. Not installed or tested. [unchecked]

## In progress

- Moving docs into `docs/`. Installing the `.claude/` files.

## Next (three actions)

1. Install the setup. Run `/permissions` and `/hooks`. Test the naming hook once.
2. Run `pnpm run db:backup`. Complete one restore test. Compare counts with the manifest.
3. Check the snapshot counts in the database. Read Tiingo's full terms.

Then start session 2 in plan mode. Propose the `price_fetch_state` schema first.

## Blocked

- Nothing blocks work today.
- Sessions 3b, 4, and 8 wait for session 2.

## Numbers

| Measure                       | Value                                                             | Tag              |
| ----------------------------- | ----------------------------------------------------------------- | ---------------- |
| S&P 500 members               | 500                                                               | [verified]       |
| Price symbols selected        | 495 including SPY                                                 | [verified]       |
| Companies dropped from prices | 6                                                                 | [verified]       |
| Candidates in latest snapshot | 301                                                               | [owner-reported] |
| Price rows stored             | 0                                                                 | [verified]       |
| Tests                         | Price universe 10, scorability 7, spike checks 20, others unknown | [inferred]       |

## Risks that changed

- None. This is the first status. Top exposure: R6, R8, R15, R1, R3.
- R15 drops to Mitigated after the restore test passes.

## Decisions needed from the owner

1. Confirm the `docs/` layout and the changelog file name.
2. Confirm session 8 depends on sessions 2 and 3b.
3. Choose a backup folder on a different disk.
4. Decide whether to keep the naming hook, given its friction on old code.
5. Approve the first price backfill later. It spends the monthly symbol budget.

## History

- 2026-12-03: First status. Seeded from the handoff, roadmap, and risk register.
