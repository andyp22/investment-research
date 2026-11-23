import {
  CONCEPTS,
  DEBT,
  DEFAULT_UNIT,
  GROSS_PROFIT_COST_TAGS,
  UNIT_FOR,
  type Candidate,
} from "./concepts";
import {
  NUMERIC_FIELDS,
  type AnnualRecord,
  type CompanyFacts,
  type ExtractOptions,
  type ExtractionResult,
  type Issue,
  type NumericField,
  type Provenance,
  type SecFact,
} from "./types";

const MS_PER_DAY = 86_400_000;
/** A fiscal year is 52 or 53 weeks (364 or 371 days); allow slack for calendar-year filers and odd cases. */
const ANNUAL_MIN_DAYS = 350;
const ANNUAL_MAX_DAYS = 380;
/** Annual reports only: 10-K, 10-K/A, 10-K405, ... Quarterly (10-Q) data is never used. */
const ANNUAL_FORM = /^10-K/i;

interface Hit {
  val: number;
  tag: string;
  end: string;
  filed: string;
  firstFiled: string;
  accn: string;
}

type Index = Map<string, Hit>;

function daysBetween(start: string, end: string): number {
  return (Date.parse(end) - Date.parse(start)) / MS_PER_DAY;
}

function hitFrom(tag: string, f: SecFact, firstFiled: string): Hit {
  return {
    val: f.val,
    tag,
    end: f.end,
    filed: f.filed,
    firstFiled,
    accn: f.accn,
  };
}

/**
 * Index one XBRL tag by period end date, keeping only annual 10-K values.
 *
 * The same period appears in several filings (a fiscal year shows up in the
 * 10-K for that year and again as a comparative in the next two 10-Ks), so for
 * each period end we keep the most recently filed value (it reflects restatements)
 * and remember the earliest filing date (when the number first became public).
 */
function buildIndex(
  facts: CompanyFacts,
  candidate: Candidate,
  unit: string,
): Index {
  const index: Index = new Map();
  const list = facts.facts["us-gaap"]?.[candidate.tag]?.units?.[unit];
  if (!list) return index;

  for (const f of list) {
    if (!ANNUAL_FORM.test(f.form)) continue;
    if (typeof f.val !== "number" || !Number.isFinite(f.val)) continue;

    if (candidate.kind === "duration") {
      if (!f.start) continue;
      const days = daysBetween(f.start, f.end);
      // This is the check that keeps quarterly and year-to-date values out of annual records.
      if (!(days >= ANNUAL_MIN_DAYS && days <= ANNUAL_MAX_DAYS)) continue;
    } else if (f.start) {
      continue;
    }

    const prev = index.get(f.end);
    if (!prev) {
      index.set(f.end, hitFrom(candidate.tag, f, f.filed));
      continue;
    }
    const isNewer =
      f.filed > prev.filed || (f.filed === prev.filed && f.accn > prev.accn);
    const firstFiled = f.filed < prev.firstFiled ? f.filed : prev.firstFiled;
    index.set(
      f.end,
      isNewer ? hitFrom(candidate.tag, f, firstFiled) : { ...prev, firstFiled },
    );
  }
  return index;
}

class FactStore {
  private cache = new Map<string, Index>();
  constructor(private readonly facts: CompanyFacts) {}

  private index(c: Candidate, unit: string): Index {
    const key = `${c.tag}|${c.kind}|${unit}`;
    let idx = this.cache.get(key);
    if (!idx) {
      idx = buildIndex(this.facts, c, unit);
      this.cache.set(key, idx);
    }
    return idx;
  }

  /** First candidate (in priority order) that has an annual value for this exact period end. */
  find(candidates: Candidate[], unit: string, end: string): Hit | null {
    for (const c of candidates) {
      const hit = this.index(c, unit).get(end);
      if (hit) return hit;
    }
    return null;
  }

