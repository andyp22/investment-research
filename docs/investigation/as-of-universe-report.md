# As-of universe report (session 1c)

Evidence archive. Conclusions are in `decisions.md`. Run on 2026-11-23 after `pnpm run ingest facts --all`, for as-of 2026-11-23 and 2022-12-31. Universe: 500 current S&P 500 members (402 industrial, 69 financial, 29 real_estate; routes BEFORE the 2026-11-26 GICS fix). Saved JSON: `data/asof-report.json` and `data/asof-report-2022-12-31.json`. Numbers are script output; explanations marked `[inferred]` were not verified.

## Strict vs fallback (industrial records)

| Measure                            | Strict | Fallback |
| ---------------------------------- | ------ | -------- |
| Revenue coverage, as-of today      | 97.5%  | 99.8%    |
| Revenue coverage, as-of 2022-12-31 | 72.3%  | 99.1%    |
| Newest record unusable, today      | 4      | 0        |
| Newest record unusable, 2022-12-31 | 6      | 0        |

- Newest unusable under strict today: EW, FTV, TMO, KEYS (all MISSING_NET_INCOME). At 2022-12-31 (all routes): A, AVY, BR, IFF, KKR, SYY, WST. One non-industrial company was still unusable under fallback and was not identified.
- Fallback fills mostly interestExpense (346 cells) and ebt (317). Cause `[inferred]`: tags are chosen by coverage over the window, so a company that moved to a newer tag loses the years on the other side (ASC 606 switch around 2018).
- Cost of fallback: a few extra warnings. Today: GROSS_PROFIT_EXCEEDS_REVENUE 4 to 5 records, REVENUE_JUMP 17 to 18. At 2022-12-31: REVENUE_JUMP 9 to 17, EBIT_EXCEEDS_REVENUE 1 to 5, NONPOSITIVE_REVENUE 0 to 5, GROSS_PROFIT_EXCEEDS_REVENUE 1 to 3. Most flagged REVENUE_JUMPs are cruise lines, casinos, LYV, MRNA, DASH and TSLA (plausible real swings; checked only against general knowledge).
- Partial revenue tags (SalesRevenueGoodsNet, SalesRevenueServicesNet) supply 143 industrial records at 2022-12-31 and 3 today. None of the flagged records used them. Whether those values are right is `[unchecked]`.
- All 44 unusable industrial records today are explained: 38 MISSING_TOTAL_ASSETS (one per company), 5 GROSS_PROFIT_EXCEEDS_REVENUE (DD 1, NI 4), 1 CASH_EXCEEDS_ASSETS.
- Decision applied 2026-11-23: fallback is the default. Full test run confirmed passing after the issue 7 cleanup.

## Liabilities and retained earnings (report 2026-11-24, after `ingest facts --all --force`)

- Before the fallback, industrial `totalLiabilities` coverage was 63.7% (all routes 69.9%). SQL over all stored periods: of 402 industrial companies, 129 never tag Liabilities, 54 tag it in some periods only, 219 in every period. `retainedEarnings` coverage 98.4%.
- After the fallback: `totalLiabilities` coverage 99.0% (strict 98.7%). LIABILITIES_DERIVED on 1,365 industrial records in 152 companies (35% of 3,875 records).
- Derived vs tagged, 2,469 industrial records with both: within 1% for 80.0%, within 5% for 92.6%, median gap 0.00%.
- Largest gaps are positive (derived larger): VRT 2017 and 2018, RDDT 2023, DASH 2019, MRNA 2017, CRWD 2019, PLTR 2019, OKTA 2017, DDOG 2018, UBER 2018, CVNA 2017 (pre-IPO redeemable convertible preferred `[inferred]`), FCX 2023 to 2025 (+42 to 43%), EQT 2016 and 2017 (noncontrolling interests `[inferred]`), COHR 2024 and 2025 (+42 to 44%, cause not examined). TKO 2022 is -45.7% (derived smaller), unexplained. The check cannot test the 129 companies that never tag the field.
- No regression elsewhere: unusable industrial records still 44, MISSING_TOTAL_ASSETS 38, RegulatedAndUnregulatedOperatingRevenue 49 records, REVENUE_JUMP 18, GROSS_PROFIT_EXCEEDS_REVENUE 5. Revenue and tagged gross profit from different filings: 106 of 1,821 (was 107 of 1,822; cause not checked).

## Current ratio, newest industrial records (run 2026-11-26, as-of 2026-11-27 UTC, fallback)

399 companies with records, 392 computable, 7 not (a value missing, or current liabilities not positive). Below 1.0: 120 (30.6%). Below 0.9: 88 (22.4%). Below 0.8: 64 (16.3%). Below 0.5: 15 (3.8%). From 1.0 up to 1.1: 32 (8.2%). The 25 lowest are cruise lines, airlines, utilities and similar business models. Full discussion: `gate-peers.md`.

## Companies with no records (decision: leave unscorable)

XOM, HONA and VYLR have companyfacts HTTP 200 but only 10-Q facts and no 10-K, so `factsToRows` keeps 0 rows. Stored CIKs: 2115436 (ExxonMobil Holdings Corporation), 2089271 (Honeywell Aerospace Inc.), 2128626 (Vylor Inc.). Inferred, not checked on EDGAR: new registrants or successor CIKs with no annual report yet.

Follow-up if XOM is wanted: an alias-CIK table so a predecessor CIK's facts are stored under the same `company_id` (the `sec_facts` unique index includes `accn`, so no collision). Check the predecessor CIK on EDGAR first. Not appropriate for a spin-off like HONA.

At 2022-12-31, 20 companies have no records: APO, BLK, BG, CEG, CRH, XOM, FDXF, GEHC, GEV, HONA, Q, RDDT, SNDK, SKYD, SW, SOLV, TKO, VLTO, VYLR, FERG. This is consistent with spin-offs, IPOs and new CIKs; individually unverified. A backtest cannot score them at that date.
