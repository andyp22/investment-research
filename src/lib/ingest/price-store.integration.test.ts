import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import {
  ensureBenchmarkCompany,
  findCompanyIdByCik,
  loadFetchStateEntries,
  loadNewestBarDates,
  loadRecentRequestTimes,
  loadStoredCloses,
  logRequest,
  recordFetchAttempt,
  savePriceSync,
  type FetchAttempt,
} from "./price-store";
import type { SyncPlan } from "./price-sync";
import type { TiingoBar } from "./tiingo-csv";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});
beforeEach(async () => {
  await testDb.reset();
});

let nextCik = 1;
async function addCompany(ticker = "AAA"): Promise<number> {
  const [company] = await db
    .insert(schema.companies)
    .values({ cik: nextCik++, ticker })
    .returning({ id: schema.companies.id });
  return company!.id;
}

const bar = (date: string, close: number, extra: Partial<TiingoBar> = {}): TiingoBar => ({
  date,
  open: close - 1,
  high: close + 1,
  low: close - 2,
  close,
  volume: 1000,
  adjClose: close,
  divCash: 0,
  splitFactor: 1,
  ...extra,
});

const emptyPlan = (overrides: Partial<SyncPlan> = {}): SyncPlan => ({
  barsToUpsert: [],
  newBarDates: [],
  revisions: [],
  actions: [],
  unexplainedMoves: [],
  newestBarDate: null,
  ...overrides,
});

const NOW = new Date("2026-12-05T20:00:00Z");

describe("ensureBenchmarkCompany", () => {
  const benchmark = { cik: 884394, ticker: "SPY", name: "SPDR S&P 500 ETF" };

  it("creates an excluded company and returns its id", async () => {
    const id = await ensureBenchmarkCompany(db, benchmark);
    const [row] = await db.select().from(schema.companies).where(eq(schema.companies.id, id));
    expect(row).toMatchObject({ cik: 884394, ticker: "SPY", name: "SPDR S&P 500 ETF", scoringRoute: "excluded" });
  });

  it("returns the same id the second time and adds no row", async () => {
    const first = await ensureBenchmarkCompany(db, benchmark);
    const second = await ensureBenchmarkCompany(db, benchmark);
    expect(second).toBe(first);
    expect(await db.$count(schema.companies)).toBe(1);
  });

  it("leaves an existing company with that cik as it is", async () => {
    const [existing] = await db
      .insert(schema.companies)
      .values({ cik: 884394, ticker: "OLD", name: "Old name", scoringRoute: "industrial" })
      .returning({ id: schema.companies.id });
    const id = await ensureBenchmarkCompany(db, benchmark);
    expect(id).toBe(existing!.id);
    const [row] = await db.select().from(schema.companies);
    expect(row).toMatchObject({ ticker: "OLD", scoringRoute: "industrial" });
  });
});

describe("findCompanyIdByCik", () => {
  it("returns the id of the company with that cik", async () => {
    await addCompany("OTHER");
    const [spy] = await db.insert(schema.companies).values({ cik: 884394, ticker: "SPY" }).returning({ id: schema.companies.id });
    expect(await findCompanyIdByCik(db, 884394)).toBe(spy!.id);
  });

  it("returns null and creates nothing when there is no such company", async () => {
    expect(await findCompanyIdByCik(db, 884394)).toBeNull();
    expect(await db.$count(schema.companies)).toBe(0);
  });
});

describe("the request log", () => {
  it("returns the times after the cut-off, as epoch milliseconds, and not the cut-off itself", async () => {
    const cutoff = Date.parse("2026-12-05T10:00:00Z");
    await logRequest(db, { symbol: "OLD", requestedAt: new Date(cutoff - 1), httpStatus: 200 });
    await logRequest(db, { symbol: "EDGE", requestedAt: new Date(cutoff), httpStatus: 200 });
    await logRequest(db, { symbol: "NEW1", requestedAt: new Date(cutoff + 1), httpStatus: 429 });
    await logRequest(db, { symbol: "NEW2", requestedAt: new Date(cutoff + 5000), httpStatus: 200 });
    const times = await loadRecentRequestTimes(db, cutoff);
    expect(times.sort()).toEqual([cutoff + 1, cutoff + 5000]);
  });

  it("is empty when nothing was logged", async () => {
    expect(await loadRecentRequestTimes(db, 0)).toEqual([]);
  });

  it("stores the symbol, time and status", async () => {
    await logRequest(db, { symbol: "AAPL", requestedAt: NOW, httpStatus: 404 });
    const [row] = await db.select().from(schema.priceRequestLog);
    expect(row).toMatchObject({ symbol: "AAPL", httpStatus: 404 });
    expect(row!.requestedAt).toEqual(NOW);
  });
});

