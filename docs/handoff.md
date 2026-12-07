# Handoff

Last updated: 2026-12-06 (end of second part). Rewrite this file at the end of every session.
Keep it under 60 lines. Finished items move to the changelog. Design facts live in `architecture.md`; the plan lives in `roadmap.md`.

## State

- Sessions 2 and 3a are finished. Prices, corporate actions and the first `fundamentals-2` snapshot (500 rows for 2026-12-01, 301 scored) are stored. [verified 2026-12-05]
- `price_daily` holds 1,970,700 raw bars for 495 symbols. December symbol count at Tiingo: 495 of 500. [verified] 0 raw close revisions. 494 of 495 are current to 2026-12-04; AES stops at 2026-12-02 (likely delisted [inferred], issue 36).
- The nightly job runs from Windows Task Scheduler (`InvestmentNightly`, 7 pm local): `scripts/nightly.sh` runs database up, price sync, SEC facts refresh, snapshot, then backup. Only a short weekend run has been seen (requested 2, backup OK) [owner-reported log]. The facts refresh and snapshot steps have not run live. No full weekday pass yet.
- Earlier in this day: test database, large test suite, eight bugs fixed test first, backup identity fix. Details: `CHANGELOG.md` 2026-12-06. Unit tests 985, integration tests 123 passed [verified]. The backup row check was only tested with stubbed docker and pnpm.
- Backup incident: four backups from 2026-12-05 (stamps 195304, 195658, 195720, 200005) held a stale empty database; the owner deleted them [owner-reported]. Kept: 162108, 194904, 231410, 233110. Docker Desktop's WSL integration is off [owner-reported]. `backup-db.sh` refuses on an identity mismatch.
- Git: branch `ci/known-issues-first-pass`. The fixes for issues 43 and 45 are committed (777dc16, 8c376cb) [verified: `git log`]. Those docs were committed as 75984d3 [verified: `git log`]. The pull request to main is open [owner-reported].
- This part of the session wrote no code and ran no tests. The `investment-expert` agent reviewed the repo (read only, ran no code) (report not kept). Its literature claims: McLean and Pontiff, Israel and Moskowitz, Kaminski and Lo checked by abstract [verified]; others [unchecked]; sample-size arithmetic [inferred].
- Nothing past scoring is built. Screener, auth, SnapTrade, backtests, and AWS have not started.

## Owner decisions, 2026-12-06 [owner-reported; recorded in `decisions.md` and `roadmap.md`]

- Short hold = 3 months (fixes the hold length; risk R8 itself stays open).
- Add the cover-page share count (`dei:EntityCommonStockSharesOutstanding`, 10-K and 10-Q) as a NEW field. It does not replace `sharesOutstanding`. Narrow exception to the 10-K-only rule.
- No trailing-twelve-month values in 3b (annual flows, data age shown; TTM later as `valuation-2`). The forward-test log (new session 3c) comes before the UI.
- Cash and debt from the latest 10-Q are allowed. `no_dilution` (issue 33) waits for the share count. GICS beats SIC in `classify` (issue 38: test-first fix, then bump `FUNDAMENTALS_METHODOLOGY_VERSION`). Issue 37 stays open.

## Standing rules from the owner

- Write all code test first. Every test must be falsifiable. A bug claim needs a failing test.
- Do not commit. The owner commits after a senior-developer review and `/pre-commit-check`.

## Next work, in order

1. **Review and commit the docs.** Run `senior-developer` and `/pre-commit-check`, commit, then confirm or open the pull request from `ci/known-issues-first-pass` to main.
2. **Check the first weekday nights of the nightly job.**
   - Read the `RESULT:` and `Done.` lines. A full pass takes about 10.3 hours.
   - Confirm the PC stayed awake (no gaps in `price_request_log`) [unchecked: sleep settings].
   - After 3 or more nights, read `price_revisions` (expect 0). Check AES is flagged as likely delisted.
   - After the first weekday night, `db-counts.ts` should show a new as-of date with 500 rows. Check the facts refresh `Done: N ok, M failed` line.
   - Add the nightly split sanity warning (roadmap).
3. **Start 3b, tests first:** the cover-page share count extractor field. Tests: multi-class sums, split adjustment, as-of filing date, cross-check against `sharesOutstanding`. R8 is answered by the decisions of 2026-12-06 in `decisions.md` and the 3b and 3c entries in `roadmap.md`.
4. **Then the rest of 3b** (`valuation-1`, cash and debt from the latest 10-Q), **then 3c** (forward-test log), as in `roadmap.md`.
5. **Read Tiingo's full terms** before any multi-user step.

## Constraints for the nightly sync

- 48 requests per hour, 950 per day. Resumable. SPY first; symbols at SPY's newest bar are skipped.
- Stops on a 429, a 401 or 403, 5 errors in a row, or SPY over the monthly cap (`BENCHMARK_OVER_BUDGET`).
- Refuses to start in the first 3 hours of a UTC month. The cap is 500 symbols per UTC month.

## Open items

- Data gaps: issues 13, 24, 26. Share scale errors: 29. CRWD tag mix: 30. 11 companies keep a share step (32).
- Unfixed: issues 37 (split fraction tolerance) 50 (0 rows counts as fresh). Issue 49 is closed; the current version is `fundamentals-4` (1042 unit tests). Check that the nightly job wrote its first `fundamentals-4` snapshot. Issue 38 is closed; it closed under `fundamentals-3` (2026-12-06 snapshot stored, 305 candidates; 1029 unit tests). Issues 41 and 46 to 48 are fixed; `pnpm verify` now runs lint (131 integration tests).
- Financials and real estate have no scoring model. `universe_members.added_on` is filled (2026-12-06), but it is not point-in-time membership. CLX and FERG show STALE_SERIES (issue 14).

## Check first next session

- Read the end of the last nightly log: `RESULT:`, `Done.`, and any `Stopping the run`, `HTTP 4` or `parse failed` lines.
- Run `scripts/db-counts.ts` (read-only role). Expect `price_revisions` 0.
- Confirm Docker Desktop's WSL integration is still off (`ls -l /var/run/docker.sock` should show the native dockerd).
- Run `git status` and `git log`, then `pnpm verify`.
