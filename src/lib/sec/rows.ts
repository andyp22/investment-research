import { isAnnualFact } from "./annual";
import {
  CONCEPTS,
  DEBT,
  DEFAULT_UNIT,
  GROSS_PROFIT_COST_TAGS,
  UNIT_FOR,
  type PeriodKind,
} from "./concepts";
import type { CompanyFacts, NumericField } from "./types";

/** One stored fact: a single tag's annual value as reported in a single filing. Matches the sec_facts table. */
export interface FactRow {
  tag: string;
  unit: string;
  periodStart: string | null;
  periodEnd: string;
  value: number;
  accn: string;
  form: string;
  filedDate: string;
  fy: number | null;
  fp: string | null;
}

interface TagInfo {
  kind: PeriodKind;
  unit: string;
}

function buildTagTable(): Map<string, TagInfo> {
  const table = new Map<string, TagInfo>();
  for (const [field, candidates] of Object.entries(CONCEPTS)) {
    const unit = UNIT_FOR[field as NumericField] ?? DEFAULT_UNIT;
    for (const candidate of candidates) table.set(candidate.tag, { kind: candidate.kind, unit });
  }
  for (const candidate of [...GROSS_PROFIT_COST_TAGS, ...Object.values(DEBT).flat()]) {
    table.set(candidate.tag, { kind: candidate.kind, unit: DEFAULT_UNIT });
  }
  return table;
}

const TAG_TABLE = buildTagTable();

/** Every XBRL tag the extractor can use. Only these are stored. */
export const TRACKED_TAGS: string[] = [...TAG_TABLE.keys()];

/**
 * Reduce a full company-facts payload (several MB, ~thousands of tags) to just the
 * annual values of the tags we use, keeping EVERY filing's version of each value.
 */
export function factsToRows(facts: CompanyFacts): FactRow[] {
  const gaap = facts.facts["us-gaap"];
  if (!gaap) return [];
  const rows: FactRow[] = [];
  for (const [tag, info] of TAG_TABLE) {
    const list = gaap[tag]?.units?.[info.unit];
    if (!list) continue;
    for (const fact of list) {
      if (!isAnnualFact(fact, info.kind)) continue;
      rows.push({
        tag,
        unit: info.unit,
        periodStart: fact.start ?? null,
        periodEnd: fact.end,
        value: fact.val,
        accn: fact.accn,
        form: fact.form,
        filedDate: fact.filed,
        fy: fact.fy ?? null,
        fp: fact.fp ?? null,
      });
    }
  }
  return rows;
}
