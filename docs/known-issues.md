# Known issues (open only)

Numbers are stable: never renumber. Closed issues are one-line stubs in `CHANGELOG.md`; their detail is in `docs/investigation/`.

Format: **ID. Summary.** Impact. Status. Next action. Evidence link.
Tags: `[verified]` checked in data or code, `[inferred]` reasoned but not checked, `[unchecked]` not looked at.

## A. Data gaps

**9. No-10-K companies: XOM, HONA, VYLR have 0 stored rows.** They have only 10-Q facts and new CIKs `[inferred: new registrants or successor CIKs]`. Impact: unscorable, which is intended. Status: accepted (decision in `decisions.md`). Next: alias-CIK table only if XOM is wanted (check the predecessor CIK on EDGAR first). Evidence: `docs/investigation/as-of-universe-report.md`.

**13. APA and LHX have no revenue under fallback.** APA 7 records (2019 to 2025), LHX 1 (newest, 2026-01-02). Cause unverified; extension tags fit APA at best. Impact: 2 of 402 industrial companies; margin and turnover tests not computable. Status: accepted. Next if it matters: dump the revenue tag facts from saved companyfacts JSON with `jq`; test adding `SegmentReportingEntityConsolidatedRevenue` last in the revenue list in `concepts.ts`, then `ingest facts LHX --force` and a report re-run.

**14. STALE_SERIES on CLX, FERG (and SKYD, not examined).** FERG `[verified]`: fiscal year-end moved from July 31 to December 31; the 153-day transition period (10-KT filed 2026-02-27) fails the 350 to 380 day filter. Clears with the first full-year 10-K (about Feb 2027), which will also show a YEAR_GAP. CLX `[verified]`: SEC companyfacts lacks the FY2026 10-K facts (accession 0000021076-26-000034); the next `ingest facts CLX` stores them once SEC adds them. Impact: not scored, prices still fetched. Next: re-fetch CLX periodically; examine SKYD. A fallback extractor (SEC bulk data) is deferred unless more cases appear.

**15. MISSING_TOTAL_ASSETS on 38 industrial records, one per company.** Which year was not checked (guess: the oldest in the window) `[unchecked]`. Next: query which period ends they fall on.

**16. Short histories: 36 companies have fewer than 10 records; 15 have 5 or fewer.** SKYD 2; FDXF, Q 3; BLK, FERG, GEV, RDDT, SNDK, SOLV, SW 4; BG, CRH, GEHC, TKO, VLTO 5. Some are recent registrants; BLK, BG, SW, CRH may be CIK changes `[unverified]`. FERG's stored CIK 2011641 is the new Ferguson Enterprises; older years are probably under the old CIK `[unchecked]`.

**24. AAPL interest coverage not computable.** `[verified]` no us-gaap interest tag has an annual 10-K fact for FY2024 or later (`InterestExpense` stops at 2023-09-30), so adding tags will not help. Why Apple stopped is unchecked. Impact: interest expense coverage is 82.9% of industrial records, so `interest_coverage` is unchecked for some companies. Status: accepted.

**26. Other data gaps.** Gross profit is null for DAL, AEP, DUK (expected for airlines and utilities; the score reports computable counts). VRSN debt was fixed 2026-12-06 (`SeniorNotes` fallback, used only when above 0 and no long-term debt tag has a value in the window; at as-of 2026-12-06 it changes only VRSN `[verified]`). On older as-of dates it can still be a partial debt figure for a filer with no long-term debt tag in the window (example: PTC FY2018 read as 500M until its 643M `LongTermDebt` was filed), which can pass `debt_to_assets` where the liabilities bound would leave it unchecked. Because the rule looks at the whole window, `numYears` can change a debt value. Matters before any backtest. Total debt covers 87.9% of industrial records. Also GM, GEV, WSM, AES stay unchecked on debt and are excluded by the leverage rule (AES also has no EBIT).

## B. Record-quality checks not built

**10. Mixed filing vintages.** Revenue and tagged GrossProfit come from different filings in 107 of 1,822 industrial records with both (231 of 1,803 at as-of 2022-12-31). Implied margin above 90% or below 0 in 4: DD 2017 and 2018, NI 2018 and 2019. DD FY2018 (margin 0.91) is flagged by no check `[verified in sec_facts]`: DD revenue was restated twice (FY2018: 85,977M in the 2019 filing, 22,594M in the 2020 filing) while GrossProfit exists only in the 2019 filing. Distortion in the other ~103 mismatched records is not measured. Next if needed: derive gross profit from revenue and cost taken from the same filing as the revenue.

