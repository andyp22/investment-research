# Safety gate evaluation against sector peers (known issues 23 and 25)

Evidence archive. Conclusions are in `decisions.md`. Numbers come from `scripts/gate-peers.ts` and `scripts/score-smoke.ts` output unless marked `[inferred]` or `[unchecked]`. Usage: `pnpm tsx --env-file=.env.local scripts/gate-peers.ts [YYYY-MM-DD] [--sectors=path] [--relative=0.5] [--min-peers=5] [--bottom=0.25]`. Sections: 0 route check, 1 failures per gate by sector, 2 current ratio peers, 3 coverage and Altman vs peers, 4 Altman term drag, 5 `positive_equity` failures.

## 1. Gate failures before any change (2026-11-26, 382 eligible industrial companies, failed/computable)

ALL: current_ratio 113/375, altman_z_prime 104/326, interest_coverage 56/262, positive_equity 27/382, debt_to_assets 20/339, operating_cash_flow_positive 3/382.

Worst by sector:

- Utilities (31): interest_coverage 23/27, current_ratio 27/31, altman 28/29.
- Communication Services: current_ratio 9/18, altman 9/16.
- Energy: current_ratio 9/19, altman 6/11.
- Materials: interest_coverage 6/14, altman 7/16.
- Consumer Staples: current_ratio 14/31.
- Consumer Discretionary: positive_equity 11/47, altman 13/40.
- Information Technology: altman 19/72, current_ratio 16/76.

Smoke (as-of 2026-11-27 UTC): Altman Z' is in the distress zone for RCL 0.88, DAL 1.14, AEP 0.56, DUK 0.44 and VRSN -4.28 (negative equity and retained earnings from buybacks, ROA 62%, operating margin 68%); MDLZ is grey at 1.27. Interest coverage is below 3 for AEP (2.63) and DUK (2.37). Conclusion: a hard-gate reading fails cruise lines, airlines, regulated utilities and buyback-heavy companies.

## 2. Current ratio (issue 23)

Smoke values: AAPL 1.02, COST 1.06, HD 1.06, KO 1.46, VRT 1.55, against an absolute gate of 1.0.

Newest industrial records (399 with records, 392 computable): below 1.0 120 (30.6%); below 0.9 88 (22.4%); below 0.8 64 (16.3%); below 0.5 15 (3.8%); 1.0 up to 1.1 32 (8.2%). About 16% of companies sit within 0.1 of the gate.

The 25 lowest (all below 0.6): cruise lines (RCL 0.18, NCLH 0.21, CCL 0.32), airlines (DAL 0.40, LUV 0.52), nine utilities (AEP, AWK, ATO, EVRG, PNW, DUK, FE, WEC, NEE, 0.45 to 0.60), plus DRI, CHTR, GEN, ECHO, FANG, MAR, VRSN, ROP, WMB, FIS, MDLZ. The 15 below 0.5 are RCL, NCLH, DRI, CCL, CHTR, DAL, GEN, ECHO, FANG, MAR, AEP, AWK, ATO, VRSN, EVRG. These look like structural business models (customer deposits, deferred revenue, short-term debt funding in utilities) `[inferred; not checked in filings]`. Altman X1 is not a main driver of the flagged Z' (section 4).

Peer definitions compared (after the route fix; 375 computable; flag = ratio below 0.5 x peer median; groups of at least 5):

| Peer group        | Flags     | Coverage                                                                  |
| ----------------- | --------- | ------------------------------------------------------------------------- |
| GICS sector       | 20 (5.3%) | 375/375; flags no utility (relative 0.61 to 0.80, Utilities median 0.74)  |
| GICS sub-industry | 10 (4.8%) | 209/375 (97 groups, 23 with 5+ peers); flags RCL and NCLH, not CCL or MAR |
| SIC major group   | 19 (5.9%) | 321/375                                                                   |

Absolute gates for comparison: below 1.0 flags 113; below 0.5 flags 15. GICS sector still flags cruise lines, airlines, restaurants, hotels and some media and software names.

**Decision (owner, 2026-11-26):** GICS sector, at least 5 peers, fail below 0.5 x sector median. Implemented as `current_ratio_vs_peers`. Not built: a sector-first rule that uses sub-industry when it has 5+ peers.

Result (as-of 2026-11-28 UTC): fails 20 of 375 (5.3%). By sector: Communication Services 2/18, Consumer Discretionary 5/43, Energy 1/19, Health Care 2/55, Industrials 4/78, IT 6/76; 0 in Staples, Materials and Utilities. Smoke: RCL fails (0.15 of the sector median), DAL (0.32), VRSN (0.30); AEP (0.61), DUK (0.74), MDLZ (0.56) and AAPL (0.62) pass. Sector medians: Health Care 1.58, IT 1.66, Utilities 0.74, Materials 1.68, Industrials 1.25, Staples 1.06, Discretionary 1.23, Energy 1.01, Communication 1.09. Vitest and tsc pass (owner-reported 2026-11-28).

