import {
  CONCEPTS,
  DEBT,
  DEFAULT_UNIT,
  GROSS_PROFIT_COST_TAGS,
  UNIT_FOR,
  type Candidate,
} from "./concepts";
import { validateRecord, validateSeries } from "./validate";
import type { FactRow } from "./rows";
import {
  NUMERIC_FIELDS,
  type AnnualRecord,
  type Issue,
  type NumericField,
  type Provenance,
} from "./types";

/**
 * As-of extraction: build annual records from stored `sec_facts` rows, using only what had
 * been filed on or before a given date. Pure: no DB, no network (see asof-db.ts for loading).
 *
 * Rows are assumed to be annual 10-K values already (that is what factsToRows stores).
 */

export interface AsOfOptions {
  /** "YYYY-MM-DD". Only rows with filedDate <= asOf are visible. */
  asOf: string;
  /** Most recent fiscal years to return. Default 10. */
  numYears?: number;
  /**
   * What to do for a period where the series' chosen tag has no value but another candidate does.
   * "strict": leave the field null and add a TAG_GAP warning.
   * "fallback" (default): use the other tag (priority order) and add a TAG_SWITCH warning.
   */
  tagPolicy?: "strict" | "fallback";
  /**
   * Hook to put share counts on a common basis (split adjustment). Default: no-op.
   * Called with the value as reported and the filing date of the filing it came from.
   * See share-adjust.ts for why the filing date matters.
   */
  adjustShares?: (
    periodEnd: string,
    value: number,
    asOf: string,
    filedDate: string,
    /** The earliest filing's date and value for this period. Detects restatement. */
    firstReported?: { filedDate: string; value: number },
  ) => number;
}

interface Hit {
  val: number;
  tag: string;
  end: string;
  filed: string;
  firstFiled: string;
  accn: string;
  /** The value from the earliest filing for this period. */
  firstVal: number;
}

/** Rows visible on the as-of date, indexed by (tag, unit) then period end. */
class AsOfStore {
  private byTag = new Map<string, Map<string, Hit>>();

  constructor(rows: FactRow[], asOf: string) {
    for (const r of rows) {
      if (r.filedDate > asOf) continue; // not public yet
      const key = `${r.tag}|${r.unit}`;
      let idx = this.byTag.get(key);
      if (!idx) {
        idx = new Map();
        this.byTag.set(key, idx);
      }
      const hit: Hit = {
        val: r.value,
        tag: r.tag,
        end: r.periodEnd,
        filed: r.filedDate,
        firstFiled: r.filedDate,
        accn: r.accn,
        firstVal: r.value,
      };
      const prev = idx.get(r.periodEnd);
      if (!prev) {
        idx.set(r.periodEnd, hit);
        continue;
      }
      // Latest filing wins (restatements); earliest filing date is remembered as firstFiled.
      const isNewer =
        r.filedDate > prev.filed ||
        (r.filedDate === prev.filed && r.accn > prev.accn);
      const isEarliest = r.filedDate < prev.firstFiled;
      const firstFiled = isEarliest ? r.filedDate : prev.firstFiled;
      const firstVal = isEarliest ? r.value : prev.firstVal;
      idx.set(
        r.periodEnd,
        isNewer
          ? { ...hit, firstFiled, firstVal }
          : { ...prev, firstFiled, firstVal },
      );
    }
  }

  get(tag: string, unit: string, end: string): Hit | null {
    return this.byTag.get(`${tag}|${unit}`)?.get(end) ?? null;
  }

  /** First candidate in priority order with a value for this exact period end. */
  find(candidates: Candidate[], unit: string, end: string): Hit | null {
    for (const c of candidates) {
      const h = this.get(c.tag, unit, end);
      if (h) return h;
    }
    return null;
  }

  ends(candidates: Candidate[], unit: string): string[] {
    const out = new Set<string>();
    for (const c of candidates) {
      const idx = this.byTag.get(`${c.tag}|${unit}`);
      if (idx) for (const end of idx.keys()) out.add(end);
    }
    return [...out];
  }

  /** Like find(), but prefers a candidate whose value is > 0; returns a non-positive hit only if none is positive. */
  findPositiveFirst(
    candidates: Candidate[],
    unit: string,
    end: string,
  ): Hit | null {
    let nonPositive: Hit | null = null;
    for (const c of candidates) {
      const h = this.get(c.tag, unit, end);
      if (!h) continue;
      if (h.val > 0) return h;
      nonPositive ??= h;
    }
    return nonPositive;
  }
}

const issue = (
  level: Issue["level"],
  code: string,
  message: string,
): Issue => ({ level, code, message });

function provenanceFrom(hits: Hit[], derived: boolean): Provenance {
  const latest = hits.reduce((a, b) => (b.filed > a.filed ? b : a));
  return {
    tags: hits.map((h) => h.tag),
    filed: latest.filed,
    // A combined value was only fully public once its last component was.
    firstFiled: hits.reduce(
      (m, h) => (h.firstFiled > m ? h.firstFiled : m),
      hits[0]!.firstFiled,
    ),
    accn: latest.accn,
    derived,
  };
}

