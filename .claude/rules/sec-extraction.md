---
paths:
  - "src/lib/sec/**"
  - "src/lib/ingest/facts.ts"
  - "src/lib/ingest/universe.ts"
  - "scripts/ingest.ts"
  - "scripts/asof-*.ts"
  - "scripts/sec-inspect.ts"
---

# SEC extraction rules

## Time and periods

- Group values by period END date. Never group by the `fy` field.
- Never mix quarterly and annual values.
- Accept annual facts only: form 10-K, duration 350 to 380 days, instants without a start.
- Key records on `periodEnd`. Never key on `year`.
- Store dates as `YYYY-MM-DD` strings.

## Point-in-time rules

- Show a row only when `filedDate` is on or before the as-of date.
- Keep every filing's version of each value.
- Keep `firstFiled` on every value to prevent look-ahead.
- A combined value is public only when its last component is public.
- Related fields can come from different filings (issue 10). Do not assume one vintage.

## Tags

- Use one XBRL tag per field across the whole window.
- Choose tags by period coverage. Use only facts filed by the as-of date.
- Store only tags that `concepts.ts` lists.
- Run `pnpm run ingest facts TICKER --force` after you add a tag.
- Do not re-download tags that are already stored.

## Structure

- Compute derived fields at read time. Never store them.
- Keep `asof.ts` pure. It must not touch the database.
- Keep `asof-db.ts` as the only database reader.
- Do not re-export `asof-db.ts` from the barrel file.
- Do not use top-level await in scripts. The output is CJS.

## Safety

- Keep the SEC client User-Agent and the 150 ms throttle.
- Do not edit files in `patches/`.
- Read the installed library types before you rely on README examples.
- Treat an error-level issue as unusable. Treat a warn-level issue as usable.