## 3. Interest coverage and Altman Z' against peers (run 2026-11-28; "bottom" = lowest 25% of a sector, which flags about a quarter by construction)

Interest coverage (261 computable):

- Absolute fail (below 3): 56 (21.5%).
- Below 0.5 x sector median: 45 (17.2%).
- Bottom 25%: 70 (26.8%).
- Absolute AND bottom 25%: 38 (14.6%).
- Absolute AND below 0.5 x median: 31 (11.9%).

The combined rule changes only two sectors: Utilities 23/27 to 7/27 and Materials 6/14 to 4/14. The 7 utilities flagged under the bottom-quartile variant (PCG, VST, XEL, FE, LNT, CMS, D) have coverage 1.57 to 2.18 against a median of 2.49. The flagged list is dominated by negative-EBIT companies (CRWD, F, VTRS, KHC, DDOG, INTC, ALB, IFF, BAX, LYB, TTWO, AXON, HPE), several with little debt.

**Decision (owner, 2026-11-28):** fail only if below 3 AND below 0.5 x sector median. Implemented. Verified: 31 of 262 failures; by sector Communication Services 2/11, Consumer Discretionary 4/29, Staples 3/20, Energy 0/9, Health Care 5/37, Industrials 4/53, IT 8/62, Materials 5/14, Utilities 0/27. Smoke: AEP and DUK pass (peer floor 1.24); CRWD (-10.47) still fails (known issue 25 residual).

Altman Z' (326 computable): absolute fail (below 1.23) 104 (31.9%); bottom 25% 84 (25.8%); absolute AND bottom 25% 69 (21.2%). Absolute to combined by sector: Utilities 28/29 to 8/29, Communication Services 9/16 to 4/16, Consumer Discretionary 13/40 to 10/40, Energy 6/11 to 3/11, Materials 7/16 to 4/16; Health Care 9/46, Industrials 10/69, Staples 3/27 unchanged; IT 19/72 to 18/72.

## 4. Altman Z' term diagnosis (flagged = absolute fail AND bottom 25% of sector, 69 companies; reference = the 222 companies at or above 1.23)

Reference terms are biased upward by selection, so shortfalls are indicative, not a causal decomposition.

- Weighted-term medians, reference vs flagged: X1 0.08 vs -0.00, X2 0.39 vs 0.01, X3 0.38 vs 0.14, X4 0.32 vs 0.15, X5 0.74 vs 0.41.
- Flagged with a negative term: X1 35, X2 31, X3 12, X4 7, X5 0.
- Largest shortfall by company: X2 retained earnings 34 (49.3%), X5 revenue/assets 24 (34.8%), X3 EBIT/assets 10 (14.5%), X4 1, X1 0.
- Counterfactual, replacing ONE term by the reference median, companies leaving distress of 69: X2 30, X5 21, X3 19, X4 8, X1 3.
- The eight utilities in the 40 lowest (PCG, D, DUK, NI, FE, PNW, CNP, AWK) are driven by X5. Negative-retained-earnings names include VRSN (X2 -7.52), TTWO, BE, NCLH, AMGN, HPE, ABBV, LITE, GDDY, TDG, CRWD, WYNN, IFF.

Conclusion: Z' is driven mainly by retained earnings (buybacks, acquisitions, losses `[inferred]`) and asset turnover, not by working capital or leverage. **Decision (owner, 2026-11-28):** Z' is informational, not a gate. `[unchecked]`: retained-earnings causes company by company; a non-manufacturer Z' variant (recalled as dropping X5, coefficients NOT verified).

## 5. `positive_equity` failures (27 of 382, run 2026-11-28)

- All 27 are profitable (net income and operating cash flow both positive).
- 17 have negative retained earnings. 10 have large POSITIVE retained earnings with negative equity: PM 35,400, BKNG 40,670, MAR 18,414, MO 35,452, CAH 2,009, DELL 3,325, MCK 22,291, MCD 70,282, FICO 5,388, MTD 9,238 ($M).
- Equity-to-assets ranges from -0.01 to -2.27 (deepest: DPZ -2.27, FICO -1.87, VRSN -1.62, YUM -0.89).
- Largest negative equity in $M: TDG -10,000, PM -9,994, LOW -9,917, SBUX -7,669, YUM -7,325, HCA -6,027, BKNG -5,578.
- Cause `[inferred]`: share repurchases or distributions recorded against equity. Not examined.

**Decision (owner, 2026-11-28):** keep the gate but fail only when equity is not positive AND the company is not profitable. Implemented as `positive_equity_or_profitable`. Expected to fail 0 of today's 382; the failing case is covered only by synthetic tests. Vitest and tsc pass.
