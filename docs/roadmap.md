# Roadmap

Plan for upcoming work. Attach this file when planning or starting a session. Status of finished work lives in `CONTEXT.md` and `changelog.md`.

## Suggested sessions (one chat each)

1. **DONE:** As-of extractor refactor, price-source spike (1b), universe-wide as-of report (1c).
2. **Price and corporate-action ingestion.** Next up. See the requirements below.
3. **Scoring pipeline.**
   - 3a. Fundamentals only: **DONE 2026-12-01**, apart from verifying the first stored snapshot.
   - 3b. Valuation, momentum inputs and snapshots. Needs prices.
4. Entry-trigger signals: momentum vs SPY, trend, volume, earnings-date flag.
5. UI: ranked candidates table, company detail page, positions. Define the typed interface first and use fixtures if built early.
6. Auth (single user). Can start now.
7. SnapTrade and Fidelity sync, exit-rule alerts.
8. Forward-test tracking and backtests.
9. AWS deployment: Docker, RDS, scheduled jobs.

## What can start before session 2

- Auth (session 6).
- A scheduled daily snapshot runner. The script is ready; it needs a runner (EventBridge later on AWS).
- Smaller open items in `known-issues.md`.

## What waits for session 2

- Valuation scoring, entry signals, split adjustment, backtests.
- Schema changes to `price_daily` and `corporate_actions`, plus a `price_fetch_state` table.
- SnapTrade and AWS are not blocked, but have little payoff before scoring works.

## Session 2 requirements

Attach: `CONTEXT.md`, this file, `architecture.md`, `investigations/price-spike.md`, `src/lib/db/schema.ts`, `src/lib/ingest/facts.ts`, `src/lib/sec/asof.ts`.

**Build:**

- A throttled, resumable Tiingo client. Limit: 50 requests/hour, one request per ticker. Run the job overnight, late in the evening Eastern.
- Use `selectPriceUniverse` to choose symbols.
- A `price_fetch_state` table that counts every symbol fetched in the calendar month, including removed members.
- Finish split adjustment through the `adjustShares` hook in `asof.ts`.
- Revision monitoring: re-pull the last 5 trading days each run and compare with stored raw closes. Log counts and dates.
- Log when each day's bar first appears.

**Ingest rules (from the spike):**

- Compare split factors with a relative tolerance (1e-4). Store a clean numerator and denominator. Tiingo returns rounded factors (AAPL 2014 returned 7.000007).
- Treat a dividend of 20% or more of the prior raw close as a share distribution booked as cash (GOOGL 2014-04-03). Record it as a split-like event with ratio = prior close / new close. Round to a simple fraction if within about 5%. Otherwise quarantine it for review. Keep these out of dividend features and log every event. The 20% and 5% thresholds are the author's choices, tested on one event only.
- Keep the missed-split scan: list any one-day raw move of -45% or +80% with no recorded split for review.
- Store raw close and adjClose as given. Compute adjustments from `corporate_actions`.
- If reruns show revised raw closes (none seen so far), re-pull the last few trading days on each run. Revisions on dates older than a few days reopen the price-source decision: try versioned price history, or Twelve Data as the first fallback.

**Design constraints:**

1. The universe is 500 S&P 500 companies plus SPY. The selection rule keeps this under the 500-symbol cap.
2. One full pass takes about 10 hours at 50 requests/hour. This applies to the backfill and to each daily refresh.
3. No all-tickers latest-EOD endpoint was found `[unchecked in Tiingo's own docs]`. Plan on one request per ticker.
4. Ticker format: Tiingo uses `BRK-B`. `companies.ticker` already stores the dash form.
5. Full backfill bandwidth: about 269 MB for 503 symbols (decoded CSV). Tiingo's counting of compressed transfers is unknown.
6. Internal use only. The "multiple users" upgrade may need a redistribution license. Read Tiingo's full terms first.

## Upgrades after the Minimum Viable Product

1. Decision performance tracking
2. Decision performance improvement
3. Multiple users
4. Optional paid data sources
5. Risk metrics
6. International stocks
7. Personal financial tracking and goals with planning
