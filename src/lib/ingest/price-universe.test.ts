import { describe, expect, it } from "vitest";
import {
  selectPriceUniverse,
  type PriceUniverseCandidate,
} from "./price-universe";

type Rec = PriceUniverseCandidate["records"][number];

const usableRecords = (count: number): Rec[] =>
  Array.from({ length: count }, () => ({ usable: true, issues: [] }));

const company = (
  ticker: string,
  usableCount: number,
  extra: Partial<PriceUniverseCandidate> = {},
): PriceUniverseCandidate => ({
  ticker,
  route: "industrial",
  records: usableRecords(usableCount),
  ...extra,
});

const unusableNewest = (ticker: string): PriceUniverseCandidate => ({
  ticker,
  route: "industrial",
  records: [
    ...usableRecords(4),
    {
      usable: false,
      issues: [{ level: "error", code: "MISSING_NET_INCOME", message: "" }],
    },
  ],
});

const codeFor = (result: { dropped: { ticker: string; code: string }[] }, ticker: string) =>
  result.dropped.find((dropped) => dropped.ticker === ticker)?.code;

describe("selectPriceUniverse: eligibility", () => {
  const result = selectPriceUniverse([
    company("OKAY", 10),
    company("EXACT", 3),
    company("SHORT", 2),
    company("NONE", 0),
    unusableNewest("BROKEN"),
    company("SKIPPED", 10, { route: "excluded" }),
    {
      ticker: "MIXED",
      route: "industrial",
      // Four records but only two usable: usable records are what count.
      records: [
        { usable: false, issues: [] },
        { usable: true, issues: [] },
        { usable: false, issues: [] },
        { usable: true, issues: [] },
      ],
    },
  ]);

  it("keeps usable companies with at least three usable records, plus SPY", () => {
    expect(result.tickers).toEqual(["EXACT", "OKAY", "SPY"]);
  });

  it("says why each other company was dropped", () => {
    expect(codeFor(result, "SHORT")).toBe("TOO_FEW_USABLE");
    expect(codeFor(result, "MIXED")).toBe("TOO_FEW_USABLE");
    expect(codeFor(result, "NONE")).toBe("NO_RECORDS");
    expect(codeFor(result, "BROKEN")).toBe("NEWEST_UNUSABLE");
    expect(codeFor(result, "SKIPPED")).toBe("ROUTE_EXCLUDED");
    expect(result.dropped.find((dropped) => dropped.ticker === "BROKEN")?.detail).toContain(
      "MISSING_NET_INCOME",
    );
  });

  it("respects a different minimum", () => {
    const two = selectPriceUniverse([company("SHORT", 2)], { minUsableRecords: 2 });
    expect(two.tickers).toEqual(["SHORT", "SPY"]);
  });
});

describe("selectPriceUniverse: always kept", () => {
  it("keeps open positions even when their fundamentals are unusable, and alerts", () => {
    const result = selectPriceUniverse([
      { ...unusableNewest("HELD"), hasOpenPosition: true },
      company("EMPTY", 0, { hasOpenPosition: true }),
    ]);
    expect(result.tickers).toEqual(["EMPTY", "HELD", "SPY"]);
    expect(result.alerts.map((alert) => alert.code)).toEqual([
      "POSITION_NOT_SCORABLE",
      "POSITION_NOT_SCORABLE",
    ]);
    expect(result.dropped).toEqual([]);
  });

  it("does not alert for an open position that is scorable", () => {
    const result = selectPriceUniverse([company("HELD", 8, { hasOpenPosition: true })]);
    expect(result.tickers).toEqual(["HELD", "SPY"]);
    expect(result.alerts).toEqual([]);
  });
});

describe("selectPriceUniverse: budget guard", () => {
  it("drops the shortest histories first when over capacity", () => {
    // maxSymbols 6, reserve 1: capacity 5 = SPY plus four companies.
    const result = selectPriceUniverse(
      [company("A", 10), company("B", 9), company("C", 8), company("D", 7), company("E", 6), company("F", 3)],
      { maxSymbols: 6, reserve: 1 },
    );
    expect(result.tickers).toEqual(["A", "B", "C", "D", "SPY"]);
    expect(codeFor(result, "E")).toBe("OVER_BUDGET");
    expect(codeFor(result, "F")).toBe("OVER_BUDGET");
    expect(result.budget).toEqual({ maxSymbols: 6, capacity: 5, selected: 5, overCapacity: false });
  });

  it("breaks ties by ticker so the result is stable", () => {
    const result = selectPriceUniverse([company("B", 5), company("A", 5), company("C", 5)], {
      maxSymbols: 3,
      reserve: 0,
    });
    expect(result.tickers).toEqual(["A", "B", "SPY"]);
  });

  it("keeps symbols already fetched this month and adds no new ones when over capacity", () => {
    const result = selectPriceUniverse(
      [
        company("OLD1", 4, { fetchedThisMonth: true }),
        company("OLD2", 4, { fetchedThisMonth: true }),
        company("NEW", 10),
      ],
      { maxSymbols: 3, reserve: 0 },
    );
    expect(result.tickers).toEqual(["OLD1", "OLD2", "SPY"]);
    expect(codeFor(result, "NEW")).toBe("OVER_BUDGET");
    expect(result.budget.overCapacity).toBe(false);

    const tight = selectPriceUniverse(
      [company("OLD1", 4, { fetchedThisMonth: true }), company("OLD2", 4, { fetchedThisMonth: true })],
      { maxSymbols: 2, reserve: 0 },
    );
    expect(tight.tickers).toEqual(["OLD1", "OLD2", "SPY"]);
    expect(tight.budget.overCapacity).toBe(true);
  });

  it("with the defaults, a 500-company universe leaves a reserve of 5 and drops the shortest histories", () => {
    // Mirrors the real shape: 3 companies with no records, two with 3 records, the rest with 10.
    const universe = Array.from({ length: 500 }, (_, position) => {
      const ticker = `T${String(position).padStart(3, "0")}`;
      if (position < 3) return company(ticker, 0);
      if (position === 3 || position === 4) return company(ticker, 3);
      return company(ticker, 10);
    });
    const result = selectPriceUniverse(universe);
    expect(result.tickers).toHaveLength(495);
    expect(result.tickers).toContain("SPY");
    expect(codeFor(result, "T003")).toBe("OVER_BUDGET");
    expect(codeFor(result, "T004")).toBe("OVER_BUDGET");
    expect(codeFor(result, "T000")).toBe("NO_RECORDS");
    expect(result.budget.capacity).toBe(495);
  });
});

describe("selectPriceUniverse: alerts", () => {
  it("flags a stale series without excluding it", () => {
    const stale: PriceUniverseCandidate = {
      ticker: "CLX",
      route: "industrial",
      records: [
        ...usableRecords(5),
        { usable: true, issues: [{ level: "warn", code: "STALE_SERIES", message: "" }] },
      ],
    };
    const result = selectPriceUniverse([stale]);
    expect(result.tickers).toEqual(["CLX", "SPY"]);
    expect(result.alerts.map((alert) => `${alert.ticker}:${alert.code}`)).toEqual(["CLX:STALE_SERIES"]);
  });
});
