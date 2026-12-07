---
name: pre-commit-check
description: Runs typecheck, tests, and a naming check on staged work. Picks the review agents to call. Run before every commit.
disable-model-invocation: true
---

# Pre-commit check

Follow these steps in order.

1. Run `git status` and `git diff --staged --name-only`.
2. Stop if nothing is staged. Tell the owner.
3. Run `pnpm verify` (tests, typecheck and lint).
4. Run the linter if the project has one.
5. Search staged TypeScript files for one-letter variable names.
6. Report each failure with file and line.
7. Stop here if any check failed.
8. Call the `senior-developer` agent on the staged diff.
9. Call `look-ahead-reviewer` when the diff touches the paths below.

## Paths that need the look-ahead review

- `src/lib/sec/`
- `src/lib/scoring/`
- `src/lib/ingest/` (price and corporate-action files)
- `scripts/snapshot-fundamentals.ts`
- Any backtest or forward-test code.

## Report

- Result of each check: pass or fail.
- Verdict from each agent.
- A one-line commit message suggestion.
