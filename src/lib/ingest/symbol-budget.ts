/**
 * Monthly symbol budget for the Tiingo free tier (500 unique symbols per month). Pure: no DB, no network.
 *
 * Month rule: calendar month (owner decision 2026-12-02). We assume the month is in UTC. `[unchecked]`
 * Near a month boundary, wait a few hours before the first fetch of the new month.
 *
 * Counting rules (owner-reported 2026-12-02, unchecked at the vendor):
 * - 200 with rows: counts.
 * - 200 with no rows: counts.
 * - 404 (unknown ticker): does not count.
 * - 429 (rate limited) and 401 (auth): do not count.
 * Our choice, not the owner's: any other result (5xx, 400, 403 treated below, network failure)
 * counts. Over-counting costs one slot. Under-counting risks passing the cap.
 */

export const TIINGO_SYMBOL_CAP = 500;

export type FetchOutcome =
  | "ok"
  | "empty"
  | "not_found"
  | "rate_limited"
  | "auth_error"
  | "error";

export interface FetchClassification {
  outcome: FetchOutcome;
  countsTowardCap: boolean;
}

/** Use httpStatus 0 for a network failure that never reached Tiingo. */
export function classifyFetchOutcome(
  httpStatus: number,
  rowCount: number,
): FetchClassification {
  if (httpStatus === 200) {
    return rowCount > 0
      ? { outcome: "ok", countsTowardCap: true }
      : { outcome: "empty", countsTowardCap: true };
  }
  if (httpStatus === 404)
    return { outcome: "not_found", countsTowardCap: false };
  if (httpStatus === 429) {
    return { outcome: "rate_limited", countsTowardCap: false };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return { outcome: "auth_error", countsTowardCap: false };
  }
  return { outcome: "error", countsTowardCap: true };
}

/** Calendar month in UTC, "YYYY-MM". */
export function currentFetchMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** The columns of `price_fetch_state` that the budget needs. */
export interface FetchStateEntry {
  symbol: string;
  fetchMonth: string;
  countsTowardCap: boolean;
}

/** Symbols that already count in this month. Includes removed index members. Upper case. */
export function symbolsCountedInMonth(
  entries: readonly FetchStateEntry[],
  fetchMonth: string,
): Set<string> {
  const counted = new Set<string>();
  for (const entry of entries) {
    if (entry.fetchMonth === fetchMonth && entry.countsTowardCap) {
      counted.add(entry.symbol.toUpperCase());
    }
  }
  return counted;
}

export interface SymbolBudget {
  counted: number;
  cap: number;
  remaining: number;
}

export function symbolBudget(
  entries: readonly FetchStateEntry[],
  fetchMonth: string,
  cap: number = TIINGO_SYMBOL_CAP,
): SymbolBudget {
  const counted = symbolsCountedInMonth(entries, fetchMonth).size;
  return { counted, cap, remaining: Math.max(0, cap - counted) };
}

/**
 * True when a fetch cannot push the month over the cap.
 * A symbol that already counts is always allowed. A new symbol needs a free slot.
 */
export function canFetchSymbol(
  symbol: string,
  entries: readonly FetchStateEntry[],
  fetchMonth: string,
  cap: number = TIINGO_SYMBOL_CAP,
): boolean {
  const counted = symbolsCountedInMonth(entries, fetchMonth);
  if (counted.has(symbol.toUpperCase())) return true;
  return counted.size < cap;
}
