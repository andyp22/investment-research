import { describe, expect, it } from "vitest";
import { planFetchWindow, planPriceSync } from "./price-sync";
import { parseTiingoDailyCsv, type TiingoBar } from "./tiingo-csv";

const bar = (
  date: string,
  close: number,
  extra: Partial<TiingoBar> = {},
): TiingoBar => ({
  date,
  open: null,
  high: null,
  low: null,
  close,
  volume: null,
  adjClose: null,
  divCash: 0,
  splitFactor: 1,
  ...extra,
});

describe("parseTiingoDailyCsv", () => {
  const header =
    "date,close,high,low,open,volume,adjClose,adjHigh,adjLow,adjOpen,adjVolume,divCash,splitFactor";

  it("reads columns by name and sorts oldest first", () => {
    const text = [
      header,
      "2020-08-31,129.04,131,126,127.58,225702700,126.9,128,124,125,1,0.0,4.0",
      "2020-08-28,499.23,499.49,463.3,492.1,46907500,122.7,123,113,121,2,0.0,1.0",
    ].join("\n");
    const bars = parseTiingoDailyCsv(text);
    expect(bars.map((parsed) => parsed.date)).toEqual([
      "2020-08-28",
      "2020-08-31",
    ]);
    expect(bars[1]).toMatchObject({
      close: 129.04,
      volume: 225702700,
      adjClose: 126.9,
      divCash: 0,
      splitFactor: 4,
    });
  });

  it("handles a different column order and a time part in the date", () => {
    const text = [
      "splitFactor,divCash,close,date",
      "1,0.24,100.5,2024-02-09 00:00:00+00:00",
    ].join("\n");
    expect(parseTiingoDailyCsv(text)).toEqual([
      expect.objectContaining({
        date: "2024-02-09",
        close: 100.5,
        divCash: 0.24,
        splitFactor: 1,
        open: null,
        volume: null,
      }),
    ]);
  });

  it("returns no bars for empty text or a header only", () => {
    expect(parseTiingoDailyCsv("")).toEqual([]);
    expect(parseTiingoDailyCsv(header)).toEqual([]);
  });

  it("throws on a missing required column", () => {
    expect(() => parseTiingoDailyCsv("date,close\n2020-01-02,10")).toThrow(
      /divcash/i,
    );
  });

  it("throws on a bad number or a bad date", () => {
    expect(() =>
      parseTiingoDailyCsv("date,close,divCash,splitFactor\n2020-01-02,abc,0,1"),
    ).toThrow(/close/);
    expect(() =>
      parseTiingoDailyCsv("date,close,divCash,splitFactor\nJan 2,10,0,1"),
    ).toThrow(/bad date/);
  });
});

describe("planFetchWindow", () => {
  it("backfills when nothing is stored", () => {
    expect(planFetchWindow(null, "2010-01-01")).toEqual({
      startDate: "2010-01-01",
      isBackfill: true,
    });
  });

  it("re-pulls 14 calendar days before the newest stored bar", () => {
    expect(planFetchWindow("2026-11-25", "2010-01-01")).toEqual({
      startDate: "2026-11-11",
      isBackfill: false,
    });
  });
});

describe("planPriceSync", () => {
  it("finds new bars and revised raw closes", () => {
    const plan = planPriceSync({
      isBackfill: false,
      storedBars: [
        { date: "2026-11-20", close: 100 },
        { date: "2026-11-23", close: 101 },
      ],
      fetchedBars: [
        bar("2026-11-20", 100),
        bar("2026-11-23", 101.5),
        bar("2026-11-24", 102),
      ],
    });
    expect(plan.newBarDates).toEqual(["2026-11-24"]);
    expect(plan.revisions).toEqual([
      { date: "2026-11-23", previousClose: 101, newClose: 101.5 },
    ]);
    expect(plan.barsToUpsert).toHaveLength(3);
    expect(plan.newestBarDate).toBe("2026-11-24");
  });

  it("reports no revision when closes match", () => {
    const plan = planPriceSync({
      isBackfill: false,
      storedBars: [{ date: "2026-11-20", close: 100 }],
      fetchedBars: [bar("2026-11-20", 100)],
    });
    expect(plan.revisions).toEqual([]);
    expect(plan.newBarDates).toEqual([]);
  });

  it("drops actions on the first bar of an incremental window, and keeps them in a backfill", () => {
    const fetchedBars = [
      bar("2026-11-20", 100, { divCash: 0.5 }),
      bar("2026-11-23", 100, { divCash: 0.5 }),
    ];
    const incremental = planPriceSync({
      isBackfill: false,
      storedBars: [],
      fetchedBars,
    });
    expect(incremental.actions.map((action) => action.exDate)).toEqual([
      "2026-11-23",
    ]);
    const backfill = planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars,
    });
    expect(backfill.actions.map((action) => action.exDate)).toEqual([
      "2026-11-20",
      "2026-11-23",
    ]);
  });

  it("flags a big drop with no split, and not one that a split explains", () => {
    const unexplained = planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars: [bar("2026-11-20", 100), bar("2026-11-23", 40)],
    });
    expect(unexplained.unexplainedMoves.map((move) => move.date)).toEqual([
      "2026-11-23",
    ]);

    const explained = planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars: [
        bar("2026-11-20", 100),
        bar("2026-11-23", 40, { splitFactor: 2.5 }),
      ],
    });
    expect(explained.unexplainedMoves).toEqual([]);
    expect(explained.actions[0]).toMatchObject({
      kind: "split",
      numerator: 5,
      denominator: 2,
    });
  });

  it("returns an empty plan for no fetched bars", () => {
    const plan = planPriceSync({
      isBackfill: false,
      storedBars: [],
      fetchedBars: [],
    });
    expect(plan.barsToUpsert).toEqual([]);
    expect(plan.newestBarDate).toBeNull();
  });
});
