import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeTicker, SecClient, SecHttpError } from "./client";

const USER_AGENT = "Test Person test@example.com";

interface FakeResponseInit {
  status?: number;
  body?: unknown;
  retryAfter?: string;
}

/** An empty body that passes both the companyfacts and the submissions shape. */
const EMPTY_BODY = { facts: {}, name: null, sic: null, sicDescription: null, exchanges: [], tickers: [] };

function fakeResponse({ status = 200, body = EMPTY_BODY, retryAfter }: FakeResponseInit = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === "retry-after" ? (retryAfter ?? null) : null) },
    json: async () => body,
  } as unknown as Response;
}

/** A fetch that returns the given responses in order and records when each call happened. */
function scriptedFetch(...responses: Response[]) {
  const calls: { url: string; init: RequestInit | undefined; at: number }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init, at: Date.now() });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return next!;
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, spy: fetchImpl };
}

const makeClient = (fetchImpl: typeof fetch, extra: { minIntervalMs?: number; maxRetries?: number } = {}) =>
  new SecClient({ userAgent: USER_AGENT, fetchImpl, minIntervalMs: 0, ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

/** Run a client call to the end while fake time moves forward. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const outcome = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(120_000);
  const result = await outcome;
  if ("error" in result) throw result.error;
  return result.value;
}

describe("normalizeTicker", () => {
  it.each([
    ["brk.b", "BRK-B"],
    [" aapl ", "AAPL"],
    ["BF.B", "BF-B"],
    ["a.b.c", "A-B-C"],
    ["BRK-B", "BRK-B"],
  ])("%j becomes %j", (input, expected) => {
    expect(normalizeTicker(input)).toBe(expected);
  });
});

describe("SecClient: construction", () => {
  it.each([["", "empty"], ["Test Person", "no email"]])("refuses a User-Agent that is %s", (userAgent) => {
    expect(() => new SecClient({ userAgent })).toThrow(/User-Agent/);
  });

  it("accepts a User-Agent with an email", () => {
    expect(() => new SecClient({ userAgent: USER_AGENT })).not.toThrow();
  });
});

describe("SecClient: requests", () => {
  it("sends the User-Agent and Accept headers", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse({ body: { cik: 1, entityName: "X", facts: {} } }));
    await settle(makeClient(fetchImpl).getCompanyFacts(1));
    expect(calls[0]!.init).toMatchObject({
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
  });

  it("pads the CIK to ten digits in the facts and submissions URLs", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse());
    const client = makeClient(fetchImpl);
    await settle(client.getCompanyFacts(320193));
    await settle(client.getSubmissions(5));
    expect(calls[0]!.url).toBe("https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json");
    expect(calls[1]!.url).toBe("https://data.sec.gov/submissions/CIK0000000005.json");
  });

  it("returns the parsed body of the facts call", async () => {
    const body = { cik: 7, entityName: "Seven", facts: {} };
    const { fetchImpl } = scriptedFetch(fakeResponse({ body }));
    expect(await settle(makeClient(fetchImpl).getCompanyFacts(7))).toEqual(body);
  });
});

describe("SecClient: rate limit", () => {
  it("waits the minimum interval between two requests", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse());
    const client = makeClient(fetchImpl, { minIntervalMs: 150 });
    await settle(Promise.all([client.getCompanyFacts(1), client.getCompanyFacts(2)]));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(150);
  });

  it("spaces concurrent callers one after the other, never in a burst", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse());
    const client = makeClient(fetchImpl, { minIntervalMs: 200 });
    await settle(Promise.all([1, 2, 3, 4].map((cik) => client.getCompanyFacts(cik))));
    const gaps = calls.slice(1).map((call, index) => call.at - calls[index]!.at);
    expect(gaps).toHaveLength(3);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(200);
  });

  it("keeps the order in which callers asked", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse());
    const client = makeClient(fetchImpl, { minIntervalMs: 50 });
    await settle(Promise.all([11, 22, 33].map((cik) => client.getCompanyFacts(cik))));
    expect(calls.map((call) => call.url.match(/CIK0*(\d+)/)![1])).toEqual(["11", "22", "33"]);
  });

  it("does not wait when the interval is zero", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse());
    const client = makeClient(fetchImpl, { minIntervalMs: 0 });
    await settle(Promise.all([client.getCompanyFacts(1), client.getCompanyFacts(2)]));
    expect(calls[1]!.at - calls[0]!.at).toBe(0);
  });
});

describe("SecClient: failures and retries", () => {
  it.each([429, 500, 502, 503])("retries a %i and then succeeds", async (status) => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ status }), fakeResponse({ body: { facts: {}, ok: true } }));
    const result = await settle(makeClient(fetchImpl).getCompanyFacts(1));
    expect(result).toEqual({ facts: {}, ok: true });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it.each([400, 401, 403, 404])("does not retry a %i", async (status) => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ status }));
    await expect(settle(makeClient(fetchImpl).getCompanyFacts(1))).rejects.toMatchObject({
      name: "SecHttpError",
      status,
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("backs off 1s, 2s, 4s without a Retry-After header", async () => {
    const { fetchImpl, calls } = scriptedFetch(
      fakeResponse({ status: 503 }),
      fakeResponse({ status: 503 }),
      fakeResponse({ status: 503 }),
      fakeResponse(),
    );
    await settle(makeClient(fetchImpl).getCompanyFacts(1));
    const gaps = calls.slice(1).map((call, index) => call.at - calls[index]!.at);
    expect(gaps).toEqual([1000, 2000, 4000]);
  });

  it("waits as long as Retry-After says, in seconds", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse({ status: 429, retryAfter: "7" }), fakeResponse());
    await settle(makeClient(fetchImpl).getCompanyFacts(1));
    expect(calls[1]!.at - calls[0]!.at).toBe(7000);
  });

  it.each(["0", "abc", ""])("falls back to the backoff when Retry-After is %j", async (retryAfter) => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse({ status: 429, retryAfter }), fakeResponse());
    await settle(makeClient(fetchImpl).getCompanyFacts(1));
    expect(calls[1]!.at - calls[0]!.at).toBe(1000);
  });

  it("gives up after maxRetries retries: maxRetries + 1 calls in all, then the last status", async () => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ status: 503 }));
    await expect(settle(makeClient(fetchImpl, { maxRetries: 2 }).getCompanyFacts(1))).rejects.toMatchObject({
      status: 503,
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("makes one call and no retry when maxRetries is 0", async () => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ status: 503 }));
    await expect(settle(makeClient(fetchImpl, { maxRetries: 0 }).getCompanyFacts(1))).rejects.toBeInstanceOf(
      SecHttpError,
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("defaults to 4 retries", async () => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ status: 500 }));
    await expect(settle(makeClient(fetchImpl).getCompanyFacts(1))).rejects.toBeInstanceOf(SecHttpError);
    expect(spy).toHaveBeenCalledTimes(5);
  });

  it("lets a network error through without a retry", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    await expect(settle(makeClient(fetchImpl).getCompanyFacts(1))).rejects.toThrow("socket hang up");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("says to check the User-Agent on a 403, and names the url", async () => {
    const { fetchImpl } = scriptedFetch(fakeResponse({ status: 403 }));
    const error = await settle(makeClient(fetchImpl).getCompanyFacts(1)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SecHttpError);
    expect((error as SecHttpError).message).toMatch(/User-Agent/);
    expect((error as SecHttpError).url).toContain("CIK0000000001");
  });

  it("says the status and url on other failures", async () => {
    const { fetchImpl } = scriptedFetch(fakeResponse({ status: 404 }));
    const error = (await settle(makeClient(fetchImpl).getCompanyFacts(1)).catch((caught: unknown) => caught)) as Error;
    expect(error.message).toMatch(/404.*CIK0000000001/);
  });

  it("goes on serving later requests after one fails", async () => {
    const { fetchImpl } = scriptedFetch(fakeResponse({ status: 404 }), fakeResponse({ body: { facts: {}, ok: 1 } }));
    const client = makeClient(fetchImpl);
    await expect(settle(client.getCompanyFacts(1))).rejects.toBeInstanceOf(SecHttpError);
    expect(await settle(client.getCompanyFacts(2))).toEqual({ facts: {}, ok: 1 });
  });
});

describe("SecClient: the ticker map", () => {
  const tickers = {
    "0": { cik_str: 320193, ticker: "aapl", title: "Apple Inc." },
    "1": { cik_str: 1067983, ticker: "BRK-B", title: "Berkshire Hathaway" },
  };

  it("maps upper-case ticker to cik and name", async () => {
    const { fetchImpl, calls } = scriptedFetch(fakeResponse({ body: tickers }));
    const map = await settle(makeClient(fetchImpl).getTickerMap());
    expect(calls[0]!.url).toBe("https://www.sec.gov/files/company_tickers.json");
    expect(map.get("AAPL")).toEqual({ cik: 320193, ticker: "AAPL", name: "Apple Inc." });
    expect(map.size).toBe(2);
  });

  it("looks a ticker up in any case and with a dot for a dash", async () => {
    const { fetchImpl } = scriptedFetch(fakeResponse({ body: tickers }));
    const client = makeClient(fetchImpl);
    expect(await settle(client.lookupTicker("brk.b"))).toMatchObject({ cik: 1067983 });
    expect(await settle(client.lookupTicker(" Aapl "))).toMatchObject({ cik: 320193 });
  });

  it("gives null for an unknown ticker", async () => {
    const { fetchImpl } = scriptedFetch(fakeResponse({ body: tickers }));
    expect(await settle(makeClient(fetchImpl).lookupTicker("NOPE"))).toBeNull();
  });

  it("fetches the list once for many lookups, even concurrent ones", async () => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ body: tickers }));
    const client = makeClient(fetchImpl);
    await settle(Promise.all([client.lookupTicker("AAPL"), client.lookupTicker("BRK.B"), client.getTickerMap()]));
    await settle(client.lookupTicker("AAPL"));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("does not remember a failure: the next call fetches again", async () => {
    const { fetchImpl, spy } = scriptedFetch(fakeResponse({ status: 404 }), fakeResponse({ body: tickers }));
    const client = makeClient(fetchImpl);
    await expect(settle(client.getTickerMap())).rejects.toBeInstanceOf(SecHttpError);
    const map = await settle(client.getTickerMap());
    expect(map.size).toBe(2);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe("SecClient.getSubmissions", () => {
  it("keeps the fields it uses and the cik it was asked for", async () => {
    const { fetchImpl } = scriptedFetch(
      fakeResponse({
        body: {
          cik: "0000320193",
          name: "Apple Inc.",
          sic: "3571",
          sicDescription: "Electronic Computers",
          exchanges: ["Nasdaq"],
          tickers: ["AAPL"],
        },
      }),
    );
    expect(await settle(makeClient(fetchImpl).getSubmissions(320193))).toEqual({
      cik: 320193,
      name: "Apple Inc.",
      sic: "3571",
      sicDescription: "Electronic Computers",
      exchanges: ["Nasdaq"],
      tickers: ["AAPL"],
    });
  });

  it("turns a numeric SIC into a string", async () => {
    const { fetchImpl } = scriptedFetch(fakeResponse({ body: { ...EMPTY_BODY, sic: 6021 } }));
    expect((await settle(makeClient(fetchImpl).getSubmissions(1))).sic).toBe("6021");
  });

  it.each([{}, { sic: "" }, { sic: 0 }])("gives null names, a null SIC and empty lists for %j", async (change) => {
    const body = { ...EMPTY_BODY, ...change };
    const { fetchImpl } = scriptedFetch(fakeResponse({ body }));
    expect(await settle(makeClient(fetchImpl).getSubmissions(9))).toEqual({
      cik: 9,
      name: null,
      sic: null,
      sicDescription: null,
      exchanges: [],
      tickers: [],
    });
  });
});

const goodFact = { end: "2025-12-31", val: 5, accn: "a-1", form: "10-K", filed: "2026-02-01", fy: 2025, fp: "FY" };

const factsBody = (fact: unknown, tag = "Assets") => ({
  cik: 1,
  entityName: "X",
  facts: { "us-gaap": { [tag]: { units: { USD: [fact] } } } },
});

const call = <T>(body: unknown, request: (client: SecClient) => Promise<T>) => {
  const { fetchImpl, spy } = scriptedFetch(fakeResponse({ body }));
  return { result: settle(request(makeClient(fetchImpl))), spy };
};

describe("SecClient: response shape (issue 39)", () => {
  const facts = (body: unknown) => call(body, (client) => client.getCompanyFacts(1)).result;

  it.each([
    ["a full fact", goodFact],
    ["a duration fact", { ...goodFact, start: "2025-01-01" }],
    ["null fy and fp", { ...goodFact, fy: null, fp: null }],
    ["no fy or fp", { end: "2025-12-31", val: 5, accn: "a-1", form: "10-K", filed: "2026-02-01" }],
  ])("accepts %s and returns the body unchanged", async (_label, fact) => {
    expect(await facts(factsBody(fact))).toEqual(factsBody(fact));
  });

  it.each([
    ["no body", null],
    ["no facts object", { cik: 1, entityName: "X" }],
    ["a concept without units", { facts: { "us-gaap": { Assets: { label: "Assets" } } } }],
  ])("rejects %s", async (_label, body) => {
    await expect(facts(body)).rejects.toMatchObject({ name: "SecShapeError" });
  });

  it.each([
    ["filed", undefined],
    ["end", "31-12-2025"],
    ["val", "5"],
    ["form", undefined],
    ["accn", 7],
    ["start", 20250101],
  ])("rejects a tracked fact whose %s is %j, and names the field and url", async (field, value) => {
    await expect(facts(factsBody({ ...goodFact, [field]: value }))).rejects.toThrow(
      new RegExp(`CIK0000000001.*Assets.*${field}`),
    );
  });

  it("does not check the facts of a tag the extractor does not read", async () => {
    const body = factsBody({ val: "text" }, "SomeUntrackedTag");
    expect(await facts(body)).toEqual(body);
  });

  const submissions = { name: "X", sic: "3571", sicDescription: "Computers", exchanges: ["Nasdaq", null], tickers: ["X"] };

  it("accepts a null exchange", async () => {
    await expect(call(submissions, (client) => client.getSubmissions(1)).result).resolves.toMatchObject({ sic: "3571" });
  });

  it.each(["name", "sic", "sicDescription", "exchanges", "tickers"])("rejects submissions without %s", async (field) => {
    const body = { ...submissions, [field]: undefined };
    await expect(call(body, (client) => client.getSubmissions(1)).result).rejects.toThrow(new RegExp(field));
  });

  it.each([
    ["an empty list", {}],
    ["a renamed cik", { "0": { cik: 1, ticker: "A", title: "A" } }],
    ["a text cik", { "0": { cik_str: "1", ticker: "A", title: "A" } }],
  ])("rejects a ticker list that is %s", async (_label, body) => {
    await expect(call(body, (client) => client.getTickerMap()).result).rejects.toMatchObject({ name: "SecShapeError" });
  });

  it("does not retry a bad shape", async () => {
    const { result, spy } = call({}, (client) => client.getCompanyFacts(1));
    await expect(result).rejects.toMatchObject({ name: "SecShapeError" });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
