# Handoff

Last updated: 2026-12-07. Rewrite this file at the end of every session.
Keep it under 60 lines. Finished items move to the changelog. Design facts live in `architecture.md`; the plan lives in `roadmap.md`.

## State

Results tagged [verified] come from Claude's runs. The owner has not checked them.

- Sessions 2 and 3a are finished. Nothing past scoring is built (no screener, auth, SnapTrade, backtests or AWS).
- Current methodology: `fundamentals-4`, 305 candidates in a dry run [verified]. No stored `fundamentals-4` snapshot has been seen yet. The 2026-12-07 7 pm nightly should write the first one.
- Latest checks: 1055 unit tests and 133 integration tests pass; typecheck and lint pass [verified]. `pnpm verify` includes lint.
- Closed this session: issues 4, 15, 22, 29, 38, 39, 40, 41, 46 to 50, and parts of 26 (VRSN) and 27 (`added_on`). Opened: 51 and 52. One-letter names were also cleaned up. Details: `CHANGELOG.md`.
- Nightly job (Windows Task Scheduler `InvestmentNightly`, 7 pm local, `scripts/nightly.sh`): the 2026-12-06 (Sunday) run completed every step: facts 500 ok, 0 failed; 500 `fundamentals-2` snapshot rows; `RESULT: OK` [verified]. No full weekday price pass yet.
- Prices: `price_revisions` is 0 [verified]. AES is not yet flagged as likely delisted; the flag needs 5 or more days behind SPY (issue 36).
- Git: branch `ci/known-issues-first-pass`. Latest commits seen in `git log`: e6f2bc9, ed49413, fcd02dc, c406d0a, e66eac3, 670ee51, 10b7925, f811b4d (issue 50). The pull request to main is open [owner-reported]; whether it includes the newest commits is [unchecked] (`gh` is not installed).
- Docker Desktop's WSL integration must stay off [owner-reported off]. `backup-db.sh` refuses on a database identity mismatch.

## Standing rules from the owner

- Write all code test first. Every test must be falsifiable. A bug claim needs a failing test.
- Do not commit. The owner commits after a senior-developer review and `/pre-commit-check`.

## Next work, in order

1. **Commit** (owner): these docs. Then check that the pull request has the newest commits.
2. **Check the nightly log** `data/price-sync-2026-12-07.log`:
   - `RESULT:` and `Done.` lines (price pass and facts refresh). A full price pass takes about 10.3 hours.
   - The first `fundamentals-4` snapshot (500 rows).
   - No "gave no rows" failures (the issue 50 check).
   - The PC stayed awake (no gaps in `price_request_log`) [unchecked: sleep settings].
3. **After 3 or more weekday nights:** check `price_revisions` (expect 0) and that AES is flagged. Then run `pnpm refresh:sp500`.
4. **Start session 3b** (owner's choice), tests first: the cover-page share count extractor field.
   - Tests: multi-class sums, split adjustment, as-of filing date, cross-check against `sharesOutstanding`.
   - Add any `dei` tag to `src/lib/sec/schemas.ts`.
   - `sharesOutstanding` can now be null (MCD FY2023-2025, COP FY2016-2019). Read issue 52 before the cross-check.
5. **Then the rest of 3b** (`valuation-1`), **then 3c** (forward-test log). See `roadmap.md` and `decisions.md`, section "Valuation and validation".

Not tied to a session: the nightly split sanity warning (`roadmap.md`).

Owner's task: read Tiingo's full terms before any multi-user step.

## Constraints for the nightly sync

- 48 requests per hour, 950 per day. Resumable. SPY first; symbols at SPY's newest bar are skipped.
- Stops on a 429, a 401 or 403, 5 errors in a row, or SPY over the monthly cap (`BENCHMARK_OVER_BUDGET`).
- Refuses to start in the first 3 hours of a UTC month. The cap is 500 symbols per UTC month.

## Open items

- Data gaps: issues 13, 14 (CLX, FERG, SKYD are stale), 24, 26. Share data: 30, 32, 52. Debt source can change between years: 51. Split fraction tolerance: 37.
- Financials and real estate have no scoring model. `universe_members.added_on` is not point-in-time membership (issue 27).

## Check first next session

- The nightly log: `RESULT:`, `Done.`, and any `Stopping the run`, `HTTP 4`, `parse failed` or "gave no rows" lines.
- Run `scripts/db-counts.ts` (read-only role).
- Confirm Docker Desktop's WSL integration is still off (`ls -l /var/run/docker.sock` should show the native dockerd).
- Run `git status` and `git log`, then `pnpm verify`.