**11. NI (NiSource) scope mismatch.** GrossProfit equals total revenue (4,874.6M FY2017) but the fallback revenue tag covers only customer-contract revenue (4,730.2M), so GROSS_PROFIT_EXCEEDS_REVENUE on 2016 to 2019 (4 unusable records today) `[inferred from the numbers]`. Left as is.

**17. Mixed-entity record (VRT FY2018, SPAC predecessor).** The record is usable with revenue 4,286M and net income -314M next to total assets 697M, and every check passes. Cause `[inferred]`: income statement from the FY2020 10-K (Vertiv), balance sheet from the SPAC's own FY2018 10-K. SHARES_JUMP at FY2020 is a merger recapitalization, not a split. Likely affects other SPAC and reverse-merger companies; not measured. Candidate check NOT built: warn when the earliest and latest `firstFiled` among revenue, netIncome and totalAssets are more than about 365 days apart (VRT FY2018: 2019-03-13 vs 2021-03-01). It may also fire on tag switches whose newer tag first appears as a later comparative, so measure it across the universe in `asof-universe-report.ts` before making it a validator.

**21. Derived liabilities can overstate.** Derived (assets minus equity) is within 1% of tagged for 80.0% of 2,469 records and within 5% for 92.6%; largest gaps are positive (pre-IPO redeemable preferred, noncontrolling interests `[inferred]`). Altman X4 carries a caveat when liabilities are derived. Next if needed: derive from the equity tag that includes noncontrolling interests and subtract temporary (mezzanine) equity; needs more tags and a refetch. Evidence: `docs/investigation/as-of-universe-report.md`.

**50. A facts refresh that yields 0 rows counts as fresh.** The shape check (issue 39) cannot catch a renamed `us-gaap` taxonomy or unit key: `factsToRows` returns nothing, `ingestCompanyFacts` records status 200, and the company is not retried until it is stale again `[verified by reading in review]`. Impact: silent stale data if the SEC renames those keys. Status: open. Next: test first, warn or fail on 0 rows for a company that has stored rows.

**51. The debt floor can change a company's debt source between years.** The floor (issue 49) is decided per period, so the leverage test and 3-year trend can compare two different measures. At as-of 2026-12-07: 4 companies in the one-year test (HD, LOW, PNR, SWKS) and 7 in the trend (AVGO, CTAS, KLAC, LOW, MRK, NFLX, ZBH); none flips direction against the pre-floor values, though LOW and KLAC change size `[verified]`. Status: open, accepted for now. Next: re-measure before backtests; options are a window-level rule or a record warning (owner decides).

**52. The share scale filter can be wrong in two untested shapes.** (a) If a quarter or more of a company's share rows are too large (but under 100 billion), or nearly all are in thousands (but at least 1 million), the reference lands on the wrong scale. (b) If a bad first filing is dropped, a split follows it, and the correction repeats the pre-split number, split adjustment is missed. Neither was seen in stored data (year-ends 2009-2025, 2026-12-07). Check before valuation uses `sharesOutstanding`.

## C. Scoring limits and biases

**1. Share-split distortion (adjuster built, not used by scoring).** `getRecordsAsOfSplitAdjusted` puts share counts on a common basis from `corporate_actions`. It detects restatement by comparing the latest and first reported values. Verified on AAPL and HWM, audited on 114 companies (see 32). Impact: Piotroski `no_dilution` is still always not_computable, and no scorer may use `sharesOutstanding` yet. Status: open until the conditions in 33 are met. Next: decide on `no_dilution` (33).

**19. Gates and Altman Z' are unvalidated.** Thresholds are the author's choices. Z' is calibrated on manufacturers. Z' is informational now (see `decisions.md`). Next: forward-test snapshots; review smoke output on companies you know.

**25 (residual). Gate side effects still open.** Negative-EBIT companies with little debt (CRWD, DDOG) still fail `interest_coverage`. A non-manufacturer Z' variant was not examined (recalled from memory as dropping X5; coefficients NOT verified). Evidence: `docs/investigation/gate-peers.md`.

**28. Ranking weaknesses.** Quality signals are binary (a 0.02-point decline counts like a large one; COST failed ROA and margin tests by 0.0014 and 0.0002). Weights and minimums are untested. A past as-of date uses today's sectors and universe (optimistic). Peer groups use the current GICS sector, not point-in-time, and medians depend on who is in the universe at the as-of date. The score has no valuation: it says "sound and improving", not "undervalued". Next: forward-test stored snapshots. Evidence: `docs/investigation/ranking-evaluation.md`.

**5. Survivorship bias.** The universe is today's S&P 500. Next if needed: rebuild history from Wikipedia's changes table.

**3. Small companies untested.** Home Depot was checked in the 1c report; the universe is the S&P 500 only.

## D. Universe and loading

