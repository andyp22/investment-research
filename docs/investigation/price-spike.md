# Price-source spike (session 1b) and price universe selection

Evidence archive. Decision: Tiingo free tier, chosen 2026-11-25. Session 2 is done; see `architecture.md` and `price-backfill-2026-12-03.md`.

## Why Tiingo

The daily endpoint returns raw close, adjusted close, `divCash` (non-zero on the ex-date) and `splitFactor` (not 1 on the ex-date) in one call, with long history.

## Limits and terms (checked 2026-11-22 from web pages)

- Free plan: 50 requests/hour, 1,000/day, 1 GB bandwidth/month, internal use only (Tiingo's product pages).
- 500 unique symbols/month: confirmed on the pricing page by the owner (2026-11-24). Owner decisions 2026-12-02: the month is the calendar month in UTC. A 200 response counts, including an empty one. 404, 429 and 401 do not (owner-reported, unchecked at the vendor).
- Paid Power plan: $30/month on Tiingo's product pages (an older review said $10). Not an option for now.
- Tiingo's full terms of service: `[not read]`.
- Rejected on stated limits: Massive/Polygon free (2 years of history), Marketstack free (100 requests/month, 12 months).
- Not checked at the vendor: Twelve Data (third-party list says 800/day, 8/min; backup candidate), Alpha Vantage (25/day), yfinance (unofficial, ban risk, conflicts with the "never scrape" rule).

## Running the spike

`pnpm tsx --env-file=.env.local scripts/price-spike.ts` (13 requests per run). Run it again a few days later to test for revised raw closes, and at different times of day to learn when the day's bar appears.

Pass criteria used:

- Every expected split passes (date and factor).
- Raw close jumps at each split and adjClose is smooth.
- At most 3 missing trading days per ticker versus SPY.
- The two AAPL known closes match (from memory; confirm any WARN against a second source first).
- `BRK-B` resolves.
- A rerun a few days later shows zero revised raw closes.

## Results

Run 1 (2026-11-23; 13 tickers; vendor data, spot-checked only against memory and known corporate actions):

- All 11 expected splits present with the right date and factor. Factors are rounded (AAPL 2014 returned 7.000007).
- Raw close jumps at every split and adjClose is smooth. No missing trading days versus SPY. BRK-B resolves. The newest bar was the prior trading day.
- Real splits not on the list also appeared: KO 2012-08-13 (2:1) and BRK-B 2010-01-21 (50:1). Both are now on the expected list (13 expected splits).
- GOOGL 2014-04-03 (class C share distribution): booked as a $567.97 cash dividend with splitFactor 1. adjClose is smooth and gives the right total return (+0.39% that day), but raw `divCash` shows a ~50% dividend and the share-count doubling is not recorded as a split (known issue 18, closed 2026-12-03: such events are now `review` rows).
- Bandwidth: 126 bytes/row, about 269 MB for 503 symbols. Pacing: about 10.1 hours per full pass at 50 requests/hour.
- Run 1 reported one FAIL (AAPL 2014 factor 7.000007 vs 7). That was a too-tight tolerance in the check; fixed (relative 1e-4).
- Reruns after the fix: PASS 91, WARN 1, FAIL 0, INFO 26. Interval since run 1: 2 days. The only WARN is GOOGL 2014-04-03 (large-dividends).
- Since then: 0 raw close revisions on the backfill refetch of 8 symbols and a rerun of 2 (gaps of 1 to 2 days).
- First nightly run (2026-12-04 from 04:39 UTC): finished, 375 requests, 374 new bars, 0 revisions. SPY's 2026-12-04 bar existed at 5:15 pm ET and stayed unchanged at 6 pm and 7 pm.
- Second pass (2026-12-05): 455 symbols, 0 revisions, gap of about 1 day. A rerun of 39 symbols: 0 revisions. Every symbol fetched from about 6:35 pm ET had the 2026-12-04 bar, except AES (delisting likely).
- STILL NOT TESTED: whether the day's bar appears before 5:15 pm ET and whether every symbol has it by then (only SPY tested), revisions over a longer interval, whether an all-tickers EOD endpoint exists, Power plan limits.

## Price universe selection (built; wired to the fetch job 2026-12-03)

Goal: stay under 500 unique symbols/month with no manual lists. Rules are in `decisions.md`.

First run on real data (2026-11-25, `scripts/price-universe.ts`): 500 members, 495 symbols selected including SPY (capacity 495).

- Dropped 6: NO_RECORDS HONA, VYLR, XOM; TOO_FEW_USABLE FDXF (2 records), Q (2), SKYD (1).
- No OVER_BUDGET drops; the budget guard was idle.
- Alerts (kept): CLX, FERG (STALE_SERIES). Explained in known issue 14.
- Input data: `data/asof-report.json` (as-of 2026-11-23): 3 members with no records, 0 unusable under fallback (EW, FTV, TMO, KEYS are unusable under strict only).

Done in session 2: `price_fetch_state` counts every symbol fetched in the calendar month, including removed members, and `price-job.ts` lowers the capacity for them. `scripts/price-universe.ts` still cannot see them (it reads no fetch state).

Full backfill 2026-12-03: 493 symbols plus SPY and AAPL from 2010-01-01, 0 revisions, 166 splits, 64 review rows. See `price-backfill-2026-12-03.md`.