  /** Every period end for which any candidate has an annual value. */
  ends(candidates: Candidate[], unit: string): string[] {
    const out = new Set<string>();
    for (const c of candidates)
      for (const end of this.index(c, unit).keys()) out.add(end);
    return [...out];
  }
}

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
 * Total debt = long-term debt (noncurrent) + current debt.
 * Excludes operating and finance lease liabilities. Returns null when no debt is reported
 * (which can mean "no debt" OR "not tagged"; treat as unknown, not zero).
 */
function findTotalDebt(
  store: FactStore,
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
    // "LongTermDebt" normally already includes current maturities, so only add short-term borrowings.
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
    availableDate: "",
    provenance: {},
    issues: [],
    usable: true,
  };
}

function buildRecord(store: FactStore, end: string): AnnualRecord {
  const rec = emptyRecord(end);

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
    const hit = store.find(CONCEPTS[field], unit, end);
    if (hit) {
      rec[field] = hit.val;
      rec.provenance[field] = provenanceFrom([hit], false);
    }
  }

  // Gross profit fallback: revenue - cost of revenue (many companies don't tag GrossProfit).
  if (rec.grossProfit === null && rec.revenue !== null) {
    const cost = store.find(GROSS_PROFIT_COST_TAGS, DEFAULT_UNIT, end);
    const revHit = store.find(CONCEPTS.revenue, DEFAULT_UNIT, end);
    if (cost && revHit) {
      rec.grossProfit = revHit.val - cost.val;
      rec.provenance.grossProfit = provenanceFrom([revHit, cost], true);
    }
  }

  rec.availableDate = Object.values(rec.provenance).reduce(
    (m, p) => (p && p.firstFiled > m ? p.firstFiled : m),
    "",
  );
  return rec;
}

const issue = (
  level: Issue["level"],
  code: string,
  message: string,
): Issue => ({ level, code, message });

/** Sanity checks on a single record. These catch mismatched-period data like what we saw from the library. */
export function validateRecord(r: AnnualRecord): Issue[] {
  const out: Issue[] = [];
  if (r.totalAssets === null)
    out.push(issue("error", "MISSING_TOTAL_ASSETS", "Total assets not found."));
  else if (r.totalAssets <= 0)
    out.push(
      issue("error", "NONPOSITIVE_ASSETS", "Total assets is zero or negative."),
    );
  if (r.netIncome === null)
    out.push(issue("error", "MISSING_NET_INCOME", "Net income not found."));
  if (r.revenue === null) {
    out.push(
      issue(
        "warn",
        "MISSING_REVENUE",
        "Revenue not found (normal for banks and insurers, which need separate handling).",
      ),
    );
  } else if (r.revenue <= 0) {
    out.push(
      issue("warn", "NONPOSITIVE_REVENUE", "Revenue is zero or negative."),
    );
  }

  if (
    r.revenue !== null &&
    r.grossProfit !== null &&
    r.grossProfit > r.revenue
  ) {
    out.push(
      issue(
        "error",
        "GROSS_PROFIT_EXCEEDS_REVENUE",
        "Gross profit is larger than revenue; periods are probably mismatched.",
      ),
    );
  }
  if (
    r.revenue !== null &&
    r.revenue > 0 &&
    r.netIncome !== null &&
    r.netIncome > r.revenue
  ) {
    out.push(
      issue(
        "warn",
        "NET_INCOME_EXCEEDS_REVENUE",
        "Net income exceeds revenue; check for one-off gains or mismatched data.",
      ),
    );
  }
  if (r.revenue !== null && r.ebit !== null && r.ebit > r.revenue) {
    out.push(
      issue(
        "error",
        "EBIT_EXCEEDS_REVENUE",
        "Operating income is larger than revenue.",
      ),
    );
  }
  if (
    r.totalAssets !== null &&
    r.currentAssets !== null &&
    r.currentAssets > r.totalAssets
  ) {
    out.push(
      issue(
        "error",
        "CURRENT_ASSETS_EXCEED_TOTAL",
        "Current assets exceed total assets.",
      ),
    );
  }
  if (r.totalAssets !== null && r.cash !== null && r.cash > r.totalAssets) {
    out.push(
      issue("error", "CASH_EXCEEDS_ASSETS", "Cash exceeds total assets."),
    );
  }
  if (
    r.totalAssets !== null &&
    r.totalEquity !== null &&
    r.totalEquity > r.totalAssets
  ) {
    out.push(
      issue("error", "EQUITY_EXCEEDS_ASSETS", "Equity exceeds total assets."),
    );
  }
  return out;
}

