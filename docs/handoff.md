# Handoff

Last updated: 2026-12-06. Rewrite this file at the end of every session.
Keep it under 60 lines. Finished items move to the changelog. Design facts live in `architecture.md`; the plan lives in `roadmap.md`.

## State

- Sessions 2 and 3a are finished. Prices, corporate actions and the first `fundamentals-2` snapshot (500 rows for 2026-12-01, 301 scored) are stored. [verified 2026-12-05]
- `price_daily` holds 1,970,700 raw bars for 495 symbols. December symbol count at Tiingo: 495 of 500. [verified] 0 raw close revisions. 494 of 495 are current to 2026-12-04; AES stops at 2026-12-02 (likely delisted [inferred], issue 36).
- The nightly job runs from Windows Task Scheduler (`InvestmentNightly`, 7 pm local): `scripts/nightly.sh` runs database up, price sync, SEC facts refresh, snapshot, then backup. Only a short weekend run has been seen (requested 2, backup OK) [owner-reported log]. The facts refresh and snapshot steps have not run live. No full weekday pass yet.
- This session (2026-12-05 to 06) added a test database and a large test suite, fixed eight bugs test first, and fixed the backup identity problem. Details: `CHANGELOG.md` 2026-12-06. Unit tests 972, integration tests 123, both passed 2026-12-06 [verified].
- Backup incident: four backups from 2026-12-05 (stamps 195304, 195658, 195720, 200005) held a stale empty database. The owner deleted them on 2026-12-06 [owner-reported; folder checked]. Kept: 162108, 194904, 231410, 233110. Docker Desktop's WSL integration is now off [owner-reported]. `backup-db.sh` now refuses on an identity mismatch.
- The code and tests are committed in `15059f3` on branch `ci/test-updates` (not merged to main). The end-of-session doc changes are not committed yet. The senior-developer review of that commit found no blocker (approve with nits, 2026-12-06).
- Nothing past scoring is built. Screener, auth, SnapTrade, backtests, and AWS have not started.

## Standing rules from the owner

- Write all code test first. Every test must be falsifiable. A bug claim needs a failing test.
- Do not commit. The owner commits after a senior-developer review and `/pre-commit-check`.

## Next work, in order

1. **Commit the docs** (README, handoff, CHANGELOG, known issues, decisions), then open the pull request from `ci/test-updates` to main.
2. **Fix the remaining review follow-ups, test first** (issues 43 and 45): the test-database guard's same-server check rarely has a production URL to compare; the backup guard cannot see two stale engines. Issues 42 and 44 are fixed.
3. **Check the first weekday nights of the nightly job.**
   - Read the `RESULT:` line and the `Done.` line. A full pass takes about 10.3 hours.
   - The backup step now fails loudly if the Docker engines differ.
   - Confirm the PC stayed awake (no gaps in `price_request_log`) [unchecked: sleep settings].
   - After 3 or more nights, read `price_revisions` (expect 0). Check AES is flagged as likely delisted.
   - Add the nightly split sanity warning (roadmap).
4. **Check the SEC facts refresh and daily snapshot** (`ingest facts --all --max-age-days=7`). After the first weekday night, `db-counts.ts` should show a new as-of date with 500 rows. Check the `Done: N ok, M failed` line.
5. **Session 3b: valuation scoring.** Ask `investment-expert` first (R8).
6. **Decide on `no_dilution`** (issue 33). Fix share unit scale errors first (issue 29).
7. **Owner decisions pending:** `toSplitFraction` tolerance (issue 37); SIC 6xxx routing (issue 38).
8. **Read Tiingo's full terms** before any multi-user step.

## Constraints for the nightly sync

- 48 requests per hour, 950 per day. Resumable. SPY first; symbols at SPY's newest bar are skipped.
- Stops on a 429, a 401 or 403, 5 errors in a row, or SPY over the monthly cap (`BENCHMARK_OVER_BUDGET`).
- Refuses to start in the first 3 hours of a UTC month. The cap is 500 symbols per UTC month.

## Open items

- Data gaps: issues 13, 24, 26. Share scale errors: 29. CRWD tag mix: 30. 11 companies keep a share step (32).
- New, unfixed: issues 37 to 41 (split fraction tolerance, SIC routing, no response validation or Zod, dry run message, redundant line).
- Financials and real estate have no scoring model. `universe_members.added_on` is null.
- CLX and FERG show STALE_SERIES (issue 14).

## Check first next session

- Read the end of the last nightly log: `RESULT:`, `Done.`, and any `Stopping the run`, `HTTP 4` or `parse failed` lines.
- Run `scripts/db-counts.ts` (read-only role). Expect `price_revisions` 0.
- Confirm Docker Desktop's WSL integration is still off (`ls -l /var/run/docker.sock` should show the native dockerd).
- Run `pnpm verify`.
