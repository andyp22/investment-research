# Known issues (open only)

Numbers are stable: never renumber. Closed issues are one-line stubs in `changelog.md`; their detail is in `investigations/`.

Format: **ID. Summary.** Impact. Status. Next action. Evidence link.
Tags: `[verified]` checked in data or code, `[inferred]` reasoned but not checked, `[unchecked]` not looked at.

## A. Data gaps

**9. No-10-K companies: XOM, HONA, VYLR have 0 stored rows.** They have only 10-Q facts and new CIKs `[inferred: new registrants or successor CIKs]`. Impact: unscorable, which is intended. Status: accepted (decision in `decisions.md`). Next: alias-CIK table only if XOM is wanted (check the predecessor CIK on EDGAR first). Evidence: `investigations/as-of-universe-report-1c.md`.

**13. APA and LHX have no revenue under fallback.** APA 7 records (2019 to 2025), LHX 1 (newest, 2026-01-02). Cause unverified; extension tags fit APA at best. Impact: 2 of 402 industrial companies; margin and turnover tests not computable. Status: accepted. Next if it matters: dump the revenue tag facts from saved companyfacts JSON with `jq`; test adding `SegmentReportingEntityConsolidatedRevenue` last in the revenue list in `concepts.ts`, then `ingest facts LHX --force` and a report re-run.

**14. STALE_SERIES on CLX, FERG (and SKYD, not examined).** FERG `[verified]`: fiscal year-end moved from July 31 to December 31; the 153-day transition period (10-KT filed 2026-02-27) fails the 350 to 380 day filter. Clears with the first full-year 10-K (about Feb 2027), which will also show a YEAR_GAP. CLX `[verified]`: SEC companyfacts lacks the FY2026 10-K facts (accession 0000021076-26-000034); the next `ingest facts CLX` stores them once SEC adds them. Impact: not scored, prices still fetched. Next: re-fetch CLX periodically; examine SKYD. A fallback extractor (SEC bulk data) is deferred unless more cases appear.

**15. MISSING_TOTAL_ASSETS on 38 industrial records, one per company.** Which year was not checked (guess: the oldest in the window) `[unchecked]`. Next: query which period ends they fall on.

**16. Short histories: 36 companies have fewer than 10 records; 15 have 5 or fewer.** SKYD 2; FDXF, Q 3; BLK, FERG, GEV, RDDT, SNDK, SOLV, SW 4; BG, CRH, GEHC, TKO, VLTO 5. Some are recent registrants; BLK, BG, SW, CRH may be CIK changes `[unverified]`. FERG's stored CIK 2011641 is the new Ferguson Enterprises; older years are probably under the old CIK `[unchecked]`.

**24. AAPL interest coverage not computable.** `[verified]` no us-gaap interest tag has an annual 10-K fact for FY2024 or later (`InterestExpense` stops at 2023-09-30), so adding tags will not help. Why Apple stopped is unchecked. Impact: interest expense coverage is 82.9% of industrial records, so `interest_coverage` is unchecked for some companies. Status: accepted.

**26. Other data gaps.** Gross profit is null for DAL, AEP, DUK (expected for airlines and utilities; the score reports computable counts). VRSN has interest expense (77M) but null `totalDebt`, so `debt_to_assets` and `leverage_trend` are not computable: likely a debt tag-mapping gap. Total debt covers 87.9% of industrial records. Next: `sec-inspect.ts VRSN --tags='Debt|Notes|Borrowings'`. Also GM, GEV, WSM, AES stay unchecked on debt and are excluded by the leverage rule (AES also has no EBIT).

## B. Record-quality checks not built

**10. Mixed filing vintages.** Revenue and tagged GrossProfit come from different filings in 107 of 1,822 industrial records with both (231 of 1,803 at as-of 2022-12-31). Implied margin above 90% or below 0 in 4: DD 2017 and 2018, NI 2018 and 2019. DD FY2018 (margin 0.91) is flagged by no check `[verified in sec_facts]`: DD revenue was restated twice (FY2018: 85,977M in the 2019 filing, 22,594M in the 2020 filing) while GrossProfit exists only in the 2019 filing. Distortion in the other ~103 mismatched records is not measured. Next if needed: derive gross profit from revenue and cost taken from the same filing as the revenue.

**11. NI (NiSource) scope mismatch.** GrossProfit equals total revenue (4,874.6M FY2017) but the fallback revenue tag covers only customer-contract revenue (4,730.2M), so GROSS_PROFIT_EXCEEDS_REVENUE on 2016 to 2019 (4 unusable records today) `[inferred from the numbers]`. Left as is.

