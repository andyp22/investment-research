import { describe, expect, it } from "vitest";
import {
  classifyCorporateActions,
  findUnexplainedMoves,
  type PriceBar,
} from "./corporate-actions";

const bar = (
  date: string,
  close: number,
  extra: Partial<PriceBar> = {},
): PriceBar => ({ date, close, divCash: 0, splitFactor: 1, ...extra });

describe("classifyCorporateActions: nothing to report", () => {
  it("gives nothing for no bars, one plain bar, or plain bars", () => {
    expect(classifyCorporateActions([])).toEqual([]);
    expect(classifyCorporateActions([bar("2026-01-02", 10)])).toEqual([]);
    expect(
      classifyCorporateActions([bar("2026-01-02", 10), bar("2026-01-05", 11)]),
    ).toEqual([]);
  });

  it("ignores a zero or negative dividend", () => {
    const actions = classifyCorporateActions([
      bar("2026-01-02", 10),
      bar("2026-01-05", 10, { divCash: 0 }),
      bar("2026-01-06", 10, { divCash: -0.5 }),
    ]);
    expect(actions).toEqual([]);
  });

  it.each([1 + 1e-10, 1 + 1e-7, 1.00005, 1 - 0.00005])(
    "records no split for a factor of %s: it is 1 within the split tolerance, not a 1-for-1 split",
    (factor) => {
      expect(
        classifyCorporateActions([
          bar("2026-01-02", 10),
          bar("2026-01-05", 10, { splitFactor: factor }),
        ]),
      ).toEqual([]);
    },
  );

  // The test for "no split" is absolute (|factor - 1| > 1e-4) but toSplitFraction judges by relative
  // error, so a factor just above 1.0001 passed the first and still read as 1-for-1.
  it.each([1.000100005, 1.00010001])(
    "records no split for %s: it reads as 1-for-1 even though it is just over the absolute tolerance",
    (factor) => {
      expect(
        classifyCorporateActions([
          bar("2026-01-02", 10),
          bar("2026-01-05", 10, { splitFactor: factor }),
        ]),
      ).toEqual([]);
    },
  );

  it("sends 1.0001001 to review: it is just outside the relative tolerance and matches no split", () => {
    const actions = classifyCorporateActions([
      bar("2026-01-02", 10),
      bar("2026-01-05", 10, { splitFactor: 1.0001001 }),
    ]);
    expect(actions).toEqual([
      expect.objectContaining({ kind: "review", reason: "UNRECOGNISED_SPLIT_FACTOR" }),
    ]);
  });

  it("still flags a large dividend on a day whose factor only reads as 1-for-1", () => {
    // Before the fix that day counted as a split day, so the 60 dividend was filed as an ordinary dividend.
    const actions = classifyCorporateActions([
      bar("2026-01-02", 100),
      bar("2026-01-05", 40, { splitFactor: 1.000100005, divCash: 60 }),
    ]);
    expect(actions).toEqual([
      expect.objectContaining({ kind: "review", reason: "LARGE_DIVIDEND" }),
    ]);
  });

  it("sends a factor just outside that tolerance of 1 to review, since it matches no real split", () => {
    const actions = classifyCorporateActions([
      bar("2026-01-02", 10),
      bar("2026-01-05", 10, { splitFactor: 1.0002 }),
    ]);
    expect(actions).toEqual([
      expect.objectContaining({ kind: "review", reason: "UNRECOGNISED_SPLIT_FACTOR" }),
    ]);
  });
});

