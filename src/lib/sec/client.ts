import {
  assertShape,
  companyFactsSchema,
  submissionsSchema,
  tickerListSchema,
} from "./schemas";
import type { CompanyFacts, SubmissionsSummary, TickerEntry } from "./types";

export class SecHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(
      status === 403
        ? `SEC returned 403 for ${url}. Check that your User-Agent includes your name and email.`
        : `SEC request failed: ${status} ${url}`,
    );
    this.name = "SecHttpError";
  }
}

export interface SecClientOptions {
  /** Required by the SEC, e.g. "Jane Doe jane@example.com". */
  userAgent: string;
  /** Minimum gap between requests. 150ms is about 6-7 req/s, safely under the SEC's 10 req/s limit. */
  minIntervalMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const FACTS_URL = (cik: number) =>
  `https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`;

const SUBMISSIONS_URL = (cik: number) =>
  `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`;

/** SEC uses "BRK-B"; many sources write "BRK.B". */
export function normalizeTicker(ticker: string): string {
  return ticker.trim().toUpperCase().replace(/\./g, "-");
}

export class SecClient {
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private lastRequestAt = 0;
  private queue: Promise<void> = Promise.resolve();
  private tickerMap: Promise<Map<string, TickerEntry>> | null = null;

  constructor(opts: SecClientOptions) {
    if (!opts.userAgent || !opts.userAgent.includes("@")) {
      throw new Error(
        'SEC requires a User-Agent with contact info, e.g. "Jane Doe jane@example.com".',
      );
    }
    this.userAgent = opts.userAgent;
    this.minIntervalMs = opts.minIntervalMs ?? 150;
    this.maxRetries = opts.maxRetries ?? 4;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** Serialises requests so concurrent callers still respect the rate limit. */
  private throttle(): Promise<void> {
    const next = this.queue.then(async () => {
      const wait = this.lastRequestAt + this.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastRequestAt = Date.now();
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async getJson<T>(url: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      const res = await this.fetchImpl(url, {
        headers: { "User-Agent": this.userAgent, Accept: "application/json" },
      });
      if (res.ok) return (await res.json()) as T;

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < this.maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const delay = retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
        await sleep(delay);
        continue;
      }
      throw new SecHttpError(res.status, url);
    }
  }

  /** Ticker -> CIK map. Fetched once per client instance. */
  getTickerMap(): Promise<Map<string, TickerEntry>> {
    if (!this.tickerMap) {
      this.tickerMap = this.getJson<unknown>(TICKERS_URL).then((body) => {
        const raw = assertShape<
          Record<string, { cik_str: number; ticker: string; title: string }>
        >(tickerListSchema, body, TICKERS_URL);
        const map = new Map<string, TickerEntry>();
        for (const row of Object.values(raw)) {
          map.set(row.ticker.toUpperCase(), {
            cik: row.cik_str,
            ticker: row.ticker.toUpperCase(),
            name: row.title,
          });
        }
        return map;
      });
      // Don't cache a failure.
      this.tickerMap.catch(() => {
        this.tickerMap = null;
      });
    }
    return this.tickerMap;
  }

  async lookupTicker(ticker: string): Promise<TickerEntry | null> {
    const map = await this.getTickerMap();
    return map.get(normalizeTicker(ticker)) ?? null;
  }

  async getCompanyFacts(cik: number): Promise<CompanyFacts> {
    const url = FACTS_URL(cik);
    return assertShape<CompanyFacts>(
      companyFactsSchema,
      await this.getJson<unknown>(url),
      url,
    );
  }

  /** Company profile, including SIC industry code. */
  async getSubmissions(cik: number): Promise<SubmissionsSummary> {
    const url = SUBMISSIONS_URL(cik);
    const raw = assertShape<{
      name: string | null;
      sic: string | number | null;
      sicDescription: string | null;
      exchanges: (string | null)[];
      tickers: string[];
    }>(submissionsSchema, await this.getJson<unknown>(url), url);
    return {
      cik,
      name: raw.name,
      sic: raw.sic ? String(raw.sic) : null,
      sicDescription: raw.sicDescription,
      exchanges: raw.exchanges,
      tickers: raw.tickers,
    };
  }
}
