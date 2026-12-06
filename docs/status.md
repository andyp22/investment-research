# Status

Owner: `project-manager` agent. Date: 2026-12-06.
Rewrite this file at each status request. Keep it to one page.
Sources: `handoff.md`, `roadmap.md`, `risks.md`, `CHANGELOG.md`.

## Overall: AMBER

- Fundamentals scoring and price data both work. The nightly job (price sync, then backup) is scheduled; no full weekday pass has run yet.
- Score parameters are unvalidated (R6). Nothing past scoring is built: no valuation, signals, UI, auth, SnapTrade or backtests.
- The forward test needs dated snapshots. No runner writes them daily yet. The owner moved the daily log ahead of the UI (roadmap 3c, 2026-12-06).
- Backups work: a restore test matched the manifest counts and checksum (R15, mitigated) [owner-reported]. The backup now runs after the nightly sync.

## Done since last status (2026-12-05)

- Session 2 finished: 495 symbols of raw prices from 2010, 166 splits, 64 `review` rows, 0 raw close revisions. [owner-verified runs]
- Price job built: throttle (48 per hour, 950 per day), symbol budget, queue, store. [verified: changelog 2026-12-03]
- Data-based skip rule built: SPY first, skip symbols at SPY's newest bar, flag likely delistings. Vitest and tsc pass. One live run: requested 2, skipped 493. [owner-verified]
- Two manual price passes (2026-12-04, 2026-12-05) with no errors and 0 revisions. 494 of 495 symbols are current. AES stops at 2026-12-02, likely delisted [inferred].
- Split-adjusted share counts built. No scorer uses them yet (known issues 1 and 33).
- 2026-12-06: test database and large test suite added, eight bugs fixed test first, issues 42 to 45 closed [verified: changelog 2026-12-06].
- Docs: retired `CONTEXT.md`, fixed stale paths and script names, standard check command is `pnpm verify`.

## In progress

- Documentation cleanup (stale and contradictory content).
- `investment-expert` reviewed the repo (2026-12-06). Owner decisions recorded in `decisions.md`: 3-month hold, cover-page share count as a new field, no TTM in 3b, forward log before the UI. The written report was not kept. Docs only; no code or tests run. The pull request from `ci/known-issues-first-pass` is open [owner-reported].
- Claude Code setup is installed and working (R16 closed) [owner-reported].

## Next (three actions)

1. Check the first weekday nights of the nightly job (log, awake PC, `price_revisions`).
2. Confirm the new snapshot step wrote rows after the first weekday night. Check the first facts refresh (`Done: N ok, M failed`).
3. Start session 3b test first: add the cover-page share count field, then `valuation-1`. Then session 3c (daily forward-test log). The hold length is set (3 months); R8 stays open until the forward test shows how value and timing combine.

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
| Tests                         | 985 unit pass (2026-12-06); integration 123 (handoff, not rerun) | [verified] |

## Risks that changed

- R4: still 0 revisions, but only over gaps of 1 to 2 days. Monitoring.
- R22: mitigated by the data-based skip rule. Watch the first scheduled nights.
- R10 closed: the snapshot counts were read from the database on 2026-12-05 [verified].
- R15 moved to Mitigated after the restore test. Top exposure: R6, R8, R7, R3.

## Decisions needed from the owner

None open. Decided 2026-12-06 (`decisions.md`): cash and debt from the latest 10-Q allowed; `no_dilution` waits for the share count; GICS preferred for routing (issue 38, fix pending); issue 37 left open.

## History

- 2026-12-06: Updated after the `investment-expert` review and owner decisions.
- 2026-12-05: Rewritten from the handoff, roadmap and risk register. Replaced the 2026-12-03 status.
- 2026-12-03: First status. Seeded from the handoff, roadmap, and risk register.
