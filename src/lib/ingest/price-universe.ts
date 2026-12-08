import type { AnnualRecord } from "../sec/types";
import type { ScoringRoute } from "./classify";

/**
 * Which companies get price data, decided from data instead of a hand-edited list.
 * Pure: no DB, no network. The caller builds each company's as-of records (fallback tag policy)
 * and passes them in; scripts/price-universe.ts does that from the DB.
 *
 * Rules (see CONTEXT.md, "Price universe selection"):
 * 1. Route is not "excluded".
 * 2. Newest record is usable (no error-level issue).
 * 3. At least `minUsableRecords` usable records (default 3).
 * 4. Budget guard under the monthly symbol cap, with a reserve for index changes.
 *    Always kept: the always-include symbols (SPY) and companies with an open position
 *    (exit rules need prices whatever the fundamentals look like). Symbols already fetched this
 *    month stay in (assumption: they count once per month). New symbols are added by most
 *    usable records first, until the capacity is used.
 * 5. STALE_SERIES is an alert, not an exclusion.
 */

/** Tiingo free tier: 500 unique symbols per month (confirmed on its pricing page). */
export const SYMBOL_CAP = 500;

export interface PriceUniverseCandidate {
  ticker: string;
  route: ScoringRoute;
  /** As-of annual records, oldest first, built with the fallback tag policy. */
  records: Pick<AnnualRecord, "usable" | "issues">[];
  /** Already fetched this month, so it already counts toward the monthly cap. */
  fetchedThisMonth?: boolean;
  /** An open position needs prices for its exit rules. */
  hasOpenPosition?: boolean;
}

export interface PriceUniverseOptions {
  /** Default 500. */
  maxSymbols?: number;
  /** Symbols kept free for index changes and ad-hoc lookups. Default 5. */
  reserve?: number;
  /** Default 3. */
  minUsableRecords?: number;
  /** Benchmarks that always get prices. Default ["SPY"]. */
  alwaysInclude?: string[];
}

export type DropCode =
  | "ROUTE_EXCLUDED"
  | "NO_RECORDS"
  | "NEWEST_UNUSABLE"
  | "TOO_FEW_USABLE"
  | "OVER_BUDGET";

export interface Dropped {
  ticker: string;
  code: DropCode;
  detail: string;
}

export interface UniverseAlert {
  ticker: string;
  code: "STALE_SERIES" | "POSITION_NOT_SCORABLE";
  detail: string;
}

export interface PriceUniverseResult {
  /** Sorted. Includes the always-include symbols. */
  tickers: string[];
  dropped: Dropped[];
  alerts: UniverseAlert[];
  budget: {
    maxSymbols: number;
    /** maxSymbols minus the reserve. */
    capacity: number;
    selected: number;
    /** Forced and already-fetched symbols alone exceed the capacity; no new symbol was added. */
    overCapacity: boolean;
  };
}

interface Ineligible {
  code: DropCode;
  detail: string;
}

function ineligibility(
  candidate: PriceUniverseCandidate,
  minUsableRecords: number,
): Ineligible | null {
  if (candidate.route === "excluded") {
    return { code: "ROUTE_EXCLUDED", detail: "scoring route is excluded" };
  }
  const newest = candidate.records[candidate.records.length - 1];
  if (!newest) return { code: "NO_RECORDS", detail: "no annual records" };
  if (!newest.usable) {
    const errors = newest.issues
      .filter((issue) => issue.level === "error")
      .map((issue) => issue.code)
      .join(",");
    return {
      code: "NEWEST_UNUSABLE",
      detail: `newest record unusable (${errors})`,
    };
  }
  const usable = candidate.records.filter((record) => record.usable).length;
  if (usable < minUsableRecords) {
    return {
      code: "TOO_FEW_USABLE",
      detail: `${usable} usable record(s), minimum ${minUsableRecords}`,
    };
  }
  return null;
}

export function selectPriceUniverse(
  candidates: PriceUniverseCandidate[],
  options: PriceUniverseOptions = {},
): PriceUniverseResult {
  const maxSymbols = options.maxSymbols ?? SYMBOL_CAP;
  const reserve = options.reserve ?? 5;
  const minUsableRecords = options.minUsableRecords ?? 3;
  const always = new Set(
    (options.alwaysInclude ?? ["SPY"]).map((symbol) => symbol.toUpperCase()),
  );
  const capacity = maxSymbols - reserve;

  const dropped: Dropped[] = [];
  const alerts: UniverseAlert[] = [];
  const forced = new Set<string>(always);
  const alreadyFetched: string[] = [];
  const fresh: { ticker: string; usable: number }[] = [];
  const byTicker = new Map<string, PriceUniverseCandidate>();

  for (const candidate of candidates) {
    const ticker = candidate.ticker.toUpperCase();
    if (always.has(ticker)) continue;
    byTicker.set(ticker, candidate);
    const problem = ineligibility(candidate, minUsableRecords);

    if (candidate.hasOpenPosition) {
      forced.add(ticker);
      if (problem) {
        alerts.push({
          ticker,
          code: "POSITION_NOT_SCORABLE",
          detail: `open position, but ${problem.detail}`,
        });
      }
      continue;
    }
    if (problem) {
      dropped.push({ ticker, ...problem });
      continue;
    }
    if (candidate.fetchedThisMonth) alreadyFetched.push(ticker);
    else
      fresh.push({ ticker, usable: candidate.records.filter((record) => record.usable).length });
  }

  const selected = new Set<string>([...forced, ...alreadyFetched]);
  fresh.sort((first, second) => second.usable - first.usable || (first.ticker < second.ticker ? -1 : 1));
  for (const entry of fresh) {
    if (selected.size < capacity) {
      selected.add(entry.ticker);
    } else {
      dropped.push({
        ticker: entry.ticker,
        code: "OVER_BUDGET",
        detail: `over the symbol budget (capacity ${capacity}); ${entry.usable} usable record(s)`,
      });
    }
  }

  for (const ticker of selected) {
    const candidate = byTicker.get(ticker);
    const newest = candidate?.records[candidate.records.length - 1];
    if (newest?.issues.some((issue) => issue.code === "STALE_SERIES")) {
      alerts.push({
        ticker,
        code: "STALE_SERIES",
        detail: "newest annual record is old; a recent 10-K may be missing",
      });
    }
  }

  const byTickerAsc = (first: { ticker: string }, second: { ticker: string }) =>
    first.ticker < second.ticker ? -1 : first.ticker > second.ticker ? 1 : 0;
  return {
    tickers: [...selected].sort(),
    dropped: dropped.sort(byTickerAsc),
    alerts: alerts.sort(byTickerAsc),
    budget: {
      maxSymbols,
      capacity,
      selected: selected.size,
      overCapacity: selected.size > capacity,
    },
  };
}
