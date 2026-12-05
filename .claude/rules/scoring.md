---
paths:
  - "src/lib/scoring/**"
  - "scripts/snapshot-fundamentals.ts"
  - "scripts/score-smoke.ts"
  - "scripts/gate-peers.ts"
---

# Scoring rules

## Methodology

- The score is a fundamentals-only quality filter. It is not a valuation.
- Bump `FUNDAMENTALS_METHODOLOGY_VERSION` when any rule, threshold, or weight changes.
- Re-running the same date and version overwrites that day's snapshot rows.
- Ask the owner before you change any decision in `decisions.md`.
- Read `investigations/gate-peers.md` before you change a gate threshold.
- Read `investigations/ranking-evolution.md` before you change ranking rules.

## Data handling

- Return `not_computable` when an input is missing. Never guess a value.
- Tolerate null revenue in every scorer.
- Do not use `sharesOutstanding` until it is split-adjusted (issue 1).
- Keep `no_dilution` as `not_computable` until then.
- Score the industrial route only. Banks, insurers, and REITs need other models.
- Use GICS sector for peer groups. Require 5 or more computable peers, else the benchmark is null.

## Implementation

- Use our own Piotroski and Altman Z' code. Use `fin-ratios` only as a cross-check.
- Keep Altman Z' informational. Never count it in `failedGates` or `uncheckedGates`.
- Keep scorers pure. Scorers must not touch the database or the network.
- Use `provenance.firstFiled` to check look-ahead.
- Run `score-smoke.ts` and read the LEAK output after a change.

## Verification

- Add a Vitest test for every rule change.
- Run `pnpm vitest run` and `pnpm tsc --noEmit` before you finish.
- Say which checks you ran. Say which checks you only reasoned about.