describe("classifyCorporateActions: the large dividend threshold", () => {
  const dividendOf = (amount: number, fraction?: number) =>
    classifyCorporateActions(
      [bar("2026-01-02", 100), bar("2026-01-05", 80, { divCash: amount })],
      fraction === undefined ? {} : { largeDividendFraction: fraction },
    )[0]!;

  it("20% of the prior close is a large dividend, just under is ordinary", () => {
    expect(dividendOf(20)).toMatchObject({ kind: "review", reason: "LARGE_DIVIDEND", amount: 20 });
    expect(dividendOf(19.99)).toMatchObject({ kind: "dividend", amount: 19.99 });
  });

  it("uses the fraction it is given", () => {
    expect(dividendOf(10, 0.1)).toMatchObject({ kind: "review", reason: "LARGE_DIVIDEND" });
    expect(dividendOf(30, 0.5)).toMatchObject({ kind: "dividend" });
    expect(dividendOf(50, 0.5)).toMatchObject({ kind: "review" });
  });

  it("compares with the PRIOR close, not the day's own close", () => {
    // 25 is 20% of 125 (prior) but over 20% of 100 (own close): prior 125 makes it exactly the threshold.
    const actions = classifyCorporateActions([
      bar("2026-01-02", 125),
      bar("2026-01-05", 100, { divCash: 25 }),
    ]);
    expect(actions[0]).toMatchObject({ kind: "review" });
    const below = classifyCorporateActions([
      bar("2026-01-02", 130),
      bar("2026-01-05", 100, { divCash: 25 }),
    ]);
    expect(below[0]).toMatchObject({ kind: "dividend" });
  });

  it("is an ordinary dividend when the prior close is zero, or on the first bar", () => {
    expect(
      classifyCorporateActions([bar("2026-01-02", 0), bar("2026-01-05", 5, { divCash: 5 })])[0],
    ).toMatchObject({ kind: "dividend" });
    expect(
      classifyCorporateActions([bar("2026-01-02", 100, { divCash: 90 })])[0],
    ).toMatchObject({ kind: "dividend" });
  });

  it("does not throw when the day's close is zero, and says so in the detail", () => {
    const [action] = classifyCorporateActions([
      bar("2026-01-02", 100),
      bar("2026-01-05", 0, { divCash: 50 }),
    ]);
    expect(action).toMatchObject({ kind: "review", reason: "LARGE_DIVIDEND" });
    expect(action!.kind === "review" && action.detail).toContain("NaN");
  });

  it("puts the ex-date and amount on the review row", () => {
    expect(dividendOf(40)).toMatchObject({ exDate: "2026-01-05", amount: 40 });
  });
});

describe("classifyCorporateActions: splits", () => {
  const splitOf = (factor: number) =>
    classifyCorporateActions([bar("2026-01-02", 100), bar("2026-01-05", 50, { splitFactor: factor })]);

  it.each([
    [2, 2, 1],
    [1.5, 3, 2],
    [0.5, 1, 2],
    [0.1, 1, 10],
    [20, 20, 1],
  ])("factor %s is a %i-for-%i split", (factor, numerator, denominator) => {
    expect(splitOf(factor)).toEqual([
      { kind: "split", exDate: "2026-01-05", numerator, denominator },
    ]);
  });

  it.each([0, -2, 1.2345678])(
    "factor %s goes to review as an unrecognised split factor, keeping the factor",
    (factor) => {
      expect(splitOf(factor)).toEqual([
        expect.objectContaining({
          kind: "review",
          reason: "UNRECOGNISED_SPLIT_FACTOR",
          amount: factor,
        }),
      ]);
    },
  );

  it("a split and a dividend on the same day are two actions, the split first", () => {
    const actions = classifyCorporateActions([
      bar("2026-01-02", 100),
      bar("2026-01-05", 50, { splitFactor: 2, divCash: 0.3 }),
    ]);
    expect(actions.map((action) => action.kind)).toEqual(["split", "dividend"]);
  });

  it("an odd factor and a dividend on the same day: a review row and an ordinary dividend", () => {
    const actions = classifyCorporateActions([
      bar("2026-01-02", 100),
      bar("2026-01-05", 50, { splitFactor: 1.2345678, divCash: 40 }),
    ]);
    expect(actions.map((action) => action.kind)).toEqual(["review", "dividend"]);
  });

  it("returns actions in date order, one per event", () => {
    const actions = classifyCorporateActions([
      bar("2026-01-02", 100),
      bar("2026-01-05", 50, { splitFactor: 2 }),
      bar("2026-01-06", 50, { divCash: 0.1 }),
      bar("2026-01-07", 25, { splitFactor: 2 }),
    ]);
    expect(actions.map((action) => action.exDate)).toEqual([
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
    ]);
  });
});

