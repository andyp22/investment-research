import { beforeEach, describe, expect, it, vi } from "vitest";

// The job's database and network edges are replaced. Queue, budget, CSV and sync logic are real.
const mocks = vi.hoisted(() => ({
  ensureBenchmarkCompany: vi.fn(),
  findCompanyIdByCik: vi.fn(),
  loadFetchStateEntries: vi.fn(),
  loadNewestBarDates: vi.fn(),
  loadRecentRequestTimes: vi.fn(),
  loadStoredCloses: vi.fn(),
  logRequest: vi.fn(),
  recordFetchAttempt: vi.fn(),
  savePriceSync: vi.fn(),
  loadPriceUniverseCandidates: vi.fn(),
  fetchTiingoDailyCsv: vi.fn(),
}));

vi.mock("./price-store", () => ({
  ensureBenchmarkCompany: mocks.ensureBenchmarkCompany,
  findCompanyIdByCik: mocks.findCompanyIdByCik,
  loadFetchStateEntries: mocks.loadFetchStateEntries,
  loadNewestBarDates: mocks.loadNewestBarDates,
  loadRecentRequestTimes: mocks.loadRecentRequestTimes,
  loadStoredCloses: mocks.loadStoredCloses,
  logRequest: mocks.logRequest,
  recordFetchAttempt: mocks.recordFetchAttempt,
  savePriceSync: mocks.savePriceSync,
}));
vi.mock("./price-universe-db", () => ({
  loadPriceUniverseCandidates: mocks.loadPriceUniverseCandidates,
}));
vi.mock("./tiingo-client", () => ({
  fetchTiingoDailyCsv: mocks.fetchTiingoDailyCsv,
}));

import { runPriceJob, type PriceJobOptions } from "./price-job";

const fakeDb = {} as Parameters<typeof runPriceJob>[0];
const SPY_ID = 1000;
// A Wednesday, mid-month, mid-day UTC. Far from every guard.
const MID_MONTH = new Date("2026-12-09T14:00:00Z");
const CSV_HEADER = "date,close,divCash,splitFactor";

const csvFor = (date: string, close = 100) =>
  `${CSV_HEADER}\n${date},${close},0,1`;

interface Scenario {
  tickers?: string[];
  /** Tickers that get an open position, so selection forces them in. */
  heldTickers?: string[];
  /** Newest stored bar date by symbol. Missing means nothing stored. */
  newest?: Record<string, string>;
  fetchState?: Array<{
    symbol: string;
    countsTowardCap: boolean;
    lastOutcome?: string;
    lastAttemptAt?: Date;
  }>;
  /** Response by symbol. Default: 200 with a bar dated `defaultDate`. */
  responses?: Record<string, { httpStatus: number; body: string }>;
  defaultDate?: string;
}

function arrange(scenario: Scenario = {}) {
  const tickers = scenario.tickers ?? ["AAA", "BBB", "CCC"];
  const idBySymbol = new Map<string, number>();
  tickers.forEach((ticker, index) => idBySymbol.set(ticker, index + 1));
  const newestByCompanyId = new Map<number, string>();
  for (const [symbol, date] of Object.entries(scenario.newest ?? {})) {
    const companyId = symbol === "SPY" ? SPY_ID : idBySymbol.get(symbol)!;
    newestByCompanyId.set(companyId, date);
  }

  mocks.ensureBenchmarkCompany.mockResolvedValue(SPY_ID);
  mocks.findCompanyIdByCik.mockResolvedValue(SPY_ID);
  mocks.loadFetchStateEntries.mockResolvedValue(
    (scenario.fetchState ?? []).map((entry) => ({
      symbol: entry.symbol,
      fetchMonth: "2026-12",
      countsTowardCap: entry.countsTowardCap,
      lastAttemptAt: entry.lastAttemptAt ?? new Date("2026-12-08T01:00:00Z"),
      lastOutcome: entry.lastOutcome ?? "ok",
    })),
  );
  mocks.loadNewestBarDates.mockResolvedValue(newestByCompanyId);
  mocks.loadRecentRequestTimes.mockResolvedValue([]);
  mocks.loadStoredCloses.mockResolvedValue([]);
  mocks.logRequest.mockResolvedValue(undefined);
  mocks.recordFetchAttempt.mockResolvedValue(undefined);
  mocks.savePriceSync.mockResolvedValue(undefined);
  mocks.loadPriceUniverseCandidates.mockResolvedValue({
    candidates: tickers.map((ticker) => ({
      ticker,
      route: "industrial",
      records: [1, 2, 3].map(() => ({ usable: true, issues: [] })),
      hasOpenPosition: (scenario.heldTickers ?? []).includes(ticker),
    })),
    companyIdByTicker: idBySymbol,
    failures: [],
  });
  mocks.fetchTiingoDailyCsv.mockImplementation(
    async (request: { symbol: string }) =>
      scenario.responses?.[request.symbol] ?? {
        httpStatus: 200,
        body: csvFor(scenario.defaultDate ?? "2026-12-08"),
      },
  );
}