/** Checks that compare neighbouring years, or the series against today's date. */
export function validateSeries(records: AnnualRecord[], asOf: Date): void {
  for (let k = 1; k < records.length; k++) {
    const prev = records[k - 1]!;
    const cur = records[k]!;
    const gap = daysBetween(prev.periodEnd, cur.periodEnd);
    if (gap > 400) {
      cur.issues.push(
        issue(
          "warn",
          "YEAR_GAP",
          `${Math.round(gap)} days since the previous record (${prev.periodEnd}); a fiscal year may be missing.`,
        ),
      );
    } else if (gap < 330) {
      cur.issues.push(
        issue(
          "warn",
          "SHORT_INTERVAL",
          `Only ${Math.round(gap)} days since the previous record (${prev.periodEnd}).`,
        ),
      );
    }
    if (prev.revenue && cur.revenue && prev.revenue > 0 && cur.revenue > 0) {
      const ratio = cur.revenue / prev.revenue;
      if (ratio > 3 || ratio < 1 / 3) {
        cur.issues.push(
          issue(
            "warn",
            "REVENUE_JUMP",
            `Revenue changed by ${ratio.toFixed(2)}x versus the previous year; verify the data.`,
          ),
        );
      }
    }
  }
  const newest = records[records.length - 1];
  if (newest) {
    const age = (asOf.getTime() - Date.parse(newest.periodEnd)) / MS_PER_DAY;
    // A 10-K normally appears within ~90 days of year end, so >15 months old means a recent year is missing.
    if (age > 455) {
      newest.issues.push(
        issue(
          "warn",
          "STALE_SERIES",
          `Newest annual record ended ${newest.periodEnd}; a more recent 10-K may be missing.`,
        ),
      );
    }
  }
}

/**
 * Convert raw SEC company facts into clean annual records (oldest first).
 *
 * This is a pure function: no network, no database. All inputs and outputs are plain data,
 * which makes it easy to test and to re-run against stored raw JSON.
 */
export function extractAnnualRecords(
  facts: CompanyFacts,
  options: ExtractOptions = {},
): ExtractionResult {
  const numYears = options.numYears ?? 10;
  const asOf = options.asOf ?? new Date();
  const store = new FactStore(facts);

  // Fiscal periods are anchored on the income statement: any period with annual revenue or net income.
  const anchorEnds = new Set<string>([
    ...store.ends(CONCEPTS.netIncome, DEFAULT_UNIT),
    ...store.ends(CONCEPTS.revenue, DEFAULT_UNIT),
  ]);
  const ends = [...anchorEnds].sort().slice(-numYears);

  const records = ends.map((end) => buildRecord(store, end));
  for (const r of records) r.issues.push(...validateRecord(r));
  validateSeries(records, asOf);
  for (const r of records)
    r.usable = !r.issues.some((i) => i.level === "error");

  return { cik: facts.cik, entityName: facts.entityName, records };
}

export type FinRatiosAnnual = { year: string } & Partial<
  Record<NumericField, number>
>;

/**
 * Shape usable records for fin-ratios: oldest first, unusable records dropped,
 * missing values omitted rather than set to null/undefined.
 * Check the result against the installed package's types before passing it to a scorer.
 */
export function toFinRatiosSeries(records: AnnualRecord[]): FinRatiosAnnual[] {
  return records
    .filter((r) => r.usable)
    .sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1))
    .map((r) => {
      const out: FinRatiosAnnual = { year: String(r.year) };
      for (const f of NUMERIC_FIELDS) {
        const v = r[f];
        if (v !== null) out[f] = v;
      }
      return out;
    });
}
