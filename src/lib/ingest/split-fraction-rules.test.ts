import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_DENOMINATOR,
  SPLIT_RELATIVE_TOLERANCE,
  toSplitFraction,
} from "./split-fraction";

describe("toSplitFraction: real splits", () => {
  it("has the documented defaults", () => {
    expect(SPLIT_RELATIVE_TOLERANCE).toBe(1e-4);
    expect(DEFAULT_MAX_DENOMINATOR).toBe(20);
  });

  it.each([
    [2, 2, 1],
    [4, 4, 1],
    [20, 20, 1],
    [1.5, 3, 2],
    [0.5, 1, 2],
    [0.1, 1, 10],
    [0.05, 1, 20],
    [2 / 3, 2, 3],
    [1, 1, 1],
  ])("factor %s is %i-for-%i", (factor, numerator, denominator) => {
    expect(toSplitFraction(factor)).toEqual({ numerator, denominator });
  });

  it("returns the reduced fraction: 4 is 4-for-1, never 8-for-2", () => {
    expect(toSplitFraction(4)).toEqual({ numerator: 4, denominator: 1 });
    expect(toSplitFraction(0.25)).toEqual({ numerator: 1, denominator: 4 });
  });

  it("accepts the vendor's rounding: AAPL 2014 came back as 7.000007", () => {
    expect(toSplitFraction(7.000007)).toEqual({ numerator: 7, denominator: 1 });
  });
});

describe("toSplitFraction: the tolerance", () => {
  it("accepts 4/3 written to 5 digits and rejects it written to 3", () => {
    expect(toSplitFraction(1.33333)).toEqual({ numerator: 4, denominator: 3 });
    expect(toSplitFraction(1.333)).toBeNull();
  });

  it("is relative: the same relative error passes for 2 and for 200", () => {
    expect(toSplitFraction(2 * (1 + 0.5e-4))).toEqual({ numerator: 2, denominator: 1 });
    expect(toSplitFraction(200 * (1 + 0.5e-4))).toEqual({ numerator: 200, denominator: 1 });
    expect(toSplitFraction(2 * (1 + 2e-4))).toBeNull();
  });

  // Characterisation of a weakness, not a wish: above about 50 the tolerance band is wider than the
  // gap between fractions with a denominator up to 20, so a factor that is no real split still matches.
  // If this test fails, someone has tightened the rule; update it and the known issue together.
  it("accepts a meaningless large-denominator fraction for a big odd factor (known weakness)", () => {
    expect(toSplitFraction(200.04)).toEqual({ numerator: 3401, denominator: 17 });
  });

  it("uses the tolerance it is given", () => {
    expect(toSplitFraction(7.000007, 0)).toBeNull();
    expect(toSplitFraction(7, 0)).toEqual({ numerator: 7, denominator: 1 });
    expect(toSplitFraction(2.05, 0.05)).toEqual({ numerator: 2, denominator: 1 });
  });
});

describe("toSplitFraction: the largest denominator", () => {
  it("tries denominators up to the limit and no further", () => {
    expect(toSplitFraction(1.5, undefined, 2)).toEqual({ numerator: 3, denominator: 2 });
    expect(toSplitFraction(1.5, undefined, 1)).toBeNull();
    expect(toSplitFraction(1 / 20)).toEqual({ numerator: 1, denominator: 20 });
    expect(toSplitFraction(1 / 21)).toBeNull();
    expect(toSplitFraction(1 / 21, undefined, 21)).toEqual({ numerator: 1, denominator: 21 });
  });
});

describe("toSplitFraction: input that is not a split", () => {
  it.each([0, -2, -0.5, Number.NaN, Infinity, -Infinity])("gives null for %s", (factor) => {
    expect(toSplitFraction(factor)).toBeNull();
  });

  it("gives null for a factor too small to round to a whole numerator", () => {
    expect(toSplitFraction(0.001)).toBeNull();
  });

  it("never returns a zero numerator, even when the tolerance is loose enough to allow it", () => {
    expect(toSplitFraction(0.001, 1)).toBeNull();
  });

  it("gives null for a spin-off style factor that matches no fraction", () => {
    expect(toSplitFraction(1.2345678)).toBeNull();
  });
});
