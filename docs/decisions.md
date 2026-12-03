# Decisions

One entry per decision: date, who decided, what, why. Ask the owner before changing any of these. Evidence lives in `investigations/`; this file holds conclusions only.

Dates are when the decision was recorded in the old CONTEXT.md. "Author" means a parameter the assistant chose and the owner has not validated.

## Product and scope

- **Users: just the owner.** Login later (Auth.js or Better Auth, single user).
- **Universe: US stocks.** Start with the S&P 500 and widen later; `universe_members` supports this.
- **Free data sources.** SEC EDGAR for fundamentals; Tiingo free tier for prices (see below).
- **Paid price plan (Tiingo Power) is not an option for now.** Owner, 2026-11-24.
- **Automation first.** Prefer rules computed from data (for example which companies get prices) over manual lists or hand edits. Owner, 2026-11-24.
- **Hosting:** local now; AWS later (ECS Fargate or App Runner, RDS Postgres, EventBridge for scheduled jobs).
- **Fidelity:** all accounts, daily sync, data stored in the cloud. No public API, so SnapTrade Personal (free, read-only, OAuth). Never scrape. CSV import as fallback. Not built.

## Data and extraction

- **Tag policy default is `fallback`** (use the other tag, add TAG_SWITCH). Decided 2026-11-23 from the 1c report. Scorers must keep TAG_SWITCH warnings visible. Evidence: `investigations/as-of-universe-report.md`.
- **Companies with no 10-K facts (XOM, HONA, VYLR) stay unscorable** (option 1). An alias-CIK table is deferred; it would be wrong for a spin-off like HONA.
- **Total liabilities fall back to total assets minus total equity** when `Liabilities` is untagged. 2026-11-26. Derived, never stored, with a LIABILITIES_DERIVED warning. Skipped when negative. Can overstate (issue 21).
- **Zero revenue never shadows a positive tag** (ETN case). Fixed 2026-11-23.
- **Missing revenue for APA and LHX is accepted** (issue 13). Deriving revenue from costs plus operating income is rejected (pulls in other income).
- **Deriving interest expense as EBIT minus EBT is rejected** (includes interest income and other items). Interest coverage stays not_computable for such records (issue 24).
- **Mixed filing vintages not fixed** (issue 10). Impact looks small.
- **Store raw closes; compute split and dividend adjustments from `corporate_actions`.**
- **Null means unknown, not zero.**
- **fin-ratios is used only for scoring math, never its fetchers.** Its EDGAR fetcher had a wrong host and mixed quarterly values into annual records.
- **Piotroski and Altman Z' are our own code, not fin-ratios.** Owner confirmed 2026-11-28. Reason: fin-ratios inputs cannot express "unknown" (every Piotroski field is a required number, and Altman needs market cap). fin-ratios stays an option for moat and quality scores.
- **Beneish is deferred.** It needs `ppGross` and `sgaExpense`, which are not in `NUMERIC_FIELDS`.

## Prices

- **Price source: Tiingo free tier.** Chosen 2026-11-25. Limits: 50 requests/hour, 1,000/day, 1 GB/month, 500 unique symbols/month, internal use only. Evidence: `investigations/price-spike-1b.md`.
- **Price universe rules** (owner confirmed the minimum of 3 usable records, 2026-11-25): route not excluded; newest record usable; at least 3 usable records; reserve of 5 symbols under the 500 cap; SPY and open positions always kept; symbols already fetched this month stay in; STALE_SERIES is an alert, not an exclusion. Companies that are not scorable can still get prices.
- **Session 2 monitoring replaces further spiking:** re-pull the last 5 trading days each run and compare raw closes; log when each day's bar first appears; read Tiingo's full terms before any "multiple users" step.

## Scoring

- **Scorability gate.** Decided 2026-11-25: no records, unusable newest record, or STALE_SERIES means not scorable. The UI shows the reason ("stale data") instead of ranking on old numbers. Only the newest record decides. Implemented as `assessScorability()`; `checkEligibility` delegates to it.
- **Safety gates decide who is a candidate:** no failed gate; at most 2 of 5 unchecked; not both `interest_coverage` and `debt_to_assets` unchecked. Altman Z' is ignored.
- **Current ratio gate (`current_ratio_vs_peers`).** Owner, 2026-11-26: GICS sector as peer group, at least 5 peers, fail below 0.5 x the sector median. Not computable without a benchmark. Evidence: `investigations/gate-peers.md`.
- **Interest coverage gate.** Owner, 2026-11-28: fail only if coverage is below 3 AND below 0.5 x the sector median.
- **Altman Z' is informational, not a gate.** Owner, 2026-11-28. It is driven mainly by retained earnings and asset turnover, not distress.
- **`positive_equity_or_profitable` gate.** Owner, 2026-11-28: pass if equity > 0, or net income and operating cash flow are both positive; fail if equity is not positive and either is known to be not positive; not_computable if profitability is unknown.
- **Debt gate bound.** 2026-11-30 (verified by dry run 2026-12-01): when total debt is untagged, `debt_to_assets` passes on the bound total liabilities / total assets if that is within 0.6, with a caveat; above the limit it stays unchecked and never fails.
- **Ranking methodology `fundamentals-2`.** Owner chose 2026-11-29: graded improvement and the leverage-gate rule, weights unchanged. Candidates are ranked by an equal-weight blend of quality (share of computable Piotroski tests passed, at least 5 computable) and improvement (mean sector percentile of the computable 3-year trend values). Equal scores share a rank. Not-scored companies keep a null overall score and the reason in `detail`.
- **At least 3 of the 4 trend percentiles required.** Owner, 2026-12-01 (raised from 2). Removes APA, DHI, LEN, LHX, NVR, PCAR, TXT from the candidates; they keep snapshot rows with INSUFFICIENT_IMPROVEMENT.
- **Snapshots are upserted per (company, as-of date, methodology version).** Bump `FUNDAMENTALS_METHODOLOGY_VERSION` when anything changes.
- **All thresholds and weights are the author's choices and unvalidated** (coverage 3, debt/assets 0.6, 0.5 x median rules, 50/50 weights, minimums). Forward-test before relying on them.
