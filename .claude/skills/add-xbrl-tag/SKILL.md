---
name: add-xbrl-tag
description: Adds or reorders an XBRL tag in concepts.ts. Refetches affected companies and checks the result. Use when a company misses a field because of its tagging.
argument-hint: "[field] [tag] [example ticker]"
---

# Add an XBRL tag

Arguments: `$ARGUMENTS`

## Steps

1. Read `src/lib/sec/concepts.ts`. Find the candidate list for the field.
2. Confirm the tag exists. Run `scripts/sec-inspect.ts` with `--tags='regex'`.
3. Read the example company's facts with `sec-inspect.ts`.
4. Add the tag to the list in priority order.
5. Explain why you chose that position.
6. Refetch only the affected companies: `pnpm run ingest facts TICKER --force`.
7. Run `scripts/asof-smoke.ts` for the example ticker. Read its header for usage.
8. Confirm no LEAK line appears.
9. Run `scripts/asof-universe-report.ts` with `--json=` to a new file.
10. Compare the new report with `data/asof-report.json`.
11. Add a test in `src/lib/sec/asof.test.ts` for the new tag.
12. Run `pnpm vitest run` and `pnpm tsc --noEmit`.

## Rules

- Tags already stored never need a re-download.
- Ask the owner before `ingest facts --all --force`.
- The extraction change can move scores. Ask the owner whether to bump the methodology version.
- Add one line to the CHANGELOG. Update the known issue if one exists.
- Say which steps you ran and which you only reasoned about.
