# Price backfill and corporate action checks (session 2)

Evidence archive. Conclusions are in `decisions.md` and `known-issues.md`. Numbers are script and SQL output from the owner's runs on 2026-12-02 to 2026-12-03. Readings marked `[inferred]` come from memory of the events and were not checked.

## Backfill

- `scripts/price-sync.ts --run`: 493 requested, 493 saved, 1,961,202 new bars. No HTTP error, parse failure or revision warning was reported.
- December count at Tiingo: 495 of 500 (493 plus the two test symbols SPY and AAPL).
- Refetch of 8 symbols with `--backfill` (ABT, GOOGL, HPQ, HWM, JCI, KDP, MDLZ, WY): 4,256 bars each, 0 revisions.
- Rerun of SPY and AAPL with `--skip-hours=0`: 10 bars each, 0 new, 0 revisions.
- After the refetch: 166 `split` rows, 64 `review` rows, 0 `review` rows without an amount, 0 `price_revisions`.

## Review rows

| Group                       | Rows | Meaning                                                                                                                                                                    |
| --------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNRECOGNISED_SPLIT_FACTOR` | 40   | Price factors such as 1.025 or 1.272. Many dates match spin-offs: IBM 2021-11-04, GE 2023-01-04 and 2024-04-02, MRK 2021-06-03, IP 2021-10-01. `[inferred]`                |
| `LARGE_DIVIDEND`            | 24   | 16 from the first run and 8 re-created from the old share distribution events. A mix of special dividends (GEN 2020, GNRC 2012) and spin-offs booked as cash. `[inferred]` |

## The 8 old share distribution events

The old rule (dividend of 20% or more of the prior close, price ratio near a simple fraction) promoted these to splits. `scripts/distribution-check.ts` compared SEC share counts before and after.

| Ticker | Ex-date    | Price ratio | Shares before | Shares after  | Share ratio | Verdict   | Reading `[inferred]`                                           |
| ------ | ---------- | ----------- | ------------- | ------------- | ----------- | --------- | -------------------------------------------------------------- |
| ABT    | 2013-01-02 | 2.00        | 1,567,389,000 | 1,574,000,000 | 1.00        | Unchanged | Spin-off                                                       |
| GOOGL  | 2014-04-03 | 2.00        | n/a           | n/a           | n/a         | No data   | Real distribution, no SEC share count                          |
| HPQ    | 2015-11-02 | 2.00        | 1,912,000,000 | 1,743,000,000 | 0.91        | Unchanged | Spin-off                                                       |
| HWM    | 2016-11-01 | 1.50        | 1,310,160,141 | 438,519,780   | 0.33        | Unclear   | Spin-off. The drop is the 1-for-3 reverse split of 2016-10-06. |
| JCI    | 2012-10-01 | 2.00        | 479,000,000   | 472,000,000   | 0.99        | Unchanged | Spin-off                                                       |
| KDP    | 2018-07-10 | 5.50        | 182,800,000   | 1,097,600,000 | 6.00        | Confirmed | Merger issuance plus a cash special dividend. A false confirm. |
| MDLZ   | 2012-10-02 | 1.50        | 1,772,000,000 | 1,789,000,000 | 1.01        | Unchanged | Spin-off                                                       |
| WY     | 2010-07-20 | 2.50        | 211,342,000   | 321,096,000   | 1.52        | Unclear   | Mixed stock and cash dividend                                  |

HWM `corporate_actions` before the rule change: a clean 1-for-3 split on 2016-10-06, a wrong 3-for-2 `share_distribution` split on 2016-11-01, a `review` row on 2020-04-01.

## Share adjustment checks (`scripts/split-smoke.ts`, as-of 2021-03-01 for AAPL and HWM)

AAPL, splits 7:1 (2014-06-09) and 4:1 (2020-08-31). Raw to adjusted share counts match on every row:

| Period end | Raw            | Adjusted       |
| ---------- | -------------- | -------------- |
| 2011-09-24 | 929,277,000    | 26,019,756,000 |
| 2012-09-29 | 939,208,000    | 26,297,824,000 |
| 2013-09-28 | 6,294,494,000  | 25,177,976,000 |
| 2014-09-27 | 5,866,161,000  | 23,464,644,000 |
| 2018-09-29 | 4,754,986,000  | 19,019,944,000 |
| 2019-09-28 | 17,772,945,000 | 17,772,945,000 |

HWM, split 1:3 (2016-10-06). The first rule (filing date only) left FY2013 to FY2015 unadjusted. The rule that compares latest and first reported values gives:

| Period end | Raw           | Adjusted       |
| ---------- | ------------- | -------------- |
| 2011-12-31 | 1,064,412,066 | 354,804,022    |
| 2013-12-31 | 1,071,011,162 | 357,003,720.67 |
| 2014-12-31 | 1,216,663,661 | 405,554,553.67 |
| 2015-12-31 | 1,310,160,141 | 436,720,047    |
| 2016-12-31 | 438,519,780   | 438,519,780    |

## Share audit (`scripts/shares-audit.ts`, as-of 2026-12-04, 114 companies with splits)

- At the 2x level (`SHARES_JUMP`): 44 raw series with a jump, 41 fixed, 3 remain (CRWD, PCAR, WSM).
- At the 1.4x level: 58 raw series with a step, 47 fixed, 11 remain.

| Company                  | Steps left                                           | Cause                                                                                                             |
| ------------------------ | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| PCAR                     | 2017-12-31 x1,003,126.78                             | Unit scale error: FY2016 latest value 351.8 instead of 351,800,000 `[verified in sec_facts]`                      |
| WSM                      | 2019-02-03 x0.00, 2020-02-02 x978.73                 | Unit scale error: FY2019 latest value 78,813 `[verified in sec_facts]`                                            |
| CRWD                     | 2020-01-31 x3.12, 2021-01-31 x1.47                   | Tag mix and IPO: 47.4 million common shares against 148 million weighted average `[verified in sec_facts]`        |
| CNC, GPN, OKE, TMUS, WAB | x1.40, x1.90, x1.84, x1.45, x1.98                    | Match mergers: WellCare, TSYS, ONEOK Partners, Sprint, GE Transportation `[inferred]`                             |
| DD                       | 2017-12-31 x1.42, 2018-12-31 x1.45                   | Weighted average around the 2017 merger `[inferred]`. Tiingo has reverse splits 1:3 on 2019-06-03 and 2026-06-24. |
| AMCR                     | 2026-06-30 x1.46                                     | Weighted average around a merger `[inferred]`. Tiingo has a 1:5 reverse split on 2026-01-15.                      |
| CVNA                     | 2023-12-31 x1.99, 2024-12-31 x0.66, 2025-12-31 x1.70 | Unexplained. Tiingo has a 5:1 split on 2026-05-08.                                                                |

## Split sanity check

For all 166 splits: every split has a bar on its ex-date. 162 show a raw price jump within 25% of the split ratio. The other 4 are reverse splits that coincide with another event `[inferred]`:

| Ticker | Date       | Split | Price ratio | Other event                     |
| ------ | ---------- | ----- | ----------- | ------------------------------- |
| HLT    | 2017-01-04 | 1:3   | 0.472       | Spin-offs                       |
| LDOS   | 2013-09-30 | 1:4   | 0.352       | Spin-off                        |
| MSI    | 2011-01-04 | 1:7   | 0.229       | Separation of Motorola Mobility |
| TMUS   | 2013-05-01 | 1:2   | 0.717       | Merger with MetroPCS            |

## Unexplained one-day moves (6)

Adjusted change matches raw change for all six, so no split was missed.

| Ticker | Date       | Raw change               | Reading                                                                  |
| ------ | ---------- | ------------------------ | ------------------------------------------------------------------------ |
| APA    | 2020-03-09 | -53.9%                   | Oil price crash `[inferred]`                                             |
| OXY    | 2020-03-09 | -53.4% (adjusted -50.5%) | Oil price crash; the gap comes from a dividend `[inferred]`              |
| TRGP   | 2020-03-09 | -52.9%                   | Oil price crash `[inferred]`                                             |
| PCG    | 2019-01-14 | -52.4%                   | Bankruptcy news `[inferred]`                                             |
| GL     | 2024-04-11 | -53.1%                   | Short seller report `[inferred]`                                         |
| MRNA   | 2026-08-19 | +177.0%, close 174.38    | Phase 3 melanoma results. Matches news reports (web search, 2026-12-03). |

## First nightly run (2026-12-04, manual) `[owner-reported]`

- Done line: requested 375, saved 375, new bars 374, revisions 0, review rows 0, unexplained moves 0. No `Stopping the run`, `HTTP 4` or `parse failed` line.
- `price_request_log`: 375 requests, all HTTP 200, from 2026-12-04 04:39:56 UTC (11:39 pm ET) to 12:23:27 UTC (7:23 am ET). That is 7.7 hours, 48.4 per hour.
- `price_bar_first_seen`: 374 rows, all dated 2026-12-03. `price_revisions`: 0.
- `price_fetch_state` for 2026-12: 375 symbols fetched last night, 120 not (495 in all). The 120 had fetched less than 18 hours before the start, so the skip rule left them out. They lack the 2026-12-03 bar. Fix: the skip window is now 12 hours (`decisions.md`).
- One of the 375 had no new bar. Query to find it:

```sql
SELECT symbol, last_outcome, rows_stored, newest_bar_date
FROM price_fetch_state
WHERE fetch_month = '2026-12' AND last_attempt_at >= '2026-12-04 04:00+00'
  AND (newest_bar_date IS NULL OR newest_bar_date < '2026-12-03');