const baseOptions = (
  overrides: Partial<PriceJobOptions> = {},
): PriceJobOptions => ({
  apiKey: "test-key",
  universe: "sp500",
  execute: true,
  now: () => MID_MONTH,
  sleep: vi.fn().mockResolvedValue(undefined),
  log: vi.fn(),
  ...overrides,
});

const fetchedSymbols = (): string[] =>
  mocks.fetchTiingoDailyCsv.mock.calls.map(
    (call) => (call[0] as { symbol: string }).symbol,
  );

const savedSymbolIds = (): number[] =>
  mocks.savePriceSync.mock.calls.map((call) => call[1] as number);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runPriceJob: month-start guard", () => {
  it("refuses to run before 03:00 UTC on the 1st", async () => {
    arrange();
    await expect(
      runPriceJob(
        fakeDb,
        baseOptions({ now: () => new Date("2026-12-01T02:59:59Z") }),
      ),
    ).rejects.toThrow(/start of a UTC month/);
    expect(mocks.fetchTiingoDailyCsv).not.toHaveBeenCalled();
  });

  it.each([
    ["at 03:00 UTC on the 1st", new Date("2026-12-01T03:00:00Z"), {}],
    ["on the 2nd at 00:30 UTC", new Date("2026-12-02T00:30:00Z"), {}],
    [
      "with allowMonthStart",
      new Date("2026-12-01T01:00:00Z"),
      { allowMonthStart: true },
    ],
  ])("runs %s", async (_label, when, extra) => {
    arrange();
    await expect(
      runPriceJob(fakeDb, baseOptions({ now: () => when, ...extra })),
    ).resolves.toBeDefined();
  });

  it("does not guard a dry run", async () => {
    arrange();
    await expect(
      runPriceJob(
        fakeDb,
        baseOptions({
          execute: false,
          now: () => new Date("2026-12-01T00:10:00Z"),
        }),
      ),
    ).resolves.toBeDefined();
  });
});

describe("runPriceJob: dry run", () => {
  it("sends no request and writes nothing", async () => {
    arrange();
    const summary = await runPriceJob(fakeDb, baseOptions({ execute: false }));
    expect(mocks.fetchTiingoDailyCsv).not.toHaveBeenCalled();
    expect(mocks.ensureBenchmarkCompany).not.toHaveBeenCalled();
    expect(mocks.savePriceSync).not.toHaveBeenCalled();
    expect(mocks.recordFetchAttempt).not.toHaveBeenCalled();
    expect(mocks.logRequest).not.toHaveBeenCalled();
    expect(summary.requested).toBe(0);
    expect(summary.queued).toBe(4); // SPY and three symbols
  });

  it("takes the target date from the stored SPY bar (issue 40)", async () => {
    arrange({ newest: { SPY: "2026-12-08", AAA: "2026-12-08", BBB: "2026-12-07" } });
    const log = vi.fn();
    await runPriceJob(fakeDb, baseOptions({ execute: false, log }));
    const queueLine = log.mock.calls.map((call) => String(call[0])).find((line) => line.startsWith("Queue:"));
    // SPY, BBB and CCC need a fetch. AAA already has the target bar.
    expect(queueLine).toContain("about 3 to fetch (target date 2026-12-08,");
    expect(mocks.ensureBenchmarkCompany).not.toHaveBeenCalled();
    expect(mocks.findCompanyIdByCik).toHaveBeenCalledWith(expect.anything(), 884394);
  });

  it("says the target date is unknown when SPY has no company row", async () => {
    arrange();
    mocks.findCompanyIdByCik.mockResolvedValue(null);
    const log = vi.fn();
    await runPriceJob(fakeDb, baseOptions({ execute: false, log }));
    expect(log.mock.calls.map((call) => String(call[0])).join("\n")).toContain("target date unknown");
  });
});

