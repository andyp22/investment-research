import { describe, expect, it } from "vitest";
import type { AnnualRecord, Provenance } from "../sec/types";
import { CARRIED_WARNING_CODES, computeFundamentals, peerObservation } from "./fundamentals";
import type { PeerBenchmarks } from "./peers";
import { makeRecord } from "./test-records";

/** Hand-checked: all gates pass (Z' about 2.28, grey), Piotroski 8 of 8, every trend improves. */
const series = (): AnnualRecord[] => [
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

const benchmarks: PeerBenchmarks = {
  currentRatio: { groupLabel: "Test sector", count: 20, median: 1.0 },
  interestCoverage: { groupLabel: "Test sector", count: 20, median: 8 },
};
const options = { peerBenchmarks: benchmarks };

const filedOn = (date: string): Provenance => ({
  tags: ["test"],
  filed: date,
  firstFiled: date,
  accn: "test",
  derived: false,
});

describe("computeFundamentals", () => {
  it("combines gates, Piotroski and trends for a healthy improving company", () => {
    const result = computeFundamentals("industrial", series(), options);
    expect(result.scored).toBe(true);
    if (!result.scored) return;
    expect(result.newestPeriodEnd).toBe("2025-12-31");
    expect(result.priorPeriodEnd).toBe("2024-12-31");
    expect(result.gates).toHaveLength(5);
    expect(result.informational.map((signal) => signal.name)).toEqual([
      "altman_z_prime",
    ]);
    expect(result.failedGates).toEqual([]);
    expect(result.uncheckedGates).toEqual([]);
    expect(result.peerBenchmarks).toEqual(benchmarks);
    expect(result.piotroski.score).toEqual({
      passedCount: 8,
      computableCount: 8,
    });
    expect(result.improvement.every((signal) => signal.status === "pass")).toBe(
      true,
    );
    expect(result.carriedWarnings).toEqual([]);
    expect(result.inputsFirstPublicOn).toBeNull();
  });

  it("leaves the current-ratio gate unchecked, not passed, when no benchmark is given", () => {
    const result = computeFundamentals("industrial", series());
    expect(result.scored && result.uncheckedGates).toEqual([
      "current_ratio_vs_peers",
    ]);
    expect(result.scored && result.failedGates).toEqual([]);
    expect(result.scored && result.peerBenchmarks).toEqual({
      currentRatio: null,
      interestCoverage: null,
    });
  });

  it("fails the current-ratio gate for a company far below its peers", () => {
    const records = series();
    records[2]!.currentAssets = 50; // ratio 0.25 against a peer median of 1.0
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.failedGates).toEqual([
      "current_ratio_vs_peers",
    ]);
  });

  it("fails interest coverage that is below the floor and below half the sector median", () => {
    const records = series();
    records[2]!.ebit = 18; // coverage 2.0, peer floor 0.5 x 8 = 4
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.failedGates).toEqual(["interest_coverage"]);
  });

  it("leaves below-floor interest coverage unchecked, not passed, when there is no benchmark", () => {
    const records = series();
    records[2]!.ebit = 18;
    const result = computeFundamentals("industrial", records);
    expect(result.scored && result.uncheckedGates).toEqual([
      "interest_coverage",
      "current_ratio_vs_peers",
    ]);
    expect(result.scored && result.failedGates).toEqual([]);
  });

  it("keeps a distress-zone Altman Z' out of the failed gates", () => {
    const records = series();
    records[2]!.retainedEarnings = -5000; // drags Z' far below 1.23; no gate uses retained earnings
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.failedGates).toEqual([]);
    expect(result.scored && result.informational[0]!.status).toBe("fail");
    expect(result.scored && result.informational[0]!.reason).toContain(
      "distress",
    );
  });

  it("keeps an uncomputable Altman Z' out of the unchecked gates", () => {
    const records = series();
    records[2]!.retainedEarnings = null;
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.uncheckedGates).toEqual([]);
    expect(result.scored && result.informational[0]!.status).toBe(
      "not_computable",
    );
  });

  it("does not score other routes", () => {
    expect(computeFundamentals("financial", series(), options)).toMatchObject({
      scored: false,
      reason: "NOT_INDUSTRIAL",
    });
  });

  it("does not score zero records", () => {
    expect(computeFundamentals("industrial", [], options)).toMatchObject({
      scored: false,
      reason: "NO_RECORDS",
    });
  });

  it("does not score a stale newest record, and says why", () => {
    const records = series();
    records[2]!.issues.push({
      level: "warn",
      code: "STALE_SERIES",
      message:
        "Newest annual record ended 2025-12-31; a more recent 10-K may be missing.",
    });
    expect(computeFundamentals("industrial", records, options)).toMatchObject({
      scored: false,
      reason: "STALE_DATA",
    });
  });

  it("lists failed gates by name", () => {
    const records = series();
    records[2]!.operatingCashFlow = -5;
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.failedGates).toEqual([
      "operating_cash_flow_positive",
    ]);
  });

  it("lists gates that could not be checked, separately from failures", () => {
    const records = series();
    records[2]!.interestExpense = null;
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.uncheckedGates).toEqual([
      "interest_coverage",
    ]);
    expect(result.scored && result.failedGates).toEqual([]);
  });

  it("still scores a company with no usable prior year, with year-over-year tests not computable", () => {
    const result = computeFundamentals("industrial", [series()[2]!], options);
    expect(result.scored).toBe(true);
    if (!result.scored) return;
    expect(result.priorPeriodEnd).toBeNull();
    expect(result.piotroski.score.computableCount).toBe(3);
    expect(
      result.improvement.every((signal) => signal.status === "not_computable"),
    ).toBe(true);
  });

  it("keeps only the carried warning codes, once each and sorted", () => {
    const records = series();
    for (const code of [
      "TAG_SWITCH",
      "LIABILITIES_DERIVED",
      "TAG_SWITCH",
      "REVENUE_JUMP",
    ]) {
      records[2]!.issues.push({ level: "warn", code, message: "test" });
    }
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.carriedWarnings).toEqual([
      "LIABILITIES_DERIVED",
      "TAG_SWITCH",
    ]);
  });

  it("names exactly four warning codes to carry", () => {
    expect([...CARRIED_WARNING_CODES].sort()).toEqual([
      "LIABILITIES_DERIVED",
      "SHARES_JUMP",
      "TAG_GAP",
      "TAG_SWITCH",
    ]);
  });

  it("carries every one of them from the newest record, sorted, and nothing else", () => {
    const records = series();
    for (const code of ["TAG_SWITCH", "SHARES_JUMP", "TAG_GAP", "LIABILITIES_DERIVED", "REVENUE_JUMP"]) {
      records[2]!.issues.push({ level: "warn", code, message: "test" });
    }
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.carriedWarnings).toEqual([
      "LIABILITIES_DERIVED",
      "SHARES_JUMP",
      "TAG_GAP",
      "TAG_SWITCH",
    ]);
  });

  it("does not carry a warning that is only on an older record", () => {
    const records = series();
    records[0]!.issues.push({ level: "warn", code: "TAG_GAP", message: "test" });
    records[1]!.issues.push({ level: "warn", code: "SHARES_JUMP", message: "test" });
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.carriedWarnings).toEqual([]);
  });

  it("keeps a failed gate and an unchecked gate in their own lists when both occur", () => {
    const records = series();
    records[2]!.operatingCashFlow = -5; // fails operating_cash_flow_positive
    records[2]!.interestExpense = null; // leaves interest_coverage unchecked
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.failedGates).toEqual(["operating_cash_flow_positive"]);
    expect(result.scored && result.uncheckedGates).toEqual(["interest_coverage"]);
  });

  it("takes the latest first-public date across every record used, including a restated prior year", () => {
    const records = series();
    records[2]!.provenance.netIncome = filedOn("2026-02-10");
    // A prior-year value first reported later than the newest record's still counts.
    records[1]!.provenance.totalAssets = filedOn("2026-04-01");
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.inputsFirstPublicOn).toBe("2026-04-01");
  });
});