/**
 * One tag per field for the whole window: the candidate with the most periods covered,
 * ties broken by priority order. Uses only rows visible on the as-of date, so the choice
 * itself cannot leak future information.
 */
function chooseTags(
  store: AsOfStore,
  ends: string[],
): Partial<Record<NumericField, Candidate>> {
  const chosen: Partial<Record<NumericField, Candidate>> = {};
  for (const field of NUMERIC_FIELDS) {
    if (field === "totalDebt") continue; // composite; resolved per period
    const unit = UNIT_FOR[field] ?? DEFAULT_UNIT;
    const pick = (positiveOnly: boolean): Candidate | null => {
      let best: Candidate | null = null;
      let bestCoverage = 0;
      for (const c of CONCEPTS[field]) {
        const coverage = ends.filter((e) => {
          const h = store.get(c.tag, unit, e);
          return h !== null && (!positiveOnly || h.val > 0);
        }).length;
        if (coverage > bestCoverage) {
          best = c;
          bestCoverage = coverage;
        }
      }
      return best;
    };
    const best = (field === "revenue" ? pick(true) : null) ?? pick(false);
    if (best) chosen[field] = best;
  }
  return chosen;
}

/**
 * Total debt = long-term debt (noncurrent) + current debt. Mirrors the debt rules documented in concepts.ts.
 * Composite, so it keeps per-period priority fall-through rather than one tag per series.
 * Null means unknown (no debt reported OR not tagged), never zero.
 */
function findTotalDebt(
  store: AsOfStore,
  end: string,
): { val: number; hits: Hit[] } | null {
  const hits: Hit[] = [];
  let total = 0;
  const add = (h: Hit | null): void => {
    if (h) {
      hits.push(h);
      total += h.val;
    }
  };
  const noncurrent = store.find(DEBT.longTermNoncurrent, DEFAULT_UNIT, end);
  if (noncurrent) {
    add(noncurrent);
    const currentTotal = store.find(DEBT.currentTotal, DEFAULT_UNIT, end);
    if (currentTotal) {
      add(currentTotal);
    } else {
      add(store.find(DEBT.currentPortion, DEFAULT_UNIT, end));
      add(store.find(DEBT.commercialPaper, DEFAULT_UNIT, end));
      add(store.find(DEBT.shortTermBorrowings, DEFAULT_UNIT, end));
    }
  } else {
    const lt = store.find(DEBT.longTermTotal, DEFAULT_UNIT, end);
    if (lt) {
      add(lt);
      add(store.find(DEBT.commercialPaper, DEFAULT_UNIT, end));
      add(store.find(DEBT.shortTermBorrowings, DEFAULT_UNIT, end));
    }
  }
  return hits.length > 0 ? { val: total, hits } : null;
}

function emptyRecord(periodEnd: string): AnnualRecord {
  const values = {} as Record<NumericField, number | null>;
  for (const f of NUMERIC_FIELDS) values[f] = null;
  return {
    ...values,
    periodEnd,
    year: Number(periodEnd.slice(0, 4)),
    provenance: {},
    issues: [],
    usable: true,
  };
}