describe("recordFetchAttempt", () => {
  const attempt = (overrides: Partial<FetchAttempt> = {}): FetchAttempt => ({
    symbol: "AAPL",
    companyId: null,
    fetchMonth: "2026-12",
    classification: { outcome: "ok", countsTowardCap: true },
    httpStatus: 200,
    rowsStored: 100,
    newestBarDate: "2026-12-04",
    attemptedAt: NOW,
    ...overrides,
  });
  const LATER = new Date("2026-12-06T20:00:00Z");

  it("stores a counting fetch with its first-counted time", async () => {
    await recordFetchAttempt(db, attempt());
    const [row] = await db.select().from(schema.priceFetchState);
    expect(row).toMatchObject({
      symbol: "AAPL",
      fetchMonth: "2026-12",
      countsTowardCap: true,
      lastOutcome: "ok",
      lastHttpStatus: 200,
      rowsStored: 100,
      newestBarDate: "2026-12-04",
    });
    expect(row!.firstCountedAt).toEqual(NOW);
    expect(row!.lastAttemptAt).toEqual(NOW);
  });

  it("stores a failed fetch as not counting, with no first-counted time", async () => {
    await recordFetchAttempt(
      db,
      attempt({
        classification: { outcome: "not_found", countsTowardCap: false },
        httpStatus: 404,
        rowsStored: null,
        newestBarDate: null,
      }),
    );
    const [row] = await db.select().from(schema.priceFetchState);
    expect(row).toMatchObject({ countsTowardCap: false, firstCountedAt: null, lastOutcome: "not_found", rowsStored: null });
  });

  it("keeps one row per symbol and month, and overwrites the last attempt", async () => {
    await recordFetchAttempt(db, attempt());
    await recordFetchAttempt(db, attempt({ httpStatus: 200, rowsStored: 7, attemptedAt: LATER }));
    const rows = await db.select().from(schema.priceFetchState);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.lastAttemptAt).toEqual(LATER);
    expect(rows[0]!.rowsStored).toBe(7);
  });

  it("once counting, never turns back, and keeps the first-counted time, the rows and the newest date after a failure", async () => {
    await recordFetchAttempt(db, attempt());
    await recordFetchAttempt(
      db,
      attempt({
        classification: { outcome: "rate_limited", countsTowardCap: false },
        httpStatus: 429,
        rowsStored: null,
        newestBarDate: null,
        attemptedAt: LATER,
      }),
    );
    const [row] = await db.select().from(schema.priceFetchState);
    expect(row).toMatchObject({
      countsTowardCap: true,
      lastOutcome: "rate_limited",
      lastHttpStatus: 429,
      rowsStored: 100,
      newestBarDate: "2026-12-04",
    });
    expect(row!.firstCountedAt).toEqual(NOW);
    expect(row!.lastAttemptAt).toEqual(LATER);
  });

  it("sets the first-counted time on the first counting fetch after a failure, and keeps it after that", async () => {
    await recordFetchAttempt(
      db,
      attempt({
        classification: { outcome: "error", countsTowardCap: false },
        httpStatus: 500,
        rowsStored: null,
        newestBarDate: null,
      }),
    );
    await recordFetchAttempt(db, attempt({ attemptedAt: LATER }));
    await recordFetchAttempt(db, attempt({ attemptedAt: new Date("2026-12-07T00:00:00Z") }));
    const [row] = await db.select().from(schema.priceFetchState);
    expect(row!.countsTowardCap).toBe(true);
    expect(row!.firstCountedAt).toEqual(LATER);
  });

  it("keeps months apart", async () => {
    await recordFetchAttempt(db, attempt({ fetchMonth: "2026-11" }));
    await recordFetchAttempt(db, attempt({ fetchMonth: "2026-12" }));
    expect(await db.$count(schema.priceFetchState)).toBe(2);
  });

  it("stores the company id when it has one", async () => {
    const companyId = await addCompany("AAPL");
    await recordFetchAttempt(db, attempt({ companyId }));
    const [row] = await db.select().from(schema.priceFetchState);
    expect(row!.companyId).toBe(companyId);
  });
});