describe("computeFundamentals: which inputs set inputsFirstPublicOn", () => {
  // retainedEarnings is read only by Altman Z' (informational); interestExpense only by the safety gates.
  it("counts an input that only the informational Altman Z' reads", () => {
    const records = series();
    records[2]!.provenance.retainedEarnings = filedOn("2026-05-01");
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.inputsFirstPublicOn).toBe("2026-05-01");
  });

  it("counts an input that only the safety gates read", () => {
    const records = series();
    records[2]!.provenance.interestExpense = filedOn("2026-06-01");
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.inputsFirstPublicOn).toBe("2026-06-01");
  });

  it("is null when no input has a first-public date", () => {
    const result = computeFundamentals("industrial", series(), options);
    expect(result.scored && result.inputsFirstPublicOn).toBeNull();
  });

  const fourYears = (): AnnualRecord[] => {
    const records = series();
    const oldest = { ...makeRecord({}, true, "2022-12-31"), ...records[0]!, periodEnd: "2022-12-31", year: 2022 };
    return [oldest, ...records];
  };

  it("counts the oldest record of the trend window", () => {
    const records = series();
    records[0]!.provenance.revenue = filedOn("2026-07-01");
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.inputsFirstPublicOn).toBe("2026-07-01");
  });

  it("ignores a record older than the window: it feeds no score", () => {
    const records = fourYears();
    records[0]!.provenance = { revenue: filedOn("2026-08-01") };
    const result = computeFundamentals("industrial", records, options);
    expect(result.scored && result.inputsFirstPublicOn).toBeNull();
  });

  it("uses the window it is given: a longer window brings that older record in", () => {
    const records = fourYears();
    records[0]!.provenance = { revenue: filedOn("2026-08-01") };
    const result = computeFundamentals("industrial", records, { ...options, trendWindowYears: 4 });
    expect(result.scored && result.inputsFirstPublicOn).toBe("2026-08-01");
  });

  it("builds the trend signals over the window it is given", () => {
    const records = fourYears();
    const rules = (window?: number) => {
      const result = computeFundamentals("industrial", records, window ? { ...options, trendWindowYears: window } : options);
      return result.scored ? result.improvement[0]!.rule : "";
    };
    expect(rules()).toContain("2 year(s) earlier");
    expect(rules(4)).toContain("3 year(s) earlier");
    expect(rules(2)).toContain("1 year(s) earlier");
  });

  it("refuses a window under 2 years", () => {
    expect(() => computeFundamentals("industrial", series(), { ...options, trendWindowYears: 1 })).toThrow(RangeError);
  });
});

describe("peerObservation", () => {
  it("returns the newest record's current ratio and interest coverage for an eligible company", () => {
    const observation = peerObservation("industrial", "Utilities", series());
    expect(observation).toMatchObject({
      sector: "Utilities",
      currentRatio: 1.75,
    });
    expect(observation?.interestCoverage).toBeCloseTo(140 / 9, 6);
  });

  it("has no interest coverage when interest expense is zero", () => {
    const records = series();
    records[2]!.interestExpense = 0;
    expect(
      peerObservation("industrial", "Utilities", records)?.interestCoverage,
    ).toBeNull();
  });

  it("returns null for a company that would not be scored, so it is not counted as a peer", () => {
    expect(peerObservation("financial", "Financials", series())).toBeNull();
    expect(peerObservation("industrial", "Utilities", [])).toBeNull();
  });
});
