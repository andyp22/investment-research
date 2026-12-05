import { describe, expect, it } from "vitest";
import {
  classifyCorporateActions,
  findUnexplainedMoves,
  type PriceBar,
} from "./corporate-actions";
import { toSplitFraction } from "./split-fraction";

const bar = (
  date: string,
  close: number,
  extra: Partial<PriceBar> = {},
): PriceBar => ({ date, close, divCash: 0, splitFactor: 1, ...extra });

describe("toSplitFraction", () => {
  it("accepts Tiingo's rounded factor (AAPL 2014)", () => {
    expect(toSplitFraction(7.000007)).toEqual({ numerator: 7, denominator: 1 });
  });

  it("returns the lowest denominator", () => {
    expect(toSplitFraction(1.5)).toEqual({ numerator: 3, denominator: 2 });
    expect(toSplitFraction(2)).toEqual({ numerator: 2, denominator: 1 });
    expect(toSplitFraction(50)).toEqual({ numerator: 50, denominator: 1 });
  });

  it("handles reverse splits", () => {
    expect(toSplitFraction(0.1)).toEqual({ numerator: 1, denominator: 10 });
  });

  it("returns null when no simple fraction fits", () => {
    expect(toSplitFraction(1.37)).toBeNull();
    expect(toSplitFraction(0)).toBeNull();
    expect(toSplitFraction(-2)).toBeNull();
    expect(toSplitFraction(Number.NaN)).toBeNull();
  });

  it("respects a looser tolerance and a lower denominator limit", () => {
    expect(toSplitFraction(1.9965, 0.05, 2)).toEqual({
      numerator: 2,
      denominator: 1,
    });
    expect(toSplitFraction(1.3333, 0.05, 2)).toBeNull();
  });
});

describe("classifyCorporateActions", () => {
  it("records a vendor split with a clean fraction", () => {
    const actions = classifyCorporateActions([
      bar("2014-06-06", 645),
      bar("2014-06-09", 93, { splitFactor: 7.000007 }),
    ]);
    expect(actions).toEqual([
      {
        kind: "split",
        exDate: "2014-06-09",
        numerator: 7,
        denominator: 1,
      },
    ]);
  });

  it("records an ordinary dividend", () => {
    const actions = classifyCorporateActions([
      bar("2024-02-08", 100),
      bar("2024-02-09", 99.5, { divCash: 0.5 }),
    ]);
    expect(actions).toEqual([
      { kind: "dividend", exDate: "2024-02-09", amount: 0.5 },
    ]);
  });

  it("sends a dividend near half the price to review as a large dividend (GOOGL 2014)", () => {
    const actions = classifyCorporateActions([
      bar("2014-04-02", 1130),
      bar("2014-04-03", 566, { divCash: 567.97 }),
    ]);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      kind: "review",
      reason: "LARGE_DIVIDEND",
      amount: 567.97,
    });
  });

  it("sends a large special dividend to review, not to a split", () => {
    const actions = classifyCorporateActions([
      bar("2020-01-02", 100),
      bar("2020-01-03", 75, { divCash: 25 }),
    ]);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      kind: "review",
      reason: "LARGE_DIVIDEND",
    });
    expect(actions[0]).toMatchObject({ amount: 25 });
  });

  it("sends an odd split factor to review", () => {
    const actions = classifyCorporateActions([
      bar("2020-01-02", 100),
      bar("2020-01-03", 73, { splitFactor: 1.37 }),
    ]);
    expect(actions[0]).toMatchObject({
      kind: "review",
      reason: "UNRECOGNISED_SPLIT_FACTOR",
    });
    expect(actions[0]).toMatchObject({ amount: 1.37 });
  });

  it("does not test the first bar for a distribution, because it has no prior close", () => {
    const actions = classifyCorporateActions([
      bar("2020-01-02", 100, { divCash: 60 }),
    ]);
    expect(actions).toEqual([
      { kind: "dividend", exDate: "2020-01-02", amount: 60 },
    ]);
  });

  it("keeps a large dividend as a dividend when a real split is on the same day", () => {
    const actions = classifyCorporateActions([
      bar("2020-01-02", 100),
      bar("2020-01-03", 50, { splitFactor: 2, divCash: 30 }),
    ]);
    expect(actions.map((action) => action.kind)).toEqual(["split", "dividend"]);
  });
});

describe("findUnexplainedMoves", () => {
  const bars = [
    bar("2020-01-02", 100),
    bar("2020-01-03", 50),
    bar("2020-01-06", 52),
    bar("2020-01-07", 100),
    bar("2020-01-08", 101),
  ];

  it("lists large moves that no event explains", () => {
    const moves = findUnexplainedMoves(bars, new Set());
    expect(moves.map((move) => move.date)).toEqual([
      "2020-01-03",
      "2020-01-07",
    ]);
    expect(moves[0]!.change).toBeCloseTo(-0.5);
  });

  it("skips dates that a recorded event explains", () => {
    const moves = findUnexplainedMoves(bars, new Set(["2020-01-03"]));
    expect(moves.map((move) => move.date)).toEqual(["2020-01-07"]);
  });
});
