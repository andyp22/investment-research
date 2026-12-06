# Handoff

Last updated: 2026-12-05. Rewrite this file at the end of every session.
Keep it under 60 lines. Finished items move to the changelog. Design facts live in `architecture.md`; the plan lives in `roadmap.md`.

## State

- Session 2 is finished. Prices and corporate actions are stored. [owner-verified runs]
- `price_daily` holds raw daily bars from 2010 for 495 symbols (493, plus SPY and AAPL). [verified]
- 0 raw close revisions seen so far. The gaps were 1 to 2 days. [verified]
- `corporate_actions` holds 166 splits, dividends and 64 `review` rows (40 odd split factors, 24 large dividends). [verified]
- December symbol count at Tiingo: 495 of 500. [verified]
- `getRecordsAsOfSplitAdjusted` gives split-adjusted share counts. No scorer uses it. [verified on AAPL and HWM; audit of 114 companies]
- Session 3a is finished. `analysis_snapshots` holds the first `fundamentals-2` write: 500 rows for 2026-12-01, 301 with an overall score. [verified 2026-12-05]
- The nightly job is scheduled in Windows Task Scheduler (task `InvestmentNightly`, daily 7 pm local time). It runs `scripts/nightly.sh`: database up, price sync, then `db:backup`, logged to `data/price-sync-DATE.log`. First live run on Saturday 2026-12-05: requested 2, new bars 0, skipped 493, likely delisted 0, backup OK. [owner-reported log] No full weekday pass has run yet. 494 of 495 symbols are current to 2026-12-04. AES stops at 2026-12-02 (likely delisted after an acquisition [inferred]).
- The data-based skip rule is built. Vitest and tsc pass. A real run requested 2 and skipped 493 as current. [owner-verified] The CLI has `--force`; `--skip-hours` is removed.
- Nothing past scoring is built. Screener, auth, SnapTrade, backtests, and AWS have not started.

## Next work, in order

1. **Check the first weekday nights of the nightly job.**
   - Read the `RESULT:` line and the `Done.` line in the log. A full pass takes about 10.3 hours and ends near 5:20 am ET.
   - Confirm the PC stayed awake (no gaps in `price_request_log`) [unchecked: sleep settings].
   - After 3 or more nights, read `price_revisions` with `scripts/db-counts.ts` (expect 0).
   - AES should be flagged as likely delisted once it is 5 days behind SPY (the flag lags one run).
   - After each pass, list likely delisted symbols and symbols behind SPY.
   - Add the nightly split sanity warning (roadmap).
2. **The SEC facts refresh and the daily snapshot run after the price sync in `nightly.sh`** (added 2026-12-05, not yet run live). It writes `fundamentals-2` rows dated with the Eastern date the run started.
   - After the first weekday night, `db-counts.ts` should show a new as-of date with 500 rows.
   - The facts refresh runs `ingest facts --all --max-age-days=7`. It refreshes each company about weekly, and retries failures the next night. The first run refreshes all 500 (last full fetch 2026-11-23). Check its `Done: N ok, M failed` line.
3. **Session 3b: valuation scoring.** Ask `investment-expert` first (R8). Then combine with the fundamentals filter.
4. **Decide on `no_dilution`** (known issue 33). Fix share unit scale errors first (known issue 29).
5. **Read Tiingo's full terms** before any multi-user step.

## Constraints for the nightly sync

- It sends 48 requests per hour and 950 per day. A full pass is about 10.3 hours.
- It is resumable. The job fetches SPY first and skips symbols that already have SPY's newest bar (see `decisions.md`).
- It stops on a 429, a 401 or 403, or after 5 errors in a row.
- The job refuses to start in the first 3 hours of a UTC month. `nightly.sh` waits until 03:00 UTC in that case.
- The cap is 500 symbols per calendar month (UTC). The count resets on the 1st.

## Open items

- Data gaps: issues 13, 24, and 26. Unit scale errors in share counts: issue 29. CRWD tag mix: issue 30.
- 11 companies still show a share step after adjustment (issue 32). Real mergers explain most.
- Financials and real estate have no scoring model.
- `universe_members.added_on` is still null.
- CLX and FERG show STALE_SERIES. Issue 14 explains why.

## Check first next session

- Read the end of the last nightly log: the `RESULT:` line, the `Done.` line, and any `Stopping the run`, `HTTP 4` or `parse failed` lines.
- Run `scripts/db-counts.ts` (read-only role). Expect `price_revisions` 0 and the snapshot rows to match the 2026-12-05 counts.
- Run the stale list query (in `docs/investigation/price-backfill-2026-12-03.md`), with the newest SPY bar as the date. Only AES should remain.
- Check whether AES is now reported as likely delisted.
- Run `pnpm verify`.
