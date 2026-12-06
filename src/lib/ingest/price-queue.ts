/**
 * Which symbols to fetch, in which order, and when to stop a run. Pure: no DB, no network.
 *
 * Skip rule (owner approved 2026-12-05, replaces the 12 hour window):
 * - The job fetches SPY first, every run. SPY's newest bar is the target date.
 * - A symbol is current when its newest stored bar is at or after the target date.
 *   The job skips current symbols without a request.
 * - A symbol that fetched fine but stays 5 or more calendar days behind the target is a likely
 *   delisting (AES, 2026-12-02). It leaves the queue and is retried once a week.
 * Why not a time window: a window depends on when each pass starts. On 2026-12-05 a 12 hour
 * window skipped 39 symbols that the previous pass had fetched before the close.
 */

export const BENCHMARK_SYMBOL = "SPY";

export const MAX_CONSECUTIVE_ERRORS = 5;

/**
 * About 3 trading days behind the target. The author's choice. The owner approved "3 stale
 * passes"; this measures the same thing from the data, because no pass counter is stored.
 */
export const LIKELY_DELISTED_AFTER_DAYS = 5;

/** A likely delisted symbol is asked for again after this many days. A halted stock may resume. */
export const DELISTED_RETRY_DAYS = 7;

export interface QueueEntry {
  symbol: string;
  /** Newest stored bar date, or null when nothing is stored yet. */
  newestStoredDate: string | null;
  lastAttemptAt: Date | null;
  lastOutcome: string | null;
}

export interface FetchQueue {
  /** Symbols to consider, in order. The job skips current ones inside its loop. */
  queue: string[];
  /** Every symbol flagged as a likely delisting, including those retried this run. */
  likelyDelisted: string[];
}

/** Whole calendar days from `earlierDate` to `laterDate`, both "YYYY-MM-DD". */
export function daysBetween(earlierDate: string, laterDate: string): number {
  return Math.round(
    (Date.parse(`${laterDate}T00:00:00Z`) -
      Date.parse(`${earlierDate}T00:00:00Z`)) /
      86_400_000,
  );
}

/** True when the symbol already has the target bar. Unknown dates are never current. */
export function isCurrent(
  newestStoredDate: string | null,
  targetDate: string | null,
): boolean {
  return (
    newestStoredDate !== null &&
    targetDate !== null &&
    newestStoredDate >= targetDate
  );
}

/**
 * A symbol whose last fetch succeeded, yet whose newest bar stays far behind the target.
 * The benchmark and symbols with no stored bars are never flagged.
 */
export function isLikelyDelisted(
  entry: QueueEntry,
  targetDate: string | null,
  afterDays: number = LIKELY_DELISTED_AFTER_DAYS,
): boolean {
  if (entry.symbol === BENCHMARK_SYMBOL) return false;
  if (targetDate === null || entry.newestStoredDate === null) return false;
  if (entry.lastOutcome !== "ok" && entry.lastOutcome !== "empty") return false;
  return daysBetween(entry.newestStoredDate, targetDate) >= afterDays;
}

function sortRank(entry: QueueEntry): number {
  if (entry.symbol === BENCHMARK_SYMBOL) return 0;
  return entry.newestStoredDate === null ? 1 : 2;
}

/**
 * Order: the benchmark first, then symbols with no stored bars, then the stalest series first.
 * Ties break by symbol, so the order is stable. `targetDate` is an estimate here: SPY's newest
 * stored bar from the previous run. Flagging a delisting therefore lags the live target by one
 * run. That is safe: it only delays the flag.
 */
export function buildFetchQueue(
  entries: readonly QueueEntry[],
  targetDate: string | null,
  now: Date,
): FetchQueue {
  const retryCutoffMs = now.getTime() - DELISTED_RETRY_DAYS * 86_400_000;
  const likelyDelisted: string[] = [];
  const waiting: QueueEntry[] = [];

  for (const entry of entries) {
    if (isLikelyDelisted(entry, targetDate)) {
      likelyDelisted.push(entry.symbol);
      const retryDue =
        entry.lastAttemptAt === null ||
        entry.lastAttemptAt.getTime() <= retryCutoffMs;
      if (!retryDue) continue;
    }
    waiting.push(entry);
  }

  waiting.sort((first, second) => {
    const rankDifference = sortRank(first) - sortRank(second);
    if (rankDifference !== 0) return rankDifference;
    if (
      sortRank(first) === 2 &&
      first.newestStoredDate !== second.newestStoredDate
    ) {
      return first.newestStoredDate! < second.newestStoredDate! ? -1 : 1;
    }
    return first.symbol < second.symbol
      ? -1
      : first.symbol > second.symbol
        ? 1
        : 0;
  });

  return {
    queue: waiting.map((entry) => entry.symbol),
    likelyDelisted: likelyDelisted.sort(),
  };
}

export type StopReason =
  | "RATE_LIMITED"
  | "AUTH_ERROR"
  | "TOO_MANY_ERRORS"
  /** SPY would be a symbol over the monthly cap. Without SPY there is no target date. */
  | "BENCHMARK_OVER_BUDGET";

/**
 * A 429 means our throttle is wrong, so we stop at once instead of sending more.
 * An auth error will repeat for every symbol, so we stop too.
 */
export function runStopReason(
  httpStatus: number,
  consecutiveErrors: number,
  maxConsecutiveErrors: number = MAX_CONSECUTIVE_ERRORS,
): StopReason | null {
  if (httpStatus === 429) return "RATE_LIMITED";
  if (httpStatus === 401 || httpStatus === 403) return "AUTH_ERROR";
  if (consecutiveErrors >= maxConsecutiveErrors) return "TOO_MANY_ERRORS";
  return null;
}