**27 (residual). Loader leftovers.** `universe_members.added_on` is filled (2026-12-06), but it is not point-in-time membership. The 112 financial and real-estate companies have no scoring model (only the industrial route exists). GICS sector and sub-industry are stored on `companies` `[verified in schema.ts]`.

## E. Price feed

**8. Price source open items.** Open: whether the day's bar appears before 5:15 pm ET and whether every symbol has it by then (SPY had Friday's bar at 5:15 pm ET, unchanged at 6 pm and 7 pm; every other symbol fetched from about 6:35 pm ET had it), revisions over a longer interval (0 seen in 5 runs, the latest with 455 symbols and a gap of about 1 day), and Tiingo's full terms. Answered: the month is the calendar month in UTC (owner); a 200 response counts toward the cap, including an empty one; 404, 429 and 401 do not (owner-reported, unchecked at the vendor). Evidence: `docs/investigation/price-spike.md`.

**30. CRWD share series mixes tags.** FY2019 comes from `CommonStockSharesOutstanding` (47.4 million, before the IPO conversion of preferred shares). Later years come from weighted average shares (148 million for FY2020). `CommonStockSharesOutstanding` for 2020-01-31 has the value 0. See also 35.

**31. Raw prices and spin-offs.** Raw closes drop at spin-offs and large dividends with no real loss. 64 `review` rows hold the numeric factor or dividend in `amount`. Momentum (session 4) and forward-test returns (session 8) must use them.

**32. The share audit cannot see every error.** `SHARES_JUMP` fires at 2x. `shares-audit.ts --threshold=1.4` (2026-12-03): 58 raw series with a step, 47 fixed, 11 remain (2026-12-07, after issue 29: 49 fixed, 9 remain; PCAR and WSM are gone). 5 match mergers (CNC, GPN, OKE, TMUS, WAB). 3 were source data issues (PCAR, WSM, CRWD). 3 look like weighted average effects or share structure (AMCR, DD, CVNA). CVNA is unexplained. No evidence of a rule failure. The merger matches are `[inferred]` from memory. A wrong adjustment whose size matches a real step stays invisible.

**33. Turning on `no_dilution` needs five things:** a guard (not computable when `SHARES_JUMP` remains on either record), both records from the same tag, a period-end count tag only (not a weighted average), a `FUNDAMENTALS_METHODOLOGY_VERSION` bump, and owner approval. Owner decided 2026-12-06: wait for the cover-page share count (decisions.md).

**34. Unchecked vendor facts.** Tiingo's counting rules for the 500 symbol cap (owner-reported). Whether the vendor month is UTC (owner-confirmed, not seen in Tiingo's docs). Whether today's bar can appear before the close. Revisions over a longer interval (0 seen so far). Tiingo's full terms of service (not read).

**35. `sharesOutstanding` is sometimes a weighted average.** The tag fallback picks a weighted average tag when the period-end tag is missing (CRWD, DD, AMCR). A weighted average lags a merger or an IPO by a year. Check `provenance.tags` before you use the value as a dilution measure.

**36. Delisted symbols stay in the price queue.** AES: last bar 2026-12-02. An acquisition by a consortium led by GIP and EQT was due to close on 2026-12-02 (company announcement, reported by Finviz). Closing not confirmed `[inferred]`. The job fetches AES every night. This costs one request per night and no symbol budget. Impact: a permanent stale series. Fix built 2026-12-05, vitest and tsc pass `[owner-verified]`. A live run showed `likely delisted 0` because the flag lags one run `[owner-reported]`. Expect AES to be flagged on a later run `[inferred]`: the job flags a symbol that fetched fine but stays 5 or more days behind SPY, leaves it out of the queue, and retries it every 7 days. The flag lags the live target by one run. Run `pnpm refresh:sp500` after Wikipedia lists the removal.

**37. `toSplitFraction` accepts a meaningless fraction for a big odd factor.** 200.04 becomes 3401-for-17. Above about 50 the 1e-4 tolerance is wider than the gap between fractions with denominators up to 20 `[verified: a test records it as a known weakness]`. Impact: a wrong split row for rare large odd factors. Status: open. Owner 2026-12-06: leave open. Next: none; revisit if a large odd split factor appears.

## Closed (stubs; see `CHANGELOG.md`)

2, 4, 6, 7, 12, 18 (large dividends are `review` rows, 2026-12-03), 20, 22 (cross-check; historic as-of date 2026-12-06), 23, 25 (decisions), 27 (CSV header fix), 29 (2026-12-07; limits in 52), 38, 39, 40, 41, 42, 43, 44, 45, 46, 47 and 48 (2026-12-06), 49 (2026-12-07; a filer with none of the three floor tags can still understate debt).
