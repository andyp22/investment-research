/**
 * Minimal Tiingo client. One request, one ticker, daily CSV.
 * It does not throttle and does not retry. The job does both.
 * It never throws on an HTTP error or a network failure: the caller needs the status.
 * httpStatus 0 means the request failed before a response arrived.
 *
 * The URL and header match scripts/price-spike.ts, which passed on 13 tickers.
 */

export interface TiingoDailyRequest {
  symbol: string;
  /** "YYYY-MM-DD" */
  startDate: string;
  /** "YYYY-MM-DD" */
  endDate: string;
  apiKey: string;
  /** Default 60 seconds. */
  timeoutMs?: number;
  /** For tests. Default: global fetch. */
  fetchImplementation?: typeof fetch;
}

export interface TiingoDailyResponse {
  httpStatus: number;
  /** The CSV on success. An error message or error body otherwise. */
  body: string;
}

export async function fetchTiingoDailyCsv(
  request: TiingoDailyRequest,
): Promise<TiingoDailyResponse> {
  const fetchImplementation = request.fetchImplementation ?? fetch;
  const url =
    `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(request.symbol)}/prices` +
    `?startDate=${request.startDate}&endDate=${request.endDate}&format=csv`;
  try {
    const response = await fetchImplementation(url, {
      headers: { Authorization: `Token ${request.apiKey}` },
      signal: AbortSignal.timeout(request.timeoutMs ?? 60_000),
    });
    return { httpStatus: response.status, body: await response.text() };
  } catch (error) {
    return {
      httpStatus: 0,
      body: error instanceof Error ? error.message : String(error),
    };
  }
}
