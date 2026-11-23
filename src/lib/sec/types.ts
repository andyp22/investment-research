/** Raw shapes returned by https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json */

export interface SecFact {
  /** Present for duration facts (income statement, cash flow). Absent for instant facts (balance sheet). */
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number;
  fp?: string;
  form: string;
  /** Date the filing containing this value was filed with the SEC (YYYY-MM-DD). */
  filed: string;
  frame?: string;
}

export interface SecConcept {
  label?: string;
  units: Record<string, SecFact[]>;
}

export interface CompanyFacts {
  cik: number;
  entityName: string;
  facts: Record<string, Record<string, SecConcept>>;
}

export interface TickerEntry {
  cik: number;
  ticker: string;
  name: string;
}

/** Fields that fin-ratios' annual records use. */
export const NUMERIC_FIELDS = [
  "revenue",
  "grossProfit",
  "ebit",
  "ebt",
  "netIncome",
  "incomeTaxExpense",
  "interestExpense",
  "totalAssets",
  "totalEquity",
  "totalDebt",
  "cash",
  "currentAssets",
  "currentLiabilities",
  "capex",
  "depreciation",
  "operatingCashFlow",
  "accountsReceivable",
  "dividendsPaid",
  "sharesOutstanding",
] as const;

export type NumericField = (typeof NUMERIC_FIELDS)[number];

export interface Provenance {
  /** XBRL tag(s) the value came from. Several tags means the value was combined (e.g. total debt). */
  tags: string[];
  /** Filing date of the filing whose value we used (the latest filing that reported this period). */
  filed: string;
  /**
   * Date this value was FIRST publicly reported (earliest 10-K containing this period).
   * Use this, not `filed`, to avoid look-ahead bias.
   */
  firstFiled: string;
  accn: string;
  /** True when computed from other tags rather than read directly. */
  derived: boolean;
}

export type IssueLevel = "error" | "warn";

export interface Issue {
  level: IssueLevel;
  code: string;
  message: string;
}

export type AnnualRecord = {
  /** Fiscal period end date, YYYY-MM-DD. This is the true key for the record. */
  periodEnd: string;
  /** Calendar year of periodEnd. A label only: fiscal-year naming conventions vary by company. */
  year: number;
  /** Earliest date on which every value in this record had been publicly reported. */
  /**
   * @deprecated Record-level date; one late field delays the whole record. Only set by the legacy
   * extractAnnualRecords path. Use per-field `provenance[f].firstFiled` or `latestFirstFiled()` (asof.ts).
   */
  availableDate?: string;
  provenance: Partial<Record<NumericField, Provenance>>;
  issues: Issue[];
  /** False if any error-level issue was found. Unusable records should not be scored. */
  usable: boolean;
} & Record<NumericField, number | null>;

export interface ExtractionResult {
  cik: number;
  entityName: string;
  /** Oldest first. */
  records: AnnualRecord[];
}

export interface ExtractOptions {
  /** Maximum number of most recent fiscal years to return. Default 10. */
  numYears?: number;
  /** "Now", used for staleness checks. Default: current time. */
  asOf?: Date;
}

/** The few fields we use from https://data.sec.gov/submissions/CIK##########.json */
export interface SubmissionsSummary {
  cik: number;
  name: string | null;
  /** Four-digit Standard Industrial Classification code, e.g. "6021" (national banks). */
  sic: string | null;
  sicDescription: string | null;
  exchanges: string[];
  tickers: string[];
}
