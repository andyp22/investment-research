---
paths:
  - "src/lib/ingest/tiingo-*.ts"
  - "src/lib/ingest/request-throttle.ts"
  - "src/lib/ingest/symbol-budget.ts"
  - "src/lib/ingest/corporate-actions.ts"
  - "src/lib/ingest/split-fraction.ts"
  - "src/lib/ingest/price-*.ts"
  - "scripts/price-*.ts"
---

# Price ingestion rules

Evidence: `docs/investigation/price-spike.md`. Requirements: `roadmap.md`, session 2.

## Vendor limits [unchecked beyond the spike]

- Use Tiingo free tier only. Do not use yfinance or any scraper.
- Respect 50 requests per hour and 1,000 per day.
- Respect 500 unique symbols per month.
- Count failed lookups against the symbol budget until proven otherwise.
- Keep use internal. Read Tiingo's full terms before any multi-user work.
- Run the overnight job late in the evening Eastern time.

## Symbol budget

- Choose symbols with `selectPriceUniverse`.
- Record every fetched symbol in `price_fetch_state`.
- Count removed members in the calendar-month total.
- Make the client throttled and resumable. Send one request per ticker.
- Use the dash form of tickers, for example `BRK-B`.

## Storage

- Store raw `close` and `adjClose` as given.
- Compute adjustments from `corporate_actions`.
- Compare split factors with relative tolerance 1e-4.
- Store a clean numerator and denominator for each split.

## Share distributions booked as cash

- Treat a dividend of 20% or more of the prior raw close as a split-like event.
- Set ratio to prior close divided by new close.
- Round the ratio to a simple fraction when it is within about 5%.
- Quarantine the event for review when it is not.
- Keep these events out of dividend features.
- Log every event.
- Note that both thresholds are the author's choices, tested on one event.

## Monitoring

- Scan for one-day raw moves of -45% or +80% with no recorded split.
- List each hit for manual review.
- Re-pull the last 5 trading days on each run.
- Compare them with stored raw closes. Log counts and dates.
- Reopen the price-source decision if older dates show revisions.
- Try versioned history or Twelve Data first.
- Log when each day's bar first appears.

## Split adjustment

- Finish the `adjustShares` hook in `asof.ts`.
- Bump `FUNDAMENTALS_METHODOLOGY_VERSION` when `no_dilution` becomes computable.
- Revisit `toFinRatiosSeries`, which drops `sharesOutstanding` on SHARES_JUMP (issue 2).