describe("findUnexplainedMoves: thresholds", () => {
  const moveTo = (close: number, options = {}) =>
    findUnexplainedMoves([bar("2026-01-02", 100), bar("2026-01-05", close)], new Set(), options);

  it("flags a fall of 45% or more, and not a smaller one", () => {
    expect(moveTo(54.99)).toHaveLength(1);
    expect(moveTo(55.01)).toHaveLength(0);
  });

  it("flags a fall of exactly 45%", () => {
    expect(moveTo(55)).toHaveLength(1);
  });

  it("flags a rise of 80% or more, and not a smaller one", () => {
    expect(moveTo(180.01)).toHaveLength(1);
    expect(moveTo(179.99)).toHaveLength(0);
  });

  it("flags a rise of exactly 80%", () => {
    expect(moveTo(180)).toHaveLength(1);
  });

  it("flags exact boundaries on prices with two decimals, not only on round numbers", () => {
    const flagged = (previous: number, close: number) =>
      findUnexplainedMoves([bar("2026-01-02", previous), bar("2026-01-05", close)], new Set());
    expect(flagged(20, 11)).toHaveLength(1); // -45%
    expect(flagged(47.2, 25.96)).toHaveLength(1); // -45%
    expect(flagged(12.5, 22.5)).toHaveLength(1); // +80%
    // These compute as -0.44999999999999996 and 0.7999999999999998 in floating point.
    expect(flagged(1.2, 0.66)).toHaveLength(1); // -45%
    expect(flagged(1.05, 1.89)).toHaveLength(1); // +80%
    expect(flagged(1.1, 1.98)).toHaveLength(1); // +80%
  });

  it("does not flag an ordinary move, up or down", () => {
    expect(moveTo(95)).toHaveLength(0);
    expect(moveTo(110)).toHaveLength(0);
  });

  it("uses the thresholds it is given", () => {
    expect(moveTo(90, { dropThreshold: -0.1 })).toHaveLength(1);
    expect(moveTo(110, { riseThreshold: 0.1 })).toHaveLength(1);
    expect(moveTo(60, { dropThreshold: -0.5 })).toHaveLength(0);
  });

  it("reports the dates, closes and the fractional change", () => {
    expect(moveTo(40)).toEqual([
      { date: "2026-01-05", previousClose: 100, close: 40, change: -0.6 },
    ]);
  });
});

describe("findUnexplainedMoves: what it skips", () => {
  it("needs two bars", () => {
    expect(findUnexplainedMoves([], new Set())).toEqual([]);
    expect(findUnexplainedMoves([bar("2026-01-02", 100)], new Set())).toEqual([]);
  });

  it("skips a date that an event explains, and only that date", () => {
    const bars = [bar("2026-01-02", 100), bar("2026-01-05", 40), bar("2026-01-06", 10)];
    const moves = findUnexplainedMoves(bars, new Set(["2026-01-05"]));
    expect(moves.map((move) => move.date)).toEqual(["2026-01-06"]);
  });

  it("skips a move from a zero or negative prior close, without dividing by zero", () => {
    expect(
      findUnexplainedMoves([bar("2026-01-02", 0), bar("2026-01-05", 50)], new Set()),
    ).toEqual([]);
  });

  it("lists several moves in date order", () => {
    const moves = findUnexplainedMoves(
      [bar("2026-01-02", 100), bar("2026-01-05", 40), bar("2026-01-06", 100)],
      new Set(),
    );
    expect(moves.map((move) => move.date)).toEqual(["2026-01-05", "2026-01-06"]);
  });
});