function buildRecord(
  store: AsOfStore,
  end: string,
  chosen: Partial<Record<NumericField, Candidate>>,
  options: AsOfOptions,
): AnnualRecord {
  const rec = emptyRecord(end);
  const policy = options.tagPolicy ?? "fallback";
  let revenueHit: Hit | null = null;
  /** The hit used for each field, so derived fields can cite their components. */
  const hitsByField: Partial<Record<NumericField, Hit>> = {};

  for (const field of NUMERIC_FIELDS) {
    if (field === "totalDebt") {
      const debt = findTotalDebt(store, end);
      if (debt) {
        rec.totalDebt = debt.val;
        rec.provenance.totalDebt = provenanceFrom(debt.hits, true);
      }
      continue;
    }
    const unit = UNIT_FOR[field] ?? DEFAULT_UNIT;
    const pick = chosen[field];
    let hit = pick ? store.get(pick.tag, unit, end) : null;
    const alt0 =
      field === "revenue"
        ? store.findPositiveFirst(CONCEPTS[field], unit, end)
        : store.find(CONCEPTS[field], unit, end);

    if (hit && field === "revenue" && hit.val <= 0 && alt0 && alt0.val > 0) {
      hit = null; // a positive value from another tag beats a zero
    }

    if (!hit) {
      const alt = alt0;
      if (alt) {
        if (policy === "fallback") {
          hit = alt;
          rec.issues.push(
            issue(
              "warn",
              "TAG_SWITCH",
              `${field}: series tag ${pick?.tag ?? "none"} has no value for ${end}; used ${alt.tag}.`,
            ),
          );
        } else {
          rec.issues.push(
            issue(
              "warn",
              "TAG_GAP",
              `${field}: series tag ${pick?.tag ?? "none"} has no value for ${end}; ${alt.tag} does, but it is not used.`,
            ),
          );
        }
      }
    }

    if (hit) {
      let val = hit.val;
      if (field === "sharesOutstanding" && options.adjustShares) {
        val = options.adjustShares(end, val, options.asOf, hit.filed, {
          filedDate: hit.firstFiled,
          value: hit.firstVal,
        });
      }
      rec[field] = val;
      rec.provenance[field] = provenanceFrom([hit], false);
      hitsByField[field] = hit;
      if (field === "revenue") revenueHit = hit;
    }
  }

  // Gross profit fallback: revenue - cost of revenue, from this record's own revenue.
  if (rec.grossProfit === null && revenueHit) {
    const cost = store.find(GROSS_PROFIT_COST_TAGS, DEFAULT_UNIT, end);
    if (cost) {
      rec.grossProfit = revenueHit.val - cost.val;
      rec.provenance.grossProfit = provenanceFrom([revenueHit, cost], true);
    }
  }

  // Total liabilities fallback: total assets - total equity, per period, when Liabilities is untagged.
  // About a third of industrial S&P 500 companies never tag it. The derived value can overstate liabilities
  // when the equity tag excludes noncontrolling interests or mezzanine equity exists. Skipped when negative
  // (equity above assets already makes the record unusable).
  if (rec.totalLiabilities === null) {
    const assetsHit = hitsByField.totalAssets;
    const equityHit = hitsByField.totalEquity;
    if (assetsHit && equityHit && assetsHit.val - equityHit.val >= 0) {
      rec.totalLiabilities = assetsHit.val - equityHit.val;
      rec.provenance.totalLiabilities = provenanceFrom(
        [assetsHit, equityHit],
        true,
      );
      rec.issues.push(
        issue(
          "warn",
          "LIABILITIES_DERIVED",
          `totalLiabilities: Liabilities is not tagged for ${end}; derived as total assets minus total equity (may include noncontrolling or mezzanine equity).`,
        ),
      );
    }
  }
  return rec;
}

/** Warn on a 2x or larger change in share count versus the last record that has one. */
function validateShares(records: AnnualRecord[]): void {
  let last: { end: string; val: number } | null = null;
  for (const r of records) {
    if (r.sharesOutstanding === null || r.sharesOutstanding <= 0) continue;
    if (last) {
      const ratio = r.sharesOutstanding / last.val;
      if (ratio >= 2 || ratio <= 0.5) {
        r.issues.push(
          issue(
            "warn",
            "SHARES_JUMP",
            `Shares changed ${ratio.toFixed(2)}x versus ${last.end}; probably a split or a tag change. Do not score on this value until split-adjusted.`,
          ),
        );
      }
    }
    last = { end: r.periodEnd, val: r.sharesOutstanding };
  }
}

/** Two records with the same calendar-year label (e.g. 52/53-week years ending Jan 1 and Dec 30). */
function validateYearLabels(records: AnnualRecord[]): void {
  const seen = new Map<number, string>();
  for (const r of records) {
    const first = seen.get(r.year);
    if (first) {
      r.issues.push(
        issue(
          "warn",
          "DUPLICATE_YEAR_LABEL",
          `Year label ${r.year} is also used by the record ending ${first}; key on periodEnd, not year.`,
        ),
      );
    } else {
      seen.set(r.year, r.periodEnd);
    }
  }
}

/**
 * Build annual records (oldest first) as they could have been known on `options.asOf`.
 * Pure function over stored fact rows.
 */
export function buildRecords(
  rows: FactRow[],
  options: AsOfOptions,
): AnnualRecord[] {
  const numYears = options.numYears ?? 10;
  const store = new AsOfStore(rows, options.asOf);

  // Fiscal periods are anchored on the income statement.
  const anchorEnds = new Set<string>([
    ...store.ends(CONCEPTS.netIncome, DEFAULT_UNIT),
    ...store.ends(CONCEPTS.revenue, DEFAULT_UNIT),
  ]);
  const ends = [...anchorEnds].sort().slice(-numYears);

  const chosen = chooseTags(store, ends);
  const records = ends.map((end) => buildRecord(store, end, chosen, options));

  for (const r of records) r.issues.push(...validateRecord(r));
  validateSeries(records, new Date(options.asOf));
  validateShares(records);
  validateYearLabels(records);
  for (const r of records)
    r.usable = !r.issues.some((i) => i.level === "error");
  return records;
}

/**
 * Latest first-public date among the given fields that have a value in this record.
 * Use this to find when a record's inputs were first public: a scorer passes only the fields it uses.
 * Fields that are null are ignored; the caller decides whether a null is acceptable.
 * Returns null when none of the fields has a value.
 */
export function latestFirstFiled(
  record: AnnualRecord,
  fields: readonly NumericField[],
): string | null {
  let latest: string | null = null;
  for (const f of fields) {
    if (record[f] === null) continue;
    const first = record.provenance[f]?.firstFiled;
    if (first && (latest === null || first > latest)) latest = first;
  }
  return latest;
}