describe("loadFetchStateEntries", () => {
  it("returns the entries of one month only", async () => {
    const base = {
      companyId: null,
      classification: { outcome: "ok", countsTowardCap: true } as const,
      httpStatus: 200,
      rowsStored: 1,
      newestBarDate: null,
      attemptedAt: NOW,
    };
    await recordFetchAttempt(db, { ...base, symbol: "AAA", fetchMonth: "2026-12" });
    await recordFetchAttempt(db, { ...base, symbol: "BBB", fetchMonth: "2026-12" });
    await recordFetchAttempt(db, { ...base, symbol: "CCC", fetchMonth: "2026-11" });
    const entries = await loadFetchStateEntries(db, "2026-12");
    expect(entries.map((entry) => entry.symbol).sort()).toEqual(["AAA", "BBB"]);
    expect(entries[0]).toEqual({
      symbol: expect.any(String),
      fetchMonth: "2026-12",
      countsTowardCap: true,
      lastAttemptAt: NOW,
      lastOutcome: "ok",
    });
    expect(await loadFetchStateEntries(db, "2030-01")).toEqual([]);
  });
});

describe("loadNewestBarDates and loadStoredCloses", () => {
  it("gives each company's newest bar date as YYYY-MM-DD", async () => {
    const first = await addCompany("AAA");
    const second = await addCompany("BBB");
    await addCompany("NOBARS");
    await savePriceSync(db, first, emptyPlan({ barsToUpsert: [bar("2026-12-01", 10), bar("2026-12-04", 11)] }), NOW);
    await savePriceSync(db, second, emptyPlan({ barsToUpsert: [bar("2026-11-20", 5)] }), NOW);
    const newest = await loadNewestBarDates(db);
    expect(newest.get(first)).toBe("2026-12-04");
    expect(newest.get(second)).toBe("2026-11-20");
    expect(newest.size).toBe(2);
  });

  it("is empty with no bars", async () => {
    expect((await loadNewestBarDates(db)).size).toBe(0);
  });

  it("returns one company's closes from a date on, the date included", async () => {
    const first = await addCompany("AAA");
    const second = await addCompany("BBB");
    await savePriceSync(
      db,
      first,
      emptyPlan({ barsToUpsert: [bar("2026-11-30", 1), bar("2026-12-01", 2), bar("2026-12-02", 3)] }),
      NOW,
    );
    await savePriceSync(db, second, emptyPlan({ barsToUpsert: [bar("2026-12-02", 99)] }), NOW);
    const closes = await loadStoredCloses(db, first, "2026-12-01");
    expect(closes.sort((left, right) => left.date.localeCompare(right.date))).toEqual([
      { date: "2026-12-01", close: 2 },
      { date: "2026-12-02", close: 3 },
    ]);
  });
});