```

## SPY bar timing (2026-12-04, Friday)

| Run (ET) | Result                      |
| -------- | --------------------------- |
| 5:15 pm  | 11 bars, 1 new, 0 revisions |
| 6:00 pm  | 10 bars, 0 new, 0 revisions |
| 7:00 pm  | 10 bars, 0 new, 0 revisions |

The day's bar existed at 5:15 pm ET and did not change at 6 pm or 7 pm. `[verified]` for SPY on one day. The market closed at 4:00 pm ET. No earlier run was made, so the earliest availability is unknown.

## Second pass and the skip window failure (2026-12-05) `[owner-reported]`

- Done line: requested 455, saved 455, new bars 566, revisions 0, review rows 0, unexplained moves 0, budget-skipped 0. No `Stopping the run`, `HTTP 4` or `parse failed` line.
- 40 symbols were skipped: SPY (fetched by manual runs) and 39 symbols from OMC to REG. The 39 are the alphabetical tail of the first pass, which ended at 12:23 UTC on 2026-12-04. Their newest bar was 2026-12-03.
- Cause: the 12 hour window. The second pass began about 19 hours after the first, so the tail of the first pass was under 12 hours old. The start time was about 6:35 pm ET `[inferred]`; the log shows the real time. A window must stay below the gap between starts minus the pass length.
- Counts: 455 requested plus 40 skipped makes 495. 455 symbols have the 2026-12-04 bar (454 from the pass, plus SPY). 566 new bars: about 454 Friday bars plus about 112 Thursday bars for symbols the first pass skipped `[inferred]`.
- Rerun of the 39 with `--skip-hours=0`: requested 39, saved 39, new bars 39, revisions 0.
- AES: last bar 2026-12-02. An acquisition by a consortium led by GIP and EQT was due to close that day (company announcement, reported by Finviz). Closing not confirmed `[inferred]`.

Stale list query (bars checked directly, ignoring fetch times):

```sql
SELECT c.ticker, max(p.date) AS newest_bar
FROM price_daily p JOIN companies c ON c.id = p.company_id
GROUP BY c.ticker
HAVING max(p.date) < '2026-12-04'
ORDER BY newest_bar, c.ticker;
```

Result before the rerun: AES (2026-12-02) and the 39 symbols (2026-12-03). After the rerun, only AES should remain.

## Not tested

- Whether the bar appears before 5:15 pm ET, and whether every symbol has it by then (only SPY tested on 2026-12-04).
- Raw close revisions over an interval longer than 1 to 2 days.
- Tiingo's full terms of service.
- Whether a wrong vendor split factor whose price ratio happens to match would pass the sanity check.
