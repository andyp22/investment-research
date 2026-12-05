# Handoff

Last updated: 2026-12-05. Rewrite this file at the end of every session.
Keep it under 60 lines. Finished items move to the changelog.

## State

- Session 2 is finished. Prices and corporate actions are stored. [owner-verified runs]
- `price_daily` holds raw daily bars from 2010 for 495 symbols (493, plus SPY and AAPL). [verified]
- 0 raw close revisions seen so far. The gaps were 1 to 2 days. [verified]
- `corporate_actions` holds 166 splits, dividends and 64 `review` rows (40 odd split factors, 24 large dividends). [verified]
- December symbol count at Tiingo: 495 of 500. [verified]
- `getRecordsAsOfSplitAdjusted` gives split-adjusted share counts. No scorer uses it. [verified on AAPL and HWM; audit of 114 companies]
- Session 3a is finished. `analysis_snapshots` holds the first `fundamentals-2` write: 500 rows, 301 candidates. [owner-reported]
- The nightly price sync is not scheduled. Manual passes on 2026-12-04 and 2026-12-05 finished with no errors and 0 revisions. 494 of 495 symbols are current to 2026-12-04. AES stops at 2026-12-02 (likely delisted after an acquisition due to close that day [inferred]). [owner-reported]
- The data-based skip rule is built. Vitest and tsc pass. A real run requested 2 and skipped 493 as current. [owner-verified] The CLI has `--force`; `--skip-hours` is removed.
- Nothing past scoring is built. Screener, auth, SnapTrade, backtests, and AWS have not started.

## What the price data is

- Raw close as traded. Stored `adj_close` is stale on old rows. Never use it for old rows.
- `review` rows never change share counts. They hold a numeric `amount` (known issue 31).
- Raw closes drop at spin-offs and large dividends. Momentum and returns must use the `review` amounts.

## What the score is

- It is a fundamentals-only quality filter. Safety gates first. Then Piotroski share and sector-percentile trends, equal weight.
- It is not a valuation. Its parameters are unvalidated. Forward-test the stored snapshots before you rely on them.
- A past as-of date uses today's sectors and universe. Results look better than real life.
- Re-running the same date and version overwrites that day's rows.
- Bump `FUNDAMENTALS_METHODOLOGY_VERSION` when any rule changes.

## Next work, in order

1. **Schedule the nightly price sync.**
   - Late evening Eastern. About 10.3 hours.
   - After 3 or more nights, read `price_revisions` (expect 0).
   - The owner has not yet confirmed the 5 day and 7 day delisting parameters (`decisions.md`). Ask once.
   - Choose the scheduler: Windows Task Scheduler under WSL, cron in WSL, or a Node loop. Ask which one the owner runs. WSL stops when the PC sleeps.
   - Log each run to a file. Keep the `Done.` line, `Stopping the run`, `HTTP 4` and `parse failed` lines.
   - The job exits with code 1 when it stops early. Use that for an alert.
   - Bar timing: SPY's 2026-12-04 bar existed at 5:15 pm ET and was unchanged at 6 pm and 7 pm. Every other symbol fetched from about 6:35 pm ET had it. Start the pass at 7 pm ET. It ends near 5:20 am ET.
   - After each pass, list the likely delisted symbols (the job logs them) and symbols behind SPY.
   - Add the nightly split sanity warning (roadmap).
2. **Scheduled daily snapshot run.** The forward test needs dated rows. The script is ready. A runner is missing.
3. **Session 3b: valuation scoring.** Ask `investment-expert` first (R8). Then combine with the fundamentals filter.
4. **Decide on `no_dilution`** (known issue 33). Fix share unit scale errors first (known issue 29).
5. **Read Tiingo's full terms** before any multi-user step.

## Can start now

- Auth for a single user.
- The daily snapshot runner and the nightly price runner.

## Constraints for the nightly sync

- It sends 48 requests per hour and 950 per day. A full pass is about 10.3 hours.
- It is resumable. The job fetches SPY first and skips symbols that already have SPY's newest bar (see `decisions.md`).
- It stops on a 429, a 401 or 403, or after 5 errors in a row.
- Do not start it in the first 3 hours of a UTC month.
- The cap is 500 symbols per calendar month (UTC). The count resets on the 1st.

## Open items

- Data gaps: issues 13, 24, and 26. Unit scale errors in share counts: issue 29. CRWD tag mix: issue 30.
- 11 companies still show a share step after adjustment (issue 32). Real mergers explain most.
- Financials and real estate have no scoring model.
- `universe_members.added_on` is still null.
- CLX and FERG show STALE_SERIES. Issue 14 explains why.

## Check first next session

- Read the end of the last nightly log: the `Done.` line and any `Stopping the run`, `HTTP 4` or `parse failed` lines.
- Run `SELECT count(*) FROM price_revisions;`.
- Run the stale list query (in `investigations/price-backfill-2026-12-03.md`), with the newest SPY bar as the date. Only AES should remain.
- Check whether AES is now reported as likely delisted.
- Confirm the snapshot row count and candidate count in the database (R10).
- Run `pnpm vitest run` and `pnpm tsc --noEmit`.