describe("savePriceSync: bars", () => {
  it("stores every field of a bar, with the source", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: [bar("2026-12-01", 10)] }), NOW);
    const [row] = await db.select().from(schema.priceDaily);
    expect(row).toEqual({
      companyId,
      date: "2026-12-01",
      open: 9,
      high: 11,
      low: 8,
      close: 10,
      adjClose: 10,
      volume: 1000,
      source: "tiingo",
    });
  });

  it("keeps missing values as null", async () => {
    const companyId = await addCompany();
    await savePriceSync(
      db,
      companyId,
      emptyPlan({
        barsToUpsert: [bar("2026-12-01", 10, { open: null, high: null, low: null, volume: null, adjClose: null })],
      }),
      NOW,
    );
    const [row] = await db.select().from(schema.priceDaily);
    expect(row).toMatchObject({ open: null, high: null, low: null, volume: null, adjClose: null, close: 10 });
  });

  it("overwrites a stored bar of the same date, and adds no row", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: [bar("2026-12-01", 10)] }), NOW);
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: [bar("2026-12-01", 12, { volume: 5 })] }), NOW);
    const rows = await db.select().from(schema.priceDaily);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ close: 12, volume: 5 });
  });

  it("overwrites every field of a stored bar, including the adjusted close (it is refreshed inside the window)", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: [bar("2026-12-01", 10)] }), NOW);
    await savePriceSync(
      db,
      companyId,
      emptyPlan({
        barsToUpsert: [{ ...bar("2026-12-01", 20), open: 21, high: 22, low: 23, volume: 24, adjClose: 19.5 }],
      }),
      NOW,
    );
    const [row] = await db.select().from(schema.priceDaily);
    expect(row).toMatchObject({ open: 21, high: 22, low: 23, close: 20, volume: 24, adjClose: 19.5, source: "tiingo" });
  });

  // Postgres allows 65,535 bind parameters in one statement. Nine columns per bar means one statement
  // can hold about 7,200 bars, so a long backfill must be split.
  it("stores a backfill too long for one statement (8,000 bars)", async () => {
    const companyId = await addCompany();
    const bars = Array.from({ length: 8000 }, (_, index) =>
      bar(new Date(Date.UTC(2000, 0, 1) + index * 86_400_000).toISOString().slice(0, 10), 10 + index),
    );
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: bars }), NOW);
    expect(await db.$count(schema.priceDaily)).toBe(8000);
  });

  it("stores more than one chunk of bars (over 500)", async () => {
    const companyId = await addCompany();
    const bars = Array.from({ length: 1200 }, (_, index) =>
      bar(new Date(Date.UTC(2020, 0, 1) + index * 86_400_000).toISOString().slice(0, 10), 10 + index),
    );
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: bars }), NOW);
    expect(await db.$count(schema.priceDaily)).toBe(1200);
  });

  it("does nothing for an empty plan", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan(), NOW);
    expect(await db.$count(schema.priceDaily)).toBe(0);
    expect(await db.$count(schema.priceRevisions)).toBe(0);
    expect(await db.$count(schema.priceBarFirstSeen)).toBe(0);
    expect(await db.$count(schema.corporateActions)).toBe(0);
  });
});

describe("savePriceSync: revisions and first-seen times", () => {
  it("stores each revision with the detection time", async () => {
    const companyId = await addCompany();
    await savePriceSync(
      db,
      companyId,
      emptyPlan({
        barsToUpsert: [bar("2026-12-01", 11)],
        revisions: [{ date: "2026-12-01", previousClose: 10, newClose: 11 }],
      }),
      NOW,
    );
    const [row] = await db.select().from(schema.priceRevisions);
    expect(row).toMatchObject({ companyId, barDate: "2026-12-01", previousClose: 10, newClose: 11 });
    expect(row!.detectedAt).toEqual(NOW);
  });

  it("records when a new bar first appeared, and keeps the first time on a rerun", async () => {
    const companyId = await addCompany();
    const plan = emptyPlan({ barsToUpsert: [bar("2026-12-01", 10)], newBarDates: ["2026-12-01"] });
    await savePriceSync(db, companyId, plan, NOW);
    await savePriceSync(db, companyId, plan, new Date("2026-12-09T00:00:00Z"));
    const rows = await db.select().from(schema.priceBarFirstSeen);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.firstSeenAt).toEqual(NOW);
  });

  it("writes no first-seen time for a bar that was not new", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: [bar("2026-12-01", 10)] }), NOW);
    expect(await db.$count(schema.priceBarFirstSeen)).toBe(0);
  });
});

