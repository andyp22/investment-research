---
name: bump-methodology
description: Bumps the fundamentals methodology version after a scoring rule change. Dry-runs the snapshot and compares candidate counts. Writes only with owner approval.
argument-hint: "[reason for the change]"
disable-model-invocation: true
---

# Bump the methodology version

Reason: `$ARGUMENTS`

## Steps

1. Read `ranking.ts`. Find `FUNDAMENTALS_METHODOLOGY_VERSION`.
2. Ask the owner to confirm the change. Name the rule that changed.
3. Raise the version by one, for example `fundamentals-2` to `fundamentals-3`.
4. Search tests and code for the old version string. Update each match.
5. Run `pnpm vitest run` and `pnpm tsc --noEmit`.
6. Run `scripts/snapshot-fundamentals.ts` without `--write`.
7. Compare the candidate count with the last recorded count.
8. List companies that entered or left the candidate list.
9. Show the owner the comparison.
10. Run with `--write` only after the owner says yes.
11. Verify the stored row count and candidate count.

## Rules

- Add the decision to `decisions.md` only after the owner confirms it.
- A re-run with the same date and version overwrites that day's rows.
- Never delete old snapshots. They support the forward test.
- Add one line to the CHANGELOG.
- Mark the stored result [owner-reported] if you did not see the output.
