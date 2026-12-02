import { describe, expect, it } from "vitest";
import {
  buildTrendDistributions,
  trendPercentile,
  trendValuesOf,
  type TrendObservation,
} from "./trend-percentiles";
import type { ScoreSignal } from "./types";

const peers = (
  sector: string,
  values: number[],
  signalName = "revenue_growth",
): TrendObservation[] =>
  values.map((value) => ({ sector, values: { [signalName]: value } }));

describe("trendValuesOf", () => {
  it("takes each signal's value and null for signals that were not computable", () => {
    const signals: ScoreSignal[] = [
      {
        name: "revenue_growth",
        status: "pass",
        value: 0.2,
        rule: "",
        reason: "",
        fieldsUsed: [],
      },
      {
        name: "roa_trend",
        status: "not_computable",
        value: null,
        rule: "",
        reason: "",
        fieldsUsed: [],
      },
    ];
    expect(trendValuesOf(signals)).toEqual({
      revenue_growth: 0.2,
      roa_trend: null,
    });
  });
});

describe("buildTrendDistributions", () => {
  it("keeps a signal only in sectors with enough computable values", () => {
    const distributions = buildTrendDistributions(
      [
        ...peers("Utilities", [1, 2, 3, 4, 5]),
        ...peers("Energy", [1, 2, 3, 4]),
      ],
      5,
    );
    expect(distributions.get("Utilities")?.get("revenue_growth")).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(distributions.has("Energy")).toBe(false);
  });

  it("ignores unknown sectors and null values", () => {
    const distributions = buildTrendDistributions(
      [
        ...peers("Utilities", [1, 2, 3, 4, 5]),
        { sector: "Utilities", values: { revenue_growth: null } },
        { sector: null, values: { revenue_growth: 99 } },
      ],
      5,
    );
    expect(distributions.get("Utilities")?.get("revenue_growth")).toHaveLength(
      5,
    );
  });
});

describe("trendPercentile", () => {
  const distributions = buildTrendDistributions(
    [
      ...peers("Utilities", [1, 2, 3, 4, 5], "revenue_growth"),
      ...peers("Utilities", [1, 2, 3, 4, 5], "leverage_trend"),
    ],
    5,
  );

  it("is the mid-rank share of the sector below the value", () => {
    expect(
      trendPercentile(distributions, "Utilities", "revenue_growth", 5),
    ).toBe(90);
    expect(
      trendPercentile(distributions, "Utilities", "revenue_growth", 3),
    ).toBe(50);
    expect(
      trendPercentile(distributions, "Utilities", "revenue_growth", 1),
    ).toBe(10);
  });

  it("inverts signals where lower is better (falling leverage scores high)", () => {
    expect(
      trendPercentile(distributions, "Utilities", "leverage_trend", 1),
    ).toBe(90);
    expect(
      trendPercentile(distributions, "Utilities", "leverage_trend", 5),
    ).toBe(10);
  });

  it("gives equal values the same percentile, using half of the ties", () => {
    const tied = buildTrendDistributions(peers("Energy", [0, 0, 0, 0, 0]), 5);
    expect(trendPercentile(tied, "Energy", "revenue_growth", 0)).toBe(50);
  });

  it("is null for an unknown sector, a missing sector or a signal without a distribution", () => {
    expect(
      trendPercentile(distributions, "Energy", "revenue_growth", 3),
    ).toBeNull();
    expect(
      trendPercentile(distributions, null, "revenue_growth", 3),
    ).toBeNull();
    expect(
      trendPercentile(distributions, "Utilities", "roa_trend", 3),
    ).toBeNull();
  });
});
