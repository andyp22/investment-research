/**
 * Request throttle for the Tiingo free tier. Pure: no DB, no network, no clock.
 * The caller passes the past request times and the current time.
 *
 * Limits: 50 requests/hour and 1,000/day (Tiingo product pages, checked 2026-11-22).
 *
 * Both windows are ROLLING. A rolling limit also satisfies a fixed clock-hour limit,
 * because every clock hour is one 60-minute window. So we stay safe whichever
 * way Tiingo counts. `[inferred]`
 *
 * The caller must load request times from a durable log, so a restart cannot reset the count.
 * Count every request that reached Tiingo, including 404 and 429 responses.
 */

export interface ThrottleLimits {
  requestsPerHour: number;
  requestsPerDay: number;
}

export const TIINGO_FREE_LIMITS: ThrottleLimits = {
  requestsPerHour: 50,
  requestsPerDay: 1000,
};

export const ONE_HOUR_MS = 3_600_000;
export const ONE_DAY_MS = 86_400_000;

/** Extra wait added when a wait is needed, so we never fire on the exact boundary. */
export const DEFAULT_SAFETY_MARGIN_MS = 1000;

function waitForWindow(
  sortedRequestTimesMs: readonly number[],
  nowMs: number,
  windowMs: number,
  limit: number,
): number {
  const windowStartMs = nowMs - windowMs;
  const timesInWindow = sortedRequestTimesMs.filter(
    (requestTimeMs) => requestTimeMs > windowStartMs,
  );
  if (timesInWindow.length < limit) return 0;
  // After this request leaves the window, the count drops below the limit.
  const releasingRequestMs = timesInWindow[timesInWindow.length - limit]!;
  return Math.max(0, releasingRequestMs + windowMs - nowMs);
}

/**
 * Milliseconds to wait before the next request. Zero means go now.
 * Times are epoch milliseconds. They may be in any order.
 */
export function msUntilNextRequest(
  requestTimesMs: readonly number[],
  nowMs: number,
  limits: ThrottleLimits = TIINGO_FREE_LIMITS,
  safetyMarginMs: number = DEFAULT_SAFETY_MARGIN_MS,
): number {
  const sortedTimesMs = [...requestTimesMs].sort(
    (first, second) => first - second,
  );
  const hourWaitMs = waitForWindow(
    sortedTimesMs,
    nowMs,
    ONE_HOUR_MS,
    limits.requestsPerHour,
  );
  const dayWaitMs = waitForWindow(
    sortedTimesMs,
    nowMs,
    ONE_DAY_MS,
    limits.requestsPerDay,
  );
  const waitMs = Math.max(hourWaitMs, dayWaitMs);
  return waitMs > 0 ? waitMs + safetyMarginMs : 0;
}
