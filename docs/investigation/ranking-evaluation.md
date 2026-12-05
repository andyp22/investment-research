# Fundamentals ranking evolution (known issue 28)

Evidence archive. Conclusions are in `decisions.md`. Numbers come from `scripts/snapshot-fundamentals.ts` dry runs (tests and tsc pass, owner-reported).

## Weaknesses known up front (2026-11-28)

- Signals are binary, so a 0.02-point decline counts like a large one (COST failed ROA and margin tests by 0.0014 and 0.0002). Many companies tie.
- Weights and minimums are untested.
- A past as-of date uses today's sectors and universe (optimistic).
- The score has no valuation: it says "sound and improving", not "undervalued".

## fundamentals-1 dry run (as-of 2026-11-29 UTC, defaults)

- 500 companies: 382 scored; 118 not scored (112 NOT_INDUSTRIAL, 3 STALE_DATA, 3 NO_RECORDS); 308 candidates.
- Scored but not candidates (74): FAILED_GATES 68, TOO_MANY_UNCHECKED_GATES 5, INSUFFICIENT_IMPROVEMENT 2 (one company has two reasons).
- Failed gates among scored: interest_coverage 31, current_ratio_vs_peers 20, debt_to_assets 20, operating_cash_flow_positive 3, positive_equity_or_profitable 0.
- Score bins (candidates): 90-100: 41, 80-89: 69, 70-79: 35, 60-69: 50, 50-59: 55, 40-49: 23, 30-39: 23, 20-29: 10, 10-19: 2.
- 17 candidates tie at rank 1 with 100: AAPL, APP, BR, GD, KMI, LHX, MU, NEM, NTAP, OKTA, PLTR, RL, RTX, STE, STX, TT, VMC. The next rank is 18 (93.8). 8 of the 17 have an unchecked gate (interest_coverage for AAPL, GD, KMI, LHX, NEM, RTX; debt_to_assets for OKTA; both for PLTR). 8 carry a TAG_SWITCH or LIABILITIES_DERIVED warning.
- The 10 lowest candidates all have improvement 0 (UPS 28.6, ADM, GIS, KEYS, LEN, STLD, SWKS 25, EOG 21.4, DOW and NXPI 18.8).
- Candidates by sector (eligible in brackets): Industrials 67 (81), IT 59 (76), Health Care 46 (55), Utilities 31 (31), Consumer Discretionary 29 (47), Staples 26 (31), Materials 19 (24), Energy 17 (19), Communication Services 14 (18).
- Interpretation: too coarse to pick a top group alone, so the score is a quality filter for the valuation step (3b), not a final rank.

## fundamentals-2 (owner chose 2026-11-29)

Changes: improvement is the mean sector percentile of the trend values (breaks most ties; relative to sector and universe; a sector with fewer than 5 computable values gives no percentile). A company with both leverage gates unchecked is no longer a candidate.

First dry run (as-of 2026-11-30 UTC): 288 candidates (fundamentals-1: 308).

- Distinct scores 49 vs 288; top score 100 vs 98.5; companies at the top score 17 vs 1; largest tie 25 vs 1.
- Bins: 90-100: 7, 80-89: 26, 70-79: 44, 60-69: 69, 50-59: 69, 40-49: 47, 30-39: 21, 20-29: 5.
- Top 5: MU 98.5, STX 97.1, APP 97.0, NEM 96.8, WDC 91.8. Bottom: SWKS and GIS 28.7, NXPI 28.8, DOW 29.7, JNJ 29.9.
- By sector: Industrials 64, IT 54, Health Care 43, Utilities 30, Staples 25, Consumer Discretionary 23, Materials 19, Energy 17, Communication Services 13.

Leverage rule effect: it dropped 20 former candidates (AES, ALGN, ANET, CPRT, DASH, EXPD, FFIV, GEV, GM, GRMN, ISRG, LULU, MNST, MPWR, NOW, PLTR, RDDT, ULTA, VEEV, WSM). The rule could not tell "no debt" from "debt not tagged" (null is unknown, not zero).

Leverage rule diagnosis: total liabilities / assets of the 20: CPRT 0.09, RDDT 0.10, ISRG 0.12, MPWR 0.16, PLTR 0.16, MNST 0.17, GRMN 0.18, VEEV 0.20, ALGN 0.35, ANET 0.36, LULU 0.41, FFIV 0.43, DASH 0.49, NOW 0.50, EXPD 0.52, ULTA 0.60 (4,196 / 6,999 = 0.5995), WSM 0.62, GM 0.78, GEV 0.80, AES 0.92. AES has interest expense tagged (1,407M) but no EBIT.

## Debt bound (written 2026-11-30, verified by dry run as-of 2026-12-01 UTC)

When total debt is untagged, `debt_to_assets` passes on the bound total liabilities / total assets if within 0.6, with a caveat. Above the limit it stays unchecked and never fails.

- Candidates 308 (288 before the bound). The leverage rule now drops only AES, GEV, GM and WSM, as predicted.
- fundamentals-1 on the same companies: 312 candidates, 50 distinct scores, 17 at the top score 100, largest tie 25. fundamentals-2: 308 candidates, 308 distinct scores, top score 98.5, no ties.
- Top five: MU 98.5, STX 97.1, APP 97.0, NEM 96.8, PLTR 95.4. Bottom: PCAR 25.6 (rank 308), DHI 30.3, CAT 31.9, KEYS 32.1, EOG 31.3.
- Not candidates among scored (reasons overlap): FAILED_GATES 68, NO_LEVERAGE_GATE_CHECKED 5, INSUFFICIENT_IMPROVEMENT 2, TOO_MANY_UNCHECKED_GATES 1.
- By sector: Industrials 68, IT 59, Health Care 46, Utilities 30, Consumer Discretionary 29, Staples 26, Materials 19, Energy 17, Communication Services 14.

## Trend percentiles available (scored / candidates)

4: 287 / 228; 3: 84 / 73; 2: 9 / 7; 1: 0 / 0; 0: 2 / 0. Candidates with exactly 2: APA, DHI, LEN, LHX, NVR, PCAR, TXT. LHX ranked 22 on two percentiles (63 and 76; revenue and margin not computable, issue 13). DHI and PCAR ranked 302 and 308 on two.

**Decision (owner, 2026-12-01):** raise `minImprovementComputable` from 2 to 3. This removes those 7 (2.3% of 308), leaving an expected 301 candidates. Changed in `ranking.ts` and its tests. The first stored write (2026-12-02) holds 301 candidates `[owner-reported]`.
