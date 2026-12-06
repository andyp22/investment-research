import { describe, expect, it } from "vitest";
import {
  planFetchWindow,
  planPriceSync,
  REPULL_OVERLAP_DAYS,
  REVISION_TOLERANCE,
} from "./price-sync";
import type { TiingoBar } from "./tiingo-csv";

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

describe("planFetchWindow", () => {
  it("re-pulls 14 days by default", () => {
    expect(REPULL_OVERLAP_DAYS).toBe(14);
  });

  it.each([
    ["2026-03-10", "2026-02-24"], // across a month end
    ["2024-03-05", "2024-02-20"], // leap year
    ["2026-03-05", "2026-02-19"], // not a leap year
    ["2026-01-05", "2025-12-22"], // across a year end
    ["2026-11-25", "2026-11-11"],
  ])("starts 14 days before %s: %s", (newest, expected) => {
    expect(planFetchWindow(newest, "2010-01-01").startDate).toBe(expected);
  });

  it("uses the overlap it is given, including none", () => {
    expect(planFetchWindow("2026-11-25", "2010-01-01", 0).startDate).toBe("2026-11-25");
    expect(planFetchWindow("2026-11-25", "2010-01-01", 30).startDate).toBe("2026-10-26");
  });

  it("uses the backfill start date as given, and only when nothing is stored", () => {
    expect(planFetchWindow(null, "1999-12-31")).toEqual({
      startDate: "1999-12-31",
      isBackfill: true,
    });
    expect(planFetchWindow("2026-11-25", "1999-12-31").startDate).not.toBe("1999-12-31");
  });

  it("is never a backfill when a bar is stored", () => {
    expect(planFetchWindow("2010-01-04", "2010-01-01").isBackfill).toBe(false);
  });
});

describe("planPriceSync: revisions", () => {
  const plan = (fetchedClose: number, storedClose = 100) =>
    planPriceSync({
      isBackfill: false,
      storedBars: [{ date: "2026-11-20", close: storedClose }],
      fetchedBars: [bar("2026-11-20", fetchedClose)],
    });

  it("uses a tolerance of 1e-6", () => {
    expect(REVISION_TOLERANCE).toBe(1e-6);
  });

  it("ignores a difference below the tolerance and reports one above it", () => {
    expect(plan(100 + 5e-7).revisions).toEqual([]);
    expect(plan(100 + 2e-6).revisions).toHaveLength(1);
  });

  it("reports a fall as well as a rise, with both closes", () => {
    expect(plan(99).revisions).toEqual([
      { date: "2026-11-20", previousClose: 100, newClose: 99 },
    ]);
    expect(plan(101).revisions).toEqual([
      { date: "2026-11-20", previousClose: 100, newClose: 101 },
    ]);
  });

  it("a revised bar is not a new bar", () => {
    expect(plan(101).newBarDates).toEqual([]);
  });

  it("still upserts a revised bar, so the stored close is updated", () => {
    expect(plan(101).barsToUpsert.map((fetched) => fetched.close)).toEqual([101]);
  });

  it("does not report a stored bar that the fetch did not return", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [
        { date: "2026-11-18", close: 90 },
        { date: "2026-11-20", close: 100 },
      ],
      fetchedBars: [bar("2026-11-20", 100)],
    });
    expect(result.revisions).toEqual([]);
    expect(result.newBarDates).toEqual([]);
  });

  it("reports several revisions in date order", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [
        { date: "2026-11-19", close: 10 },
        { date: "2026-11-20", close: 20 },
      ],
      fetchedBars: [bar("2026-11-19", 11), bar("2026-11-20", 21)],
    });
    expect(result.revisions.map((revision) => revision.date)).toEqual([
      "2026-11-19",
      "2026-11-20",
    ]);
  });
});

