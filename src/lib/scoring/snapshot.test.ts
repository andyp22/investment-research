import { describe, expect, it } from "vitest";
import { computeFundamentals } from "./fundamentals";
import { buildTrendDistributions, trendValuesOf } from "./trend-percentiles";
import {
  DEFAULT_RANKING_PARAMETERS,
  FUNDAMENTALS_METHODOLOGY_VERSION,
  scoreFundamentals,
} from "./ranking";
import { DEFAULT_SAFETY_THRESHOLDS } from "./safety-gates";
import { buildSnapshotRow, type SnapshotParameters } from "./snapshot";
import { makeRecord } from "./test-records";

const parameters: SnapshotParameters = {
  ranking: DEFAULT_RANKING_PARAMETERS,
  thresholds: DEFAULT_SAFETY_THRESHOLDS,
  trendWindowYears: 3,
  minimumPeers: 5,
};

const improvingSeries = () => [
  makeRecord(
    {
      revenue: 900,
      grossProfit: 270,
      ebit: 90,
      netIncome: 60,
      totalAssets: 1000,
      totalEquity: 400,
      totalLiabilities: 600,
      retainedEarnings: 200,
      currentAssets: 300,
      currentLiabilities: 200,
      totalDebt: 320,
      operatingCashFlow: 80,
      interestExpense: 10,
    },
    true,
    "2023-12-31",
  ),
  makeRecord(
    {
      revenue: 1000,
      grossProfit: 310,
      ebit: 110,
      netIncome: 75,
      totalAssets: 1000,
      totalEquity: 430,
      totalLiabilities: 570,
      retainedEarnings: 250,
      currentAssets: 320,
      currentLiabilities: 200,
      totalDebt: 300,
      operatingCashFlow: 95,
      interestExpense: 10,
    },
    true,
    "2024-12-31",
  ),
  makeRecord(
    {
      revenue: 1100,
      grossProfit: 360,
      ebit: 140,
      netIncome: 100,
      totalAssets: 1000,
      totalEquity: 470,
      totalLiabilities: 530,
      retainedEarnings: 320,
      currentAssets: 350,
      currentLiabilities: 200,
      totalDebt: 250,
      operatingCashFlow: 130,
      interestExpense: 9,
    },
    true,
    "2025-12-31",
  ),
];

const benchmarks = {
  currentRatio: { groupLabel: "Test", count: 20, median: 1 },
  interestCoverage: { groupLabel: "Test", count: 20, median: 8 },
};

describe("buildSnapshotRow", () => {
  const result = computeFundamentals("industrial", improvingSeries(), {
    peerBenchmarks: benchmarks,
  });
  // Four peers whose trends are all zero, so this improving company sits at the 90th percentile on every signal.
  const trend = {
    sector: "Utilities",
    distributions: buildTrendDistributions(
      [
        {
          sector: "Utilities",
          values: trendValuesOf(result.scored ? result.improvement : []),
        },
        ...[1, 2, 3, 4].map(() => ({
          sector: "Utilities",
          values: {
            revenue_growth: 0,
            operating_margin_trend: 0,
            roa_trend: 0,
            leverage_trend: 0,
          },
        })),
      ],
      5,
    ),
  };
  const score = scoreFundamentals(result, trend);
  const row = buildSnapshotRow({
    companyId: 7,
    asOf: "2026-11-28",
    universe: "sp500",
    tagPolicy: "fallback",
    scoringRoute: "industrial",
    sector: "Utilities",
    result,
    score,
    rank: 1,
    candidateCount: 120,
    parameters,
  });

  it("fills the identity columns and the fundamentals-only score columns", () => {
    expect(row.companyId).toBe(7);
    expect(row.asOfDate).toBe("2026-11-28");
    expect(row.methodologyVersion).toBe(FUNDAMENTALS_METHODOLOGY_VERSION);
    expect(row.qualityScore).toBe(100);
    expect(row.overallScore).toBe(95);
  });

  it("leaves valuation, momentum, risk, price and fair values null (not built yet)", () => {
    for (const column of [
      row.valuationScore,
      row.momentumScore,
      row.riskScore,
      row.price,
      row.fairValueBear,
      row.fairValueBase,
      row.fairValueBull,
    ]) {
      expect(column).toBeNull();
    }
  });

  it("stores the rank, the rules, the full result and the caveats in detail", () => {
    const detail = row.detail as Record<string, unknown>;
    expect(detail.kind).toBe("fundamentals");
    expect(detail.rank).toBe(1);
    expect(detail.candidateCount).toBe(120);
    expect(detail.sector).toBe("Utilities");
    expect(detail.improvementMethod).toContain("sector percentile");
    expect(
      (detail.score as { improvementScore: number }).improvementScore,
    ).toBe(90);
    expect(detail.parameters).toEqual(parameters);
    expect(detail.result).toEqual(result);
    expect(
      (detail.caveats as string[]).some((caveat) =>
        caveat.includes("point-in-time"),
      ),
    ).toBe(true);
  });

  it("survives a JSON round trip (it goes into a jsonb column)", () => {
    const text = JSON.stringify(row.detail);
    expect(JSON.parse(text)).toEqual(row.detail);
  });

  it("writes a row with null scores and the reason for a company that was not scored", () => {
    const notScored = computeFundamentals("financial", improvingSeries());
    const notScoredRow = buildSnapshotRow({
      companyId: 8,
      asOf: "2026-11-28",
      universe: "sp500",
      tagPolicy: "fallback",
      scoringRoute: "financial",
      sector: "Financials",
      result: notScored,
      score: scoreFundamentals(notScored, {
        sector: "Financials",
        distributions: new Map(),
      }),
      rank: null,
      candidateCount: 120,
      parameters,
    });
    expect(notScoredRow.qualityScore).toBeNull();
    expect(notScoredRow.overallScore).toBeNull();
    const detail = notScoredRow.detail as {
      result: { scored: boolean; reason: string };
      rank: number | null;
    };
    expect(detail.result).toMatchObject({
      scored: false,
      reason: "NOT_INDUSTRIAL",
    });
    expect(detail.rank).toBeNull();
  });
});
