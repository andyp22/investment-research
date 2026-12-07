# Decisions

One entry per decision: date, who decided, what, why. Ask the owner before changing any of these. Evidence lives in `docs/investigation/`; this file holds conclusions only.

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

- **Tag policy default is `fallback`** (use the other tag, add TAG_SWITCH). Decided 2026-11-23 from the 1c report. Scorers must keep TAG_SWITCH warnings visible. Evidence: `docs/investigation/as-of-universe-report.md`.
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
- **Share count scale errors.** Owner approved 2026-12-07: use another filed value, or leave the field empty; never rescale a number. The reference is the 75th percentile of the company's share counts between 1 million and 100 billion, from filings on or before the as-of date. The limit is 500x, not the 100x first proposed, because EXE had a real 1-for-200 reverse split.

## Prices

- **Price source: Tiingo free tier.** Chosen 2026-11-25. Limits: 50 requests/hour, 1,000/day, 1 GB/month, 500 unique symbols/month, internal use only. Evidence: `docs/investigation/price-spike.md`.
- **Price universe rules** (owner confirmed the minimum of 3 usable records, 2026-11-25): route not excluded; newest record usable; at least 3 usable records; reserve of 5 symbols under the 500 cap; SPY and open positions always kept; symbols already fetched this month stay in; STALE_SERIES is an alert, not an exclusion. Companies that are not scorable can still get prices.
- **Session 2 monitoring replaces further spiking:** each run re-pulls 14 calendar days (at least 5 trading days) and compares raw closes; log when each day's bar first appears; read Tiingo's full terms before any "multiple users" step (not read yet).

- **Large dividends are not splits.** Owner approved, 2026-12-03. A dividend of 20% or more of the prior close is a `review` row (`LARGE_DIVIDEND`). Odd split factors are `review` rows too (`UNRECOGNISED_SPLIT_FACTOR`, mostly spin-offs). Reason: of 8 events matched by the old share distribution rule, 4 changed no share count, 1 was a merger, 1 a mixed stock and cash dividend, 1 a spin-off with a reverse split, and 1 (GOOGL 2014) is real but has no SEC share data. A check against SEC share counts does not help: it confirmed KDP, which was a merger. Cost: backtests before 2015 for GOOGL and WY. Related check: reverse splits that coincide with a spin-off or merger (HLT 2017, LDOS 2013, MSI 2011, TMUS 2013) keep the vendor ratio for share counts, even though the raw price ratio differs. Evidence: `docs/investigation/price-backfill-2026-12-03.md`.
- **Share adjustment detects restatement from the data.** Author's rule, verified 2026-12-03. A value counts as restated when latest / first reported is within 10% of the split ratio. Reason: AAPL restated old counts and HWM did not. Evidence: 41 of 44 jumps fixed at the 2x level, 47 of 58 at the 1.4x level, no rule failure found.
- **Price month is the calendar month in UTC.** Owner, 2026-12-02. A 200 response counts toward the 500 symbol cap, including an empty one. 404, 429 and 401 do not (owner-reported, unchecked at the vendor). Any other failure counts, to stay safe (owner confirmed).
- **Job pace is 48 requests/hour and 950/day,** below the vendor limits of 50 and 1,000. Author, 2026-12-03. One unlogged request after a crash still fits.
- **The job skips symbols by data, not by a time window.** Owner approved 2026-12-05. Built 2026-12-05. `[owner-verified]` on 2026-12-05: vitest and tsc pass, and a real run printed `Requested 2, saved 2, new bars 0, skipped as current 493, likely delisted 0`. The two requested symbols were most likely SPY and AES `[inferred]`; the log names them. The delisting flag and the 7 day retry are covered by unit tests only `[unchecked]` in a live run. The job fetches SPY first. SPY's newest bar is the target date. The job skips a symbol whose newest stored bar is at or after the target. This replaces the 12 hour window, which skipped 39 symbols (OMC to REG) on 2026-12-05 after a start time change. A symbol that fetched fine but stays 5 or more calendar days behind the target is a likely delisting (known issue 36). It leaves the queue and is retried every 7 days. The 5 days and 7 days were the author's parameters, chosen to approximate the approved "3 stale passes". Owner confirmed both numbers, 2026-12-05. If SPY is not fetched in a run (for example `--only` without SPY), nothing is skipped. `--force` fetches every symbol.
- **No price run without SPY; warn when SPY is over the monthly cap.** Owner, 2026-12-05. Without SPY there is no target date. `runPriceJob` stops with `BENCHMARK_OVER_BUDGET` and logs a warning. Behaviour kept as is; a fallback target was not chosen.
- **SPY is stored as a company** with route `excluded` and name `SPY`, because `price_daily` needs a company row. Owner chose the name, 2026-12-03. The CIK 884394 is the author's, from memory, and only has to be unique.
- **A backfill records no first-seen times.** Owner confirmed, 2026-12-03. Every bar would look new.
- **History starts 2010-01-01. Each daily run re-pulls 14 calendar days** before the newest stored bar. Author, 2026-12-03. That covers at least 5 trading days.

## Scoring