describe("planPriceSync: new bars and the newest date", () => {
  it("lists every fetched date that is not stored, in order", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [{ date: "2026-11-20", close: 100 }],
      fetchedBars: [bar("2026-11-20", 100), bar("2026-11-23", 101), bar("2026-11-24", 102)],
    });
    expect(result.newBarDates).toEqual(["2026-11-23", "2026-11-24"]);
    expect(result.newestBarDate).toBe("2026-11-24");
  });

  it("treats every bar as new when nothing is stored", () => {
    const result = planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars: [bar("2026-11-20", 100), bar("2026-11-23", 101)],
    });
    expect(result.newBarDates).toEqual(["2026-11-20", "2026-11-23"]);
    expect(result.revisions).toEqual([]);
  });

  it("upserts every fetched bar, changed or not", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [{ date: "2026-11-20", close: 100 }],
      fetchedBars: [bar("2026-11-20", 100), bar("2026-11-23", 101)],
    });
    expect(result.barsToUpsert.map((fetched) => fetched.date)).toEqual([
      "2026-11-20",
      "2026-11-23",
    ]);
  });

  it("gives no newest date and nothing to do for an empty fetch", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [{ date: "2026-11-20", close: 100 }],
      fetchedBars: [],
    });
    expect(result).toMatchObject({
      barsToUpsert: [],
      newBarDates: [],
      revisions: [],
      actions: [],
      unexplainedMoves: [],
      newestBarDate: null,
    });
  });

  it("does not change its inputs, and returns its own copy of the bars", () => {
    const fetchedBars = [bar("2026-11-20", 100)];
    const storedBars = [{ date: "2026-11-20", close: 100 }];
    const snapshot = JSON.stringify([fetchedBars, storedBars]);
    const result = planPriceSync({ isBackfill: false, storedBars, fetchedBars });
    result.barsToUpsert.pop();
    expect(JSON.stringify([fetchedBars, storedBars])).toBe(snapshot);
  });
});

describe("planPriceSync: actions in an incremental window", () => {
  const withSplitOn = (splitDate: string, isBackfill: boolean) =>
    planPriceSync({
      isBackfill,
      storedBars: [],
      fetchedBars: [
        bar("2026-11-18", 100),
        bar("2026-11-19", 25, { splitFactor: 4 }),
        bar("2026-11-20", 26),
      ].map((each) => each),
    }).actions.filter((action) => action.exDate === splitDate);

  it("drops an action on the first fetched bar of an incremental window: it is already stored", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [],
      fetchedBars: [bar("2026-11-18", 25, { splitFactor: 4 }), bar("2026-11-19", 26)],
    });
    expect(result.actions).toEqual([]);
  });

  it("keeps an action on the second fetched bar", () => {
    expect(withSplitOn("2026-11-19", false)).toHaveLength(1);
  });

  it("keeps an action on the first bar of a backfill", () => {
    const result = planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars: [bar("2026-11-18", 25, { splitFactor: 4 }), bar("2026-11-19", 26)],
    });
    expect(result.actions).toHaveLength(1);
  });
});

describe("planPriceSync: which events explain a big move", () => {
  const dropAfter = (secondBar: Partial<TiingoBar>) =>
    planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars: [bar("2026-11-18", 100), bar("2026-11-19", 40, secondBar)],
    });

  it("flags a 60% drop with nothing recorded", () => {
    expect(dropAfter({}).unexplainedMoves.map((move) => move.date)).toEqual(["2026-11-19"]);
  });

  it("a split explains it", () => {
    expect(dropAfter({ splitFactor: 2.5 }).unexplainedMoves).toEqual([]);
  });

  it("a review row for an odd split factor explains it too", () => {
    expect(dropAfter({ splitFactor: 2.4999999 }).actions[0]).toMatchObject({ kind: "split" });
    expect(dropAfter({ splitFactor: 1.2345678 }).unexplainedMoves).toEqual([]);
  });

  it("a large dividend sent to review explains the drop", () => {
    const result = dropAfter({ divCash: 60 });
    expect(result.actions[0]).toMatchObject({ kind: "review", reason: "LARGE_DIVIDEND" });
    expect(result.unexplainedMoves).toEqual([]);
  });

  it("an ordinary dividend does not explain a drop", () => {
    const result = planPriceSync({
      isBackfill: true,
      storedBars: [],
      fetchedBars: [bar("2026-11-18", 1000), bar("2026-11-19", 400, { divCash: 1 })],
    });
    expect(result.actions[0]).toMatchObject({ kind: "dividend" });
    expect(result.unexplainedMoves).toHaveLength(1);
  });

  it("never reports a move on the first bar of the window: there is no prior bar", () => {
    const result = planPriceSync({
      isBackfill: false,
      storedBars: [],
      fetchedBars: [bar("2026-11-18", 1), bar("2026-11-19", 1.01)],
    });
    expect(result.unexplainedMoves).toEqual([]);
  });
});