describe("savePriceSync: corporate actions", () => {
  const actionsOf = (companyId: number) =>
    db.select().from(schema.corporateActions).where(eq(schema.corporateActions.companyId, companyId));

  it("stores a split, a dividend and a review row in their own shapes", async () => {
    const companyId = await addCompany();
    await savePriceSync(
      db,
      companyId,
      emptyPlan({
        actions: [
          { kind: "split", exDate: "2026-12-01", numerator: 3, denominator: 2 },
          { kind: "dividend", exDate: "2026-12-02", amount: 0.25 },
          { kind: "review", exDate: "2026-12-03", reason: "LARGE_DIVIDEND", amount: 40, detail: "big one" },
        ],
      }),
      NOW,
    );
    const byKind = Object.fromEntries((await actionsOf(companyId)).map((row) => [row.kind, row]));
    expect(byKind["split"]).toMatchObject({
      exDate: "2026-12-01",
      splitNumerator: 3,
      splitDenominator: 2,
      amount: null,
      note: null,
      source: "tiingo",
    });
    expect(byKind["dividend"]).toMatchObject({
      exDate: "2026-12-02",
      splitNumerator: null,
      splitDenominator: null,
      amount: 0.25,
      note: null,
      source: "tiingo",
    });
    expect(byKind["review"]).toMatchObject({
      exDate: "2026-12-03",
      splitNumerator: null,
      splitDenominator: null,
      amount: 40,
      note: "LARGE_DIVIDEND: big one",
      source: "tiingo",
    });
  });

  it("updates an existing action of the same date and kind instead of adding one", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan({ actions: [{ kind: "dividend", exDate: "2026-12-02", amount: 0.25 }] }), NOW);
    await savePriceSync(db, companyId, emptyPlan({ actions: [{ kind: "dividend", exDate: "2026-12-02", amount: 0.3 }] }), NOW);
    const rows = await actionsOf(companyId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.amount).toBe(0.3);
  });

  it("lets a split and a dividend share an ex-date", async () => {
    const companyId = await addCompany();
    await savePriceSync(
      db,
      companyId,
      emptyPlan({
        actions: [
          { kind: "split", exDate: "2026-12-01", numerator: 2, denominator: 1 },
          { kind: "dividend", exDate: "2026-12-01", amount: 0.1 },
        ],
      }),
      NOW,
    );
    expect(await actionsOf(companyId)).toHaveLength(2);
  });

  it("keeps companies apart", async () => {
    const first = await addCompany("AAA");
    const second = await addCompany("BBB");
    const plan = emptyPlan({ actions: [{ kind: "dividend", exDate: "2026-12-02", amount: 0.25 }] });
    await savePriceSync(db, first, plan, NOW);
    await savePriceSync(db, second, plan, NOW);
    expect(await db.$count(schema.corporateActions)).toBe(2);
  });
});

describe("savePriceSync: all or nothing", () => {
  it("writes none of the plan when a later step fails", async () => {
    const companyId = await addCompany();
    // Two actions with the same date and kind in one insert make Postgres reject the statement.
    const plan = emptyPlan({
      barsToUpsert: [bar("2026-12-01", 11)],
      newBarDates: ["2026-12-01"],
      revisions: [{ date: "2026-12-01", previousClose: 10, newClose: 11 }],
      actions: [
        { kind: "dividend", exDate: "2026-12-02", amount: 0.25 },
        { kind: "dividend", exDate: "2026-12-02", amount: 0.3 },
      ],
    });
    await expect(savePriceSync(db, companyId, plan, NOW)).rejects.toThrow();
    expect(await db.$count(schema.priceDaily)).toBe(0);
    expect(await db.$count(schema.priceRevisions)).toBe(0);
    expect(await db.$count(schema.priceBarFirstSeen)).toBe(0);
    expect(await db.$count(schema.corporateActions)).toBe(0);
  });

  it("does not touch a stored bar when the plan fails", async () => {
    const companyId = await addCompany();
    await savePriceSync(db, companyId, emptyPlan({ barsToUpsert: [bar("2026-12-01", 10)] }), NOW);
    const failing = emptyPlan({
      barsToUpsert: [bar("2026-12-01", 99)],
      actions: [
        { kind: "dividend", exDate: "2026-12-02", amount: 1 },
        { kind: "dividend", exDate: "2026-12-02", amount: 2 },
      ],
    });
    await expect(savePriceSync(db, companyId, failing, NOW)).rejects.toThrow();
    const [row] = await db
      .select()
      .from(schema.priceDaily)
      .where(and(eq(schema.priceDaily.companyId, companyId), eq(schema.priceDaily.date, "2026-12-01")));
    expect(row!.close).toBe(10);
  });
});