- **Scorability gate.** Decided 2026-11-25: no records, unusable newest record, or STALE_SERIES means not scorable. The UI shows the reason ("stale data") instead of ranking on old numbers. Only the newest record decides. Implemented as `assessScorability()`; `checkEligibility` delegates to it.
- **Safety gates decide who is a candidate:** no failed gate; at most 2 of 5 unchecked; not both `interest_coverage` and `debt_to_assets` unchecked. Altman Z' is ignored.
- **Current ratio gate (`current_ratio_vs_peers`).** Owner, 2026-11-26: GICS sector as peer group, at least 5 peers, fail below 0.5 x the sector median. Not computable without a benchmark. Evidence: `docs/investigation/gate-peers.md`.
- **Interest coverage gate.** Owner, 2026-11-28: fail only if coverage is below 3 AND below 0.5 x the sector median.
- **Altman Z' is informational, not a gate.** Owner, 2026-11-28. It is driven mainly by retained earnings and asset turnover, not distress.
- **`positive_equity_or_profitable` gate.** Owner, 2026-11-28: pass if equity > 0, or net income and operating cash flow are both positive; fail if equity is not positive and either is known to be not positive; not_computable if profitability is unknown.
- **Debt gate bound.** 2026-11-30 (verified by dry run 2026-12-01): when total debt is untagged, `debt_to_assets` passes on the bound total liabilities / total assets if that is within 0.6, with a caveat; above the limit it stays unchecked and never fails.
- **Ranking methodology `fundamentals-2`.** Owner chose 2026-11-29: graded improvement and the leverage-gate rule, weights unchanged. Candidates are ranked by an equal-weight blend of quality (share of computable Piotroski tests passed, at least 5 computable) and improvement (mean sector percentile of the computable 3-year trend values). Equal scores share a rank. Not-scored companies keep a null overall score and the reason in `detail`.
- **At least 3 of the 4 trend percentiles required.** Owner, 2026-12-01 (raised from 2). Removes APA, DHI, LEN, LHX, NVR, PCAR, TXT from the candidates; they keep snapshot rows with INSUFFICIENT_IMPROVEMENT.
- **`fundamentals-3`.** Owner confirmed 2026-12-06. Ranking rules and weights are unchanged from `fundamentals-2`. Two inputs changed: a GICS sector now beats the SIC code in routing, and `SeniorNotes` is the last long-term debt fallback, only when above 0 and no long-term debt tag has a value in the record window. TPL (Energy, SIC 6792) also moved to the industrial route. The owner chose to include the health insurers (UNH, CI, CNC, ELV, HUM) in the industrial route although insurers otherwise need other models; their thresholds are unvalidated.
- **Total debt floor.** Owner approved 2026-12-07. When a debt total exists, the largest of combined debt, `NotesPayable` and `SeniorNotes` replaces it if bigger. Never added, never used to create a total. Reason: PHM tags only its small notes as `LongTermDebt`; SWKS only its noncurrent part (issue 49). Version `fundamentals-4`, confirmed by the owner.
- **Snapshots are upserted per (company, as-of date, methodology version).** Bump `FUNDAMENTALS_METHODOLOGY_VERSION` when anything changes.
- **All thresholds and weights are the author's choices and unvalidated** (coverage 3, debt/assets 0.6, 0.5 x median rules, 50/50 weights, minimums). Forward-test before relying on them.

## Valuation and validation (decided 2026-12-06)

Source: `investment-expert` agent review of 2026-12-06. The written report was not kept; the owner chose to drop it.

- **"Short" holding period is 3 months.** Owner, 2026-12-06. The time stop is 3 months. The 3 month forward return is the primary test result; 1 and 6 months are secondary.
- **Add the cover-page share count.** Owner agreed, 2026-12-06. Field `dei:EntityCommonStockSharesOutstanding` from 10-K and 10-Q filings, stored as a new field with value, cover date, filed date and form. It does not replace `sharesOutstanding`. Sum share classes. Adjust for splits after the cover date using `corporate_actions`. Use only filings filed on or before the as-of date. This is a narrow exception to the 10-K-only extractor rule. Cross-check against the existing field and flag disagreements. Not built yet.
- **No trailing-twelve-month values in 3b.** Owner agreed, 2026-12-06. 3b uses annual flows and shows the age of the data on each row; flag or exclude data older than about 15 months. TTM from 10-Qs is a later `valuation-2`, to compare against `valuation-1` in the forward log. Cash and debt from the latest 10-Q are decided separately, below.
- **The forward-test log moves ahead of the UI.** Owner, 2026-12-06. See roadmap session 3c.
- **Cash and debt may come from the latest 10-Q.** Owner, 2026-12-06. Point-in-time balance-sheet items only (cash, debt); no differencing. Use filings filed on or before the as-of date. Second narrow exception to the 10-K-only rule (`annual.ts` `isAnnualFact()`, `architecture.md`). EV will combine these point-in-time 10-Q values with annual EBIT. This is an owner-approved exception to the data rule "never mix quarterly and annual values": the rule still bars mixing flows (EBIT, cash flow), and a point-in-time balance is not a flow. State it in the 3b methodology notes. CLAUDE.md wording is unchanged; the owner may want it reworded. Not built yet.
- **`no_dilution` waits for the cover-page share count.** Owner agreed to the author's suggestion, 2026-12-06 (issue 33). Build it on that count after the field exists, not on the current tags.
- **GICS is preferred over SIC for routing.** Owner, 2026-12-06 (issue 38). A company whose GICS sector is not Financials or Real Estate goes to the industrial scan even if its SIC is 6xxx. The code does the opposite today; fix test first.
- **Issue 37 stays open.** Owner, 2026-12-06: `toSplitFraction` tolerance is left as is.