**17. Mixed-entity record (VRT FY2018, SPAC predecessor).** The record is usable with revenue 4,286M and net income -314M next to total assets 697M, and every check passes. Cause `[inferred]`: income statement from the FY2020 10-K (Vertiv), balance sheet from the SPAC's own FY2018 10-K. SHARES_JUMP at FY2020 is a merger recapitalization, not a split. Likely affects other SPAC and reverse-merger companies; not measured. Candidate check NOT built: warn when the earliest and latest `firstFiled` among revenue, netIncome and totalAssets are more than about 365 days apart (VRT FY2018: 2019-03-13 vs 2021-03-01). It may also fire on tag switches whose newer tag first appears as a later comparative, so measure it across the universe in `asof-universe-report.ts` before making it a validator.

**21. Derived liabilities can overstate.** Derived (assets minus equity) is within 1% of tagged for 80.0% of 2,469 records and within 5% for 92.6%; largest gaps are positive (pre-IPO redeemable preferred, noncontrolling interests `[inferred]`). Altman X4 carries a caveat when liabilities are derived. Next if needed: derive from the equity tag that includes noncontrolling interests and subtract temporary (mezzanine) equity; needs more tags and a refetch. Evidence: `investigations/as-of-universe-report.md`.

## C. Scoring limits and biases

**1. Share-split distortion.** Older years are not restated (Apple FY2019 shows 17,773M vs FY2018 4,755M after the 2020 4-for-1 split). SHARES_JUMP warns; `adjustShares` in `asof.ts` is a no-op until `corporate_actions` exists. Impact: Piotroski `no_dilution` is always not_computable; do not feed `sharesOutstanding` to scorers. Blocked by session 2. Next: plug `corporate_actions` into `adjustShares`.

**19. Gates and Altman Z' are unvalidated.** Thresholds are the author's choices. Z' is calibrated on manufacturers. Z' is informational now (see `decisions.md`). Next: forward-test snapshots; review smoke output on companies you know.

**25 (residual). Gate side effects still open.** Negative-EBIT companies with little debt (CRWD, DDOG) still fail `interest_coverage`. A non-manufacturer Z' variant was not examined (recalled from memory as dropping X5; coefficients NOT verified). Evidence: `investigations/gate-peers.md`.

**28. Ranking weaknesses.** Quality signals are binary (a 0.02-point decline counts like a large one; COST failed ROA and margin tests by 0.0014 and 0.0002). Weights and minimums are untested. A past as-of date uses today's sectors and universe (optimistic). Peer groups use the current GICS sector, not point-in-time, and medians depend on who is in the universe at the as-of date. The score has no valuation: it says "sound and improving", not "undervalued". Next: forward-test stored snapshots. Evidence: `investigations/ranking-evolution.md`.

**5. Survivorship bias.** The universe is today's S&P 500. Next if needed: rebuild history from Wikipedia's changes table.

**3. Small companies untested.** Home Depot was checked in the 1c report; the universe is the S&P 500 only.

**4. SEC submissions endpoint fields.** `sic` and `sicDescription` are assumed to be returned as coded `[unverified]`. Routes are being assigned from SIC, so this works in practice `[inferred]`.

**22 (residual). Look-ahead check on a historic date.** The Piotroski cross-check on AAPL, COST, HD, KO, VRT agreed with fin-ratios and showed no LEAK lines, but only against today's date. Next: run `score-smoke.ts` with a historic as-of date.

## D. Universe and loading

**27 (residual). Loader leftovers.** `universe_members.added_on` is still null (the re-ingest only sets `removed_on` on conflict). The 112 financial and real-estate companies have no scoring model (only the industrial route exists). Note: the old file said both that GICS fields are stored on `companies` and that they are not; the schema and `peers-db.ts` require them, so treat them as stored `[verify with \d companies]`.

## E. Price feed

**8. Price source open items (moved to session 2).** Revision monitoring, bar timing, terms review, and how the monthly symbol cap is counted (calendar or rolling; whether failed lookups count). Evidence: `investigations/price-spike.md`.

**18. Tiingo books some share distributions as cash dividends.** GOOGL 2014-04-03: $567.97 dividend with splitFactor 1; adjClose is right, raw `divCash` and `splitFactor` are not. Only one case in 13 tickers; the full backfill will show how many. Handled by the ingest rules in `roadmap.md` (session 2).

## Closed (stubs; see `CHANGELOG.md`)

2, 6, 7, 12, 20, 22 (cross-check), 23, 25 (decisions), 27 (CSV header fix).