describe("runPriceJob: order and skipping", () => {
  it("fetches SPY first, then the rest", async () => {
    arrange();
    await runPriceJob(fakeDb, baseOptions());
    expect(fetchedSymbols()).toEqual(["SPY", "AAA", "BBB", "CCC"]);
  });

  it("skips symbols that already have SPY's newest bar, and counts them", async () => {
    arrange({
      newest: { AAA: "2026-12-08", BBB: "2026-12-04", CCC: "2026-12-08" },
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(fetchedSymbols()).toEqual(["SPY", "BBB"]);
    expect(summary.skippedCurrent).toBe(2);
    expect(summary.requested).toBe(2);
  });

  it("skips nothing as current when SPY is not in the run, and matches symbols without regard to case", async () => {
    arrange({ newest: { AAA: "2026-12-08" } });
    await runPriceJob(fakeDb, baseOptions({ onlySymbols: ["aaa"] }));
    expect(fetchedSymbols()).toEqual(["AAA"]);
  });

  it("fetches current symbols too with forceAll", async () => {
    arrange({
      newest: { AAA: "2026-12-08", BBB: "2026-12-08", CCC: "2026-12-08" },
    });
    const summary = await runPriceJob(fakeDb, baseOptions({ forceAll: true }));
    expect(fetchedSymbols()).toEqual(["SPY", "AAA", "BBB", "CCC"]);
    expect(summary.skippedCurrent).toBe(0);
  });

  it("stops after maxRequests", async () => {
    arrange();
    const summary = await runPriceJob(fakeDb, baseOptions({ maxRequests: 2 }));
    expect(fetchedSymbols()).toEqual(["SPY", "AAA"]);
    expect(summary.requested).toBe(2);
  });

  // A typo such as --max=ten reaches the job as NaN. Every comparison with NaN is false, so the
  // limit would silently vanish on a job that spends Tiingo budget.
  it.each([Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY])(
    "refuses a maxRequests of %s instead of running without a limit",
    async (maxRequests) => {
      arrange();
      await expect(runPriceJob(fakeDb, baseOptions({ maxRequests }))).rejects.toThrow(/maxRequests/);
      expect(fetchedSymbols()).toEqual([]);
    },
  );

  it("accepts a maxRequests of 0 and makes no request beyond the benchmark", async () => {
    arrange();
    await expect(runPriceJob(fakeDb, baseOptions({ maxRequests: 0 }))).resolves.toBeDefined();
    expect(fetchedSymbols().filter((symbol) => symbol !== "SPY")).toEqual([]);
  });

  it("reports a symbol far behind the target as likely delisted and does not request it again soon", async () => {
    arrange({
      tickers: ["AAA", "GONE"],
      // The estimated target comes from the stored SPY bar.
      newest: { SPY: "2026-12-08", AAA: "2026-12-08", GONE: "2026-12-02" },
      fetchState: [
        {
          symbol: "GONE",
          countsTowardCap: true,
          lastOutcome: "ok",
          lastAttemptAt: new Date("2026-12-08T01:00:00Z"),
        },
      ],
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(summary.likelyDelisted).toEqual(["GONE"]);
    expect(fetchedSymbols()).not.toContain("GONE");
  });
});

describe("runPriceJob: stop rules", () => {
  it("stops at once on a 429", async () => {
    arrange({
      responses: { AAA: { httpStatus: 429, body: "slow down" } },
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(summary.stopReason).toBe("RATE_LIMITED");
    expect(fetchedSymbols()).toEqual(["SPY", "AAA"]);
  });

  it.each([401, 403])("stops on a %i", async (status) => {
    arrange({ responses: { SPY: { httpStatus: status, body: "no" } } });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(summary.stopReason).toBe("AUTH_ERROR");
    expect(fetchedSymbols()).toEqual(["SPY"]);
  });

  const failure = { httpStatus: 500, body: "boom" };
  const manySymbols = ["A1", "A2", "A3", "A4", "A5", "A6"];

  it("stops on the 5th consecutive error, not the 4th", async () => {
    arrange({
      tickers: manySymbols,
      responses: Object.fromEntries(
        manySymbols.map((symbol) => [symbol, failure]),
      ),
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(summary.stopReason).toBe("TOO_MANY_ERRORS");
    expect(fetchedSymbols()).toEqual(["SPY", "A1", "A2", "A3", "A4", "A5"]);
    expect(summary.failedSymbols).toEqual(["A1", "A2", "A3", "A4", "A5"]);
  });

  it("a success resets the error streak", async () => {
    arrange({
      tickers: manySymbols,
      // A5 succeeds (default). Without the reset, A6 would be the 5th error.
      responses: { A1: failure, A2: failure, A3: failure, A4: failure, A6: failure },
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(summary.stopReason).toBeNull();
    expect(fetchedSymbols()).toHaveLength(7);
  });

  it("a 404 neither counts as an error nor resets the streak", async () => {
    arrange({
      tickers: manySymbols,
      responses: {
        A1: failure,
        A2: failure,
        A3: failure,
        A4: { httpStatus: 404, body: "not found" },
        A5: failure,
        A6: failure,
      },
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    // streak: A1..A3 = 3, the 404 leaves it at 3, A5 = 4, A6 = 5 -> stop
    expect(summary.stopReason).toBe("TOO_MANY_ERRORS");
    expect(summary.failedSymbols).toEqual(["A1", "A2", "A3", "A5", "A6"]);
  });

  it("treats an unparsable 200 body as an error, saves nothing for it, and keeps going", async () => {
    arrange({
      responses: { AAA: { httpStatus: 200, body: "not,a,csv\nx,y,z" } },
    });
    const log = vi.fn();
    const summary = await runPriceJob(fakeDb, baseOptions({ log }));
    expect(summary.failedSymbols).toEqual(["AAA"]);
    expect(summary.stopReason).toBeNull();
    expect(fetchedSymbols()).toEqual(["SPY", "AAA", "BBB", "CCC"]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("AAA: parse failed"),
    );
    // SPY (1000), BBB (2) and CCC (3) are saved. AAA (1) is not.
    expect(savedSymbolIds()).toEqual([SPY_ID, 2, 3]);
  });
});

describe("runPriceJob: budget", () => {
  // 498 other symbols, plus SPY and one more below, fill the 500 slots.
  const fullMonth = Array.from({ length: 498 }, (_unused, index) => ({
    symbol: `OLD${index}`,
    countsTowardCap: true,
  }));
  const spyCounted = { symbol: "SPY", countsTowardCap: true };

  it("does not fetch a new symbol when the month is at the cap", async () => {
    arrange({
      tickers: ["AAA"],
      heldTickers: ["AAA"], // forced into the selection, so only the live guard can stop it
      fetchState: [...fullMonth, spyCounted, { symbol: "ZZZ", countsTowardCap: true }],
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(summary.budgetSkipped).toContain("AAA");
    expect(fetchedSymbols()).not.toContain("AAA");
  });

  describe("when SPY itself does not fit under the cap", () => {
    // SPY sets the target date for the whole run. Without it nothing can be skipped as current and
    // the stale-symbol rules have no target. Sending SPY anyway would be a 501st symbol, which the
    // cap forbids (owner decision 2026-12-05). So the run stops and says why.
    const arrangeFullMonthWithoutSpy = () =>
      arrange({
        tickers: ["AAA"],
        fetchState: Array.from({ length: 500 }, (_unused, index) => ({
          symbol: `OLD${index}`,
          countsTowardCap: true,
        })),
      });

    it("does not send SPY, and records it as budget-skipped", async () => {
      arrangeFullMonthWithoutSpy();
      const summary = await runPriceJob(fakeDb, baseOptions());
      expect(fetchedSymbols()).toEqual([]);
      expect(summary.budgetSkipped).toEqual(["SPY"]);
    });

    it("stops the run with BENCHMARK_OVER_BUDGET instead of carrying on without a target date", async () => {
      arrangeFullMonthWithoutSpy();
      const summary = await runPriceJob(fakeDb, baseOptions());
      expect(summary.stopReason).toBe("BENCHMARK_OVER_BUDGET");
      expect(summary.requested).toBe(0);
    });

    it("logs a warning that names SPY and the cap", async () => {
      arrangeFullMonthWithoutSpy();
      const log = vi.fn();
      await runPriceJob(fakeDb, baseOptions({ log }));
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/SPY.*(cap|budget)/i),
      );
    });

    it("sends nothing at all, even for a held symbol that already counts and could fit", async () => {
      arrange({
        tickers: ["AAA"],
        heldTickers: ["AAA"],
        fetchState: [
          ...fullMonth,
          { symbol: "AAA", countsTowardCap: true },
          { symbol: "ZZZ", countsTowardCap: true },
        ],
      });
      await runPriceJob(fakeDb, baseOptions());
      expect(fetchedSymbols()).toEqual([]);
    });

    it("only SPY stops the run: another symbol over budget is skipped and the run continues", async () => {
      // 497 old + SPY + BBB + ZZZ = 500. AAA is new and held, so it is blocked. BBB already counts.
      arrange({
        tickers: ["AAA", "BBB"],
        heldTickers: ["AAA", "BBB"],
        fetchState: [
          ...fullMonth.slice(1),
          spyCounted,
          { symbol: "BBB", countsTowardCap: true },
          { symbol: "ZZZ", countsTowardCap: true },
        ],
      });
      const summary = await runPriceJob(fakeDb, baseOptions());
      expect(summary.budgetSkipped).toEqual(["AAA"]);
      expect(summary.stopReason).toBeNull();
      expect(fetchedSymbols()).toEqual(["SPY", "BBB"]);
    });

    it("does not stop when SPY already counts this month", async () => {
      arrange({
        tickers: ["AAA"],
        fetchState: [...fullMonth, spyCounted, { symbol: "ZZZ", countsTowardCap: true }],
      });
      const summary = await runPriceJob(fakeDb, baseOptions());
      expect(summary.stopReason).toBeNull();
      expect(fetchedSymbols()[0]).toBe("SPY");
    });
  });

  it("still fetches a symbol that already counts this month", async () => {
    arrange({
      tickers: ["AAA"],
      heldTickers: ["AAA"],
      fetchState: [...fullMonth, spyCounted, { symbol: "AAA", countsTowardCap: true }],
    });
    await runPriceJob(fakeDb, baseOptions());
    expect(fetchedSymbols()).toContain("AAA");
  });

  it("shrinks capacity by removed members that still count", async () => {
    // 495 removed symbols count, so 5 slots remain. The reserve is 5, so capacity is 0.
    const removed = Array.from({ length: 495 }, (_unused, index) => ({
      symbol: `GONE${index}`,
      countsTowardCap: true,
    }));
    arrange({ tickers: ["AAA", "BBB"], fetchState: removed });
    const summary = await runPriceJob(fakeDb, baseOptions({ execute: false }));
    expect(summary.selectedSymbols).toBe(1); // only the forced SPY
  });
});

describe("runPriceJob: what it stores", () => {
  it("logs each request with its HTTP status, even a failure", async () => {
    arrange({
      tickers: ["AAA"],
      responses: { AAA: { httpStatus: 500, body: "boom" } },
    });
    await runPriceJob(fakeDb, baseOptions());
    const logged = mocks.logRequest.mock.calls.map((call) => call[1]);
    expect(logged).toEqual([
      expect.objectContaining({ symbol: "SPY", httpStatus: 200 }),
      expect.objectContaining({ symbol: "AAA", httpStatus: 500 }),
    ]);
  });

  it("records a fetch attempt for every request and saves only ok results", async () => {
    arrange({
      tickers: ["AAA"],
      responses: { AAA: { httpStatus: 500, body: "boom" } },
    });
    const summary = await runPriceJob(fakeDb, baseOptions());
    expect(mocks.recordFetchAttempt).toHaveBeenCalledTimes(2);
    expect(savedSymbolIds()).toEqual([SPY_ID]);
    expect(summary.saved).toBe(1);
  });

  it("drops first-seen times for a backfill but keeps them for an update", async () => {
    arrange({
      tickers: ["AAA"],
      newest: { SPY: "2026-12-04" }, // SPY has history, AAA has none
    });
    await runPriceJob(fakeDb, baseOptions());
    const newBarDatesById = new Map(
      mocks.savePriceSync.mock.calls.map((call) => [
        call[1] as number,
        (call[2] as { newBarDates: string[] }).newBarDates,
      ]),
    );
    expect(newBarDatesById.get(SPY_ID)).toEqual(["2026-12-08"]);
    expect(newBarDatesById.get(1)).toEqual([]); // AAA backfill
  });

  it("asks for history from 2010 on a first backfill, from 14 days back otherwise", async () => {
    arrange({ tickers: ["AAA"], newest: { SPY: "2026-12-04" } });
    await runPriceJob(fakeDb, baseOptions());
    const startBySymbol = new Map(
      mocks.fetchTiingoDailyCsv.mock.calls.map((call) => [
        call[0].symbol as string,
        call[0].startDate as string,
      ]),
    );
    expect(startBySymbol.get("AAA")).toBe("2010-01-01");
    expect(startBySymbol.get("SPY")).toBe("2026-11-20");
  });

  const reviseSpyClose = async (revisedDate: string) => {
    arrange({ tickers: [], newest: { SPY: "2026-12-04" } });
    mocks.loadStoredCloses.mockResolvedValue([
      { date: revisedDate, close: 100 },
    ]);
    mocks.fetchTiingoDailyCsv.mockResolvedValue({
      httpStatus: 200,
      body: `${CSV_HEADER}\n${revisedDate},101,0,1\n2026-12-08,100,0,1`,
    });
    const log = vi.fn();
    const summary = await runPriceJob(fakeDb, baseOptions({ log }));
    return { log, summary };
  };

  it("warns when a close is revised on a bar older than 7 days", async () => {
    const { log, summary } = await reviseSpyClose("2026-12-01"); // 8 days before the run
    expect(summary.revisions).toBe(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("reopens the price-source decision"),
    );
  });

  it("does not warn when the revised bar is exactly 7 days old", async () => {
    const { log, summary } = await reviseSpyClose("2026-12-02"); // 7 days before the run
    expect(summary.revisions).toBe(1);
    expect(log).not.toHaveBeenCalledWith(
      expect.stringContaining("reopens the price-source decision"),
    );
  });
});

describe("runPriceJob: rate limit wait", () => {
  it("sleeps when the hourly limit is used up", async () => {
    arrange({ tickers: ["AAA"] });
    const nowMs = MID_MONTH.getTime();
    mocks.loadRecentRequestTimes.mockResolvedValue(
      Array.from({ length: 48 }, (_unused, index) => nowMs - 60_000 + index),
    );
    const sleep = vi.fn().mockResolvedValue(undefined);
    await runPriceJob(
      fakeDb,
      baseOptions({
        sleep,
        limits: { requestsPerHour: 48, requestsPerDay: 950 },
      }),
    );
    expect(sleep).toHaveBeenCalled();
    expect(sleep.mock.calls[0]![0]).toBeGreaterThan(50 * 60_000);
  });

  it("does not sleep when the limit has room", async () => {
    arrange({ tickers: ["AAA"] });
    const sleep = vi.fn().mockResolvedValue(undefined);
    await runPriceJob(fakeDb, baseOptions({ sleep }));
    expect(sleep).not.toHaveBeenCalled();
  });
});
