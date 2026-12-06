import { describe, expect, it } from "vitest";
import type { FundamentalsResult } from "./fundamentals";
import { NO_PEER_BENCHMARKS } from "./peers";
import {
  DEFAULT_RANKING_PARAMETERS,
  FUNDAMENTALS_METHODOLOGY_VERSION,
  compareForDisplay,
  rankCandidates,
  scoreFundamentals,
  type TrendContext,
} from "./ranking";
import { buildTrendDistributions } from "./trend-percentiles";

const TREND_NAMES = [
  "revenue_growth",
  "operating_margin_trend",
  "roa_trend",
  "leverage_trend",
];

/** A scored result with only the parts the ranking reads. Trend values: null = not computable. */
const scored = (options: {
  piotroskiPassed?: number;
  piotroskiComputable?: number;
  trendValues?: (number | null)[];
  failedGates?: string[];
  uncheckedGates?: string[];
}): FundamentalsResult => ({
  scored: true,
  newestPeriodEnd: "2025-12-31",
  priorPeriodEnd: "2024-12-31",
  gates: [],
  informational: [],
  peerBenchmarks: NO_PEER_BENCHMARKS,
  failedGates: options.failedGates ?? [],
  uncheckedGates: options.uncheckedGates ?? [],
  piotroski: {
    signals: [],
    score: {
      passedCount: options.piotroskiPassed ?? 8,
      computableCount: options.piotroskiComputable ?? 8,
    },
  },
  improvement: TREND_NAMES.map((name, position) => {
    const value = (options.trendValues ?? [5, 5, 5, 1])[position] ?? null;
    return {
      name,
      status: value === null ? ("not_computable" as const) : ("pass" as const),
      value,
      rule: "",
      reason: "",
      fieldsUsed: [],
    };
  }),
  inputsFirstPublicOn: null,
  carriedWarnings: [],
});

/** Five peers in sector "Test" with every trend value 1 to 5: 5 is the 90th percentile, 3 the 50th, 1 the 10th. */
const trendContext = (sector: string | null = "Test"): TrendContext => ({
  sector,
  distributions: buildTrendDistributions(
    [1, 2, 3, 4, 5].map((value) => ({
      sector: "Test",
      values: {
        revenue_growth: value,
        operating_margin_trend: value,
        roa_trend: value,
        leverage_trend: value,
      },
    })),
    5,
  ),
});

const score = (
  result: FundamentalsResult,
  sector: string | null = "Test",
  parameters = DEFAULT_RANKING_PARAMETERS,
) => scoreFundamentals(result, trendContext(sector), parameters);

describe("scoreFundamentals: components", () => {
  it("scores the best trends at the 90th sector percentile (leverage falling counts as better)", () => {
    const result = score(scored({}));
    expect(result.trendPercentiles).toEqual({
      revenue_growth: 90,
      operating_margin_trend: 90,
      roa_trend: 90,
      leverage_trend: 90,
    });
    expect(result.qualityScore).toBe(100);
    expect(result.improvementScore).toBe(90);
    expect(result.overallScore).toBe(95);
    expect(result.candidate).toBe(true);
    expect(result.notCandidateReasons).toEqual([]);
  });

  it("averages the percentiles of the computable trend signals", () => {
    expect(score(scored({ trendValues: [5, 1, 3, 3] })).improvementScore).toBe(
      50,
    );
    expect(
      score(scored({ trendValues: [5, 1, 3, null] })).improvementScore,
    ).toBe(50);
  });

  it("scores the share of computable Piotroski tests passed, so fewer computable tests are not penalized", () => {
    const result = score(
      scored({
        piotroskiPassed: 6,
        piotroskiComputable: 8,
        trendValues: [3, 3, 3, 3],
      }),
    );
    expect(result.qualityScore).toBe(75);
    expect(result.improvementScore).toBe(50);
    expect(result.overallScore).toBe(62.5);
    expect(
      score(scored({ piotroskiPassed: 7, piotroskiComputable: 7 }))
        .qualityScore,
    ).toBe(100);
  });

  it("blends quality and improvement with the weights", () => {
    const result = score(scored({ trendValues: [3, 3, 3, 3] }), "Test", {
      ...DEFAULT_RANKING_PARAMETERS,
      qualityWeight: 0.75,
      improvementWeight: 0.25,
    });
    expect(result.overallScore).toBe(87.5);
  });

  it("gives different overall scores to companies the binary version would have tied", () => {
    const strong = score(scored({ trendValues: [5, 5, 5, 1] }));
    const weaker = score(scored({ trendValues: [4, 4, 4, 2] }));
    expect(strong.overallScore!).toBeGreaterThan(weaker.overallScore!);
  });
});

