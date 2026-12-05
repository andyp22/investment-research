# Status

Owner: `project-manager` agent. Date: 2026-12-05.
Rewrite this file at each status request. Keep it to one page.
Sources: `handoff.md`, `roadmap.md`, `risks.md`, `CHANGELOG.md`.

## Overall: AMBER

- Fundamentals scoring and price data both work. The nightly price sync is not scheduled yet.
- Score parameters are unvalidated (R6). Nothing past scoring is built: no valuation, signals, UI, auth, SnapTrade or backtests.
- The forward test needs dated snapshots. No runner writes them daily yet.
- Backups work: a restore test matched the manifest counts and checksum (R15, mitigated) [owner-reported]. The backup is manual, not scheduled.

## Done since last status (2026-12-03)

- Session 2 finished: 495 symbols of raw prices from 2010, 166 splits, 64 `review` rows, 0 raw close revisions. [owner-verified runs]
- Price job built: throttle (48 per hour, 950 per day), symbol budget, queue, store. [verified: changelog 2026-12-03]
- Data-based skip rule built: SPY first, skip symbols at SPY's newest bar, flag likely delistings. Vitest and tsc pass. One live run: requested 2, skipped 493. [owner-verified]
- Two manual price passes (2026-12-04, 2026-12-05) with no errors and 0 revisions. 494 of 495 symbols are current. AES stops at 2026-12-02, likely delisted [inferred].
- Split-adjusted share counts built. No scorer uses them yet (known issues 1 and 33).
- Docs: retired `CONTEXT.md`, fixed stale paths and script names, standard check command is `pnpm verify`.

## In progress

- Documentation cleanup (stale and contradictory content).
- Claude Code setup is installed and working (R16 closed) [owner-reported].

## Next (three actions)

1. Schedule the nightly price sync (start 7 pm ET). Ask the owner which scheduler and whether the 5 day and 7 day delisting parameters are right.
2. Schedule the daily snapshot runner for the forward test.
3. Ask `investment-expert` about valuation scoring (R8), then plan session 3b.

## Blocked

- Nothing blocks work today.
- A multi-user step is blocked until Tiingo's full terms are read (R3).

## Numbers

| Measure                       | Value                         | Tag              |
| ----------------------------- | ----------------------------- | ---------------- |
| S&P 500 members               | 500                           | [verified]       |
| Price symbols counted for Dec | 495 of 500                    | [verified]       |
| Symbols current to 2026-12-04 | 494 of 495                    | [owner-reported] |
| Raw close revisions seen      | 0                             | [verified]       |
| Snapshot rows with a score    | 301 of 500 (as-of 2026-12-01) | [verified]       |
| Tests                         | Not run this session          | [unchecked]      |

## Risks that changed

- R4: still 0 revisions, but only over gaps of 1 to 2 days. Monitoring.
- R22: mitigated by the data-based skip rule. Watch the first scheduled nights.
- R10 closed: the snapshot counts were read from the database on 2026-12-05 [verified].
- R15 moved to Mitigated after the restore test. Top exposure: R6, R8, R7, R3.

## Decisions needed from the owner

1. Confirm the 5 day and 7 day delisting parameters (`decisions.md`).
2. Choose the scheduler: Windows Task Scheduler under WSL, cron in WSL, or a Node loop. WSL stops when the PC sleeps.
3. Schedule `pnpm run db:backup` next to the nightly sync (R15).
4. Decide on `no_dilution` (known issue 33).

## History

- 2026-12-05: Rewritten from the handoff, roadmap and risk register. Replaced the 2026-12-03 status.
- 2026-12-03: First status. Seeded from the handoff, roadmap, and risk register.