describe("scoreFundamentals: candidates", () => {
  it("has no improvement score and is not a candidate when the sector has no distribution", () => {
    for (const sector of ["Other", null]) {
      const result = score(scored({}), sector);
      expect(result.improvementScore).toBeNull();
      expect(result.candidate).toBe(false);
      expect(result.notCandidateReasons[0]).toContain(
        "INSUFFICIENT_IMPROVEMENT",
      );
    }
  });

  it("needs at least the minimum number of trend percentiles (3 of 4)", () => {
    for (const trendValues of [
      [5, null, null, null],
      [5, 1, null, null],
    ]) {
      const result = score(scored({ trendValues }));
      expect(result.improvementScore).toBeNull();
      expect(result.candidate).toBe(false);
      expect(result.notCandidateReasons[0]).toContain(
        "INSUFFICIENT_IMPROVEMENT",
      );
    }
    expect(score(scored({ trendValues: [5, 1, 3, null] })).candidate).toBe(
      true,
    );
  });

  it("is not a candidate when a gate failed, but still reports the component scores", () => {
    const result = score(scored({ failedGates: ["debt_to_assets"] }));
    expect(result.candidate).toBe(false);
    expect(result.notCandidateReasons).toEqual([
      "FAILED_GATES: debt_to_assets",
    ]);
    expect(result.qualityScore).toBe(100);
    expect(result.overallScore).toBeNull();
  });

  it("allows up to the maximum number of unchecked gates and rejects more", () => {
    const two = score(
      scored({ uncheckedGates: ["current_ratio_vs_peers", "debt_to_assets"] }),
    );
    expect(two.candidate).toBe(true);
    const three = score(
      scored({
        uncheckedGates: [
          "interest_coverage",
          "current_ratio_vs_peers",
          "operating_cash_flow_positive",
        ],
      }),
    );
    expect(three.candidate).toBe(false);
    expect(three.notCandidateReasons[0]).toContain("TOO_MANY_UNCHECKED_GATES");
  });

  it("requires at least one leverage gate (interest coverage or debt to assets) to have been checked", () => {
    const both = score(
      scored({ uncheckedGates: ["interest_coverage", "debt_to_assets"] }),
    );
    expect(both.candidate).toBe(false);
    expect(both.notCandidateReasons).toEqual([
      "NO_LEVERAGE_GATE_CHECKED: interest_coverage and debt_to_assets are both unchecked",
    ]);
    expect(
      score(scored({ uncheckedGates: ["interest_coverage"] })).candidate,
    ).toBe(true);
    expect(
      score(scored({ uncheckedGates: ["debt_to_assets"] })).candidate,
    ).toBe(true);
  });

  it("can switch the leverage rule off", () => {
    const result = score(
      scored({ uncheckedGates: ["interest_coverage", "debt_to_assets"] }),
      "Test",
      {
        ...DEFAULT_RANKING_PARAMETERS,
        requireLeverageGateChecked: false,
      },
    );
    expect(result.candidate).toBe(true);
  });

  it("has no quality score and is not a candidate with too few computable Piotroski tests", () => {
    const result = score(
      scored({ piotroskiPassed: 3, piotroskiComputable: 4 }),
    );
    expect(result.qualityScore).toBeNull();
    expect(result.candidate).toBe(false);
    expect(result.notCandidateReasons[0]).toContain("INSUFFICIENT_PIOTROSKI");
  });

  it("lists every reason at once", () => {
    const result = score(
      scored({
        failedGates: ["positive_equity_or_profitable"],
        piotroskiComputable: 3,
        trendValues: [null, null, null, null],
      }),
    );
    expect(result.notCandidateReasons).toHaveLength(3);
  });

  it("gives a company that was not scored no scores and the reason", () => {
    const result = score({
      scored: false,
      reason: "STALE_DATA",
      message: "Stale data: ...",
    });
    expect(result).toEqual({
      candidate: false,
      notCandidateReasons: ["NOT_SCORED: STALE_DATA"],
      qualityScore: null,
      improvementScore: null,
      trendPercentiles: {},
      overallScore: null,
    });
  });

  it("rejects weights that are negative or both zero", () => {
    expect(() =>
      score(scored({}), "Test", {
        ...DEFAULT_RANKING_PARAMETERS,
        qualityWeight: -1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      score(scored({}), "Test", {
        ...DEFAULT_RANKING_PARAMETERS,
        qualityWeight: 0,
        improvementWeight: 0,
      }),
    ).toThrow(RangeError);
  });
});

describe("scoreFundamentals: weights", () => {
  const withWeights = (qualityWeight: number, improvementWeight: number) => () =>
    score(scored({}), "Test", { ...DEFAULT_RANKING_PARAMETERS, qualityWeight, improvementWeight });

  it("rejects a negative weight even when the other one is large enough to keep the total positive", () => {
    expect(withWeights(-1, 2)).toThrow(RangeError);
    expect(withWeights(2, -1)).toThrow(RangeError);
  });

  it("accepts a weight of zero when the other is positive, and then ignores that component", () => {
    expect(withWeights(0, 1)).not.toThrow();
    expect(withWeights(1, 0)).not.toThrow();
    const qualityOnly = score(scored({ piotroskiPassed: 4, piotroskiComputable: 8 }), "Test", {
      ...DEFAULT_RANKING_PARAMETERS,
      qualityWeight: 1,
      improvementWeight: 0,
    });
    expect(qualityOnly.overallScore).toBe(50);
  });
});

describe("scoreFundamentals: edges of the minimums", () => {
  it("scores quality at exactly the minimum number of computable Piotroski tests (5), and not below it", () => {
    const atMinimum = score(scored({ piotroskiPassed: 5, piotroskiComputable: 5 }));
    expect(atMinimum.qualityScore).toBe(100);
    expect(atMinimum.notCandidateReasons.join()).not.toContain("INSUFFICIENT_PIOTROSKI");
    expect(score(scored({ piotroskiPassed: 4, piotroskiComputable: 4 })).qualityScore).toBeNull();
  });

  it("gives no percentile to a trend signal that has no value, whatever its status", () => {
    const result = scored({});
    if (!result.scored) throw new Error("fixture");
    result.improvement[0] = { ...result.improvement[0]!, status: "pass", value: null };
    const outcome = score(result);
    expect(outcome.trendPercentiles["revenue_growth"]).toBeNull();
    // The other three still count: 3 of 4 is the minimum.
    expect(outcome.improvementScore).toBe(90);
  });

  it("gives no percentile to a not_computable trend signal even if it carries a value", () => {
    const result = scored({});
    if (!result.scored) throw new Error("fixture");
    result.improvement[0] = { ...result.improvement[0]!, status: "not_computable", value: 5 };
    expect(score(result).trendPercentiles["revenue_growth"]).toBeNull();
  });
});

describe("the methodology version", () => {
  // A deliberate pin. Changing a rule, weight or threshold means bumping this string (see /bump-methodology)
  // and updating this line in the same commit, so old snapshots stay interpretable.
  it("is fundamentals-2", () => {
    expect(FUNDAMENTALS_METHODOLOGY_VERSION).toBe("fundamentals-2");
  });
});

describe("rankCandidates", () => {
  it("shares a rank between equal scores and skips the next one (1, 2, 2, 4)", () => {
    const ranks = rankCandidates([
      { key: "A", overallScore: 90, qualityScore: 90 },
      { key: "B", overallScore: 80, qualityScore: 100 },
      { key: "C", overallScore: 80, qualityScore: 60 },
      { key: "D", overallScore: 70, qualityScore: 70 },
    ]);
    expect([...ranks.entries()]).toEqual([
      ["A", 1],
      ["B", 2],
      ["C", 2],
      ["D", 4],
    ]);
  });

  it("gives no rank to entries without an overall score", () => {
    const ranks = rankCandidates([
      { key: "A", overallScore: 50, qualityScore: 50 },
      { key: "B", overallScore: null, qualityScore: 100 },
    ]);
    expect(ranks.has("B")).toBe(false);
    expect(ranks.get("A")).toBe(1);
  });
});

describe("compareForDisplay", () => {
  it("orders by overall, then quality, then key, with unscored entries last", () => {
    const entries = [
      { key: "Z", overallScore: null, qualityScore: 100 },
      { key: "C", overallScore: 80, qualityScore: 60 },
      { key: "B", overallScore: 80, qualityScore: 100 },
      { key: "A", overallScore: 80, qualityScore: 100 },
      { key: "D", overallScore: 90, qualityScore: 10 },
    ];
    expect(
      [...entries].sort(compareForDisplay).map((entry) => entry.key),
    ).toEqual(["D", "A", "B", "C", "Z"]);
  });

  const tied = (
    key: string,
    uncheckedGateCount: number | null,
    piotroskiComputable: number | null,
    qualityScore: number,
  ) => ({
    key,
    overallScore: 100,
    qualityScore,
    uncheckedGateCount,
    piotroskiComputable,
  });

  it("puts fewer unchecked gates first, then more computable tests, then higher quality, then key", () => {
    const entries = [
      tied("D", 1, 8, 100),
      tied("C", 0, 6, 100),
      tied("B", 0, 8, 90),
      tied("A", 0, 8, 100),
      tied("E", 0, 8, 100),
    ];
    expect(
      [...entries].sort(compareForDisplay).map((item) => item.key),
    ).toEqual(["A", "E", "B", "C", "D"]);
  });

  it("does not change ranks: equal overall scores still share a rank", () => {
    const ranks = rankCandidates([tied("A", 0, 8, 100), tied("B", 2, 6, 100)]);
    expect(ranks.get("A")).toBe(1);
    expect(ranks.get("B")).toBe(1);
  });

  it("sorts a missing gate count after a present one whichever way round it is asked", () => {
    const missing = tied("X", null, 8, 100);
    const present = tied("Y", 2, 8, 100);
    expect(compareForDisplay(missing, present)).toBeGreaterThan(0);
    expect(compareForDisplay(present, missing)).toBeLessThan(0);
    expect(compareForDisplay(tied("X", null, 8, 100), tied("Y", 0, 8, 100))).toBeGreaterThan(0);
  });

  it("treats two missing gate counts as equal and goes on to the next tie-break", () => {
    expect(compareForDisplay(tied("X", null, 9, 100), tied("Y", null, 8, 100))).toBeLessThan(0);
    expect(compareForDisplay(tied("X", null, 8, 100), tied("Y", null, 9, 100))).toBeGreaterThan(0);
  });

  it("sorts a missing count after a present one", () => {
    const entries = [tied("X", null, 8, 100), tied("Y", 2, 8, 100)];
    expect(
      [...entries].sort(compareForDisplay).map((item) => item.key),
    ).toEqual(["Y", "X"]);
  });
});
