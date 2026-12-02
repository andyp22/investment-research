import { describe, expect, it } from "vitest";
import type { AnnualRecord } from "../sec/types";
import { checkEligibility } from "./eligibility";
import type { PeerBenchmark, PeerBenchmarks } from "./peers";
import {
  DEFAULT_SAFETY_THRESHOLDS,
  currentRatioOf,
  evaluateSafetyGates,
  interestCoverageOf,
} from "./safety-gates";
import { makeRecord } from "./test-records";
import { summarizeSignals } from "./types";

const healthy = {
  totalEquity: 400,
  netIncome: 80,
  ebit: 100,
  interestExpense: 10,
  totalDebt: 200,
  totalAssets: 1000,
  currentAssets: 300,
  currentLiabilities: 150,
  operatingCashFlow: 120,
};

const benchmark = (groupLabel: string, median: number): PeerBenchmark => ({
  groupLabel,
  count: 20,
  median,
});

/** A sector with a current-ratio median of 1.0 and an interest-coverage median of 8. */
const typicalSector: PeerBenchmarks = {
  currentRatio: benchmark("Test sector", 1.0),
  interestCoverage: benchmark("Test sector", 8),
};

const gates = (
  record: AnnualRecord,
  benchmarks: PeerBenchmarks | null | undefined = typicalSector,
) => evaluateSafetyGates(record, DEFAULT_SAFETY_THRESHOLDS, benchmarks);

const statusByName = (
  record: AnnualRecord,
  benchmarks: PeerBenchmarks | null | undefined = typicalSector,
) =>
  Object.fromEntries(
    gates(record, benchmarks).map((signal) => [signal.name, signal.status]),
  );

describe("evaluateSafetyGates", () => {
  it("passes every gate for a healthy record", () => {
    const summary = summarizeSignals(gates(makeRecord(healthy)));
    expect(summary.failed).toEqual([]);
    expect(summary.notComputable).toEqual([]);
    expect(summary.passed).toHaveLength(5);
  });

  it("treats untagged debt as not computable, not as debt-free", () => {
    const record = makeRecord({ ...healthy, totalDebt: null });
    expect(statusByName(record).debt_to_assets).toBe("not_computable");
  });

  it("fails high leverage", () => {
    const record = makeRecord({ ...healthy, totalDebt: 700 });
    expect(statusByName(record).debt_to_assets).toBe("fail");
  });

  it("fails negative operating cash flow", () => {
    const record = makeRecord({ ...healthy, operatingCashFlow: -5 });
    expect(statusByName(record).operating_cash_flow_positive).toBe("fail");
  });
});

describe("debt_to_assets with untagged debt (bounded by total liabilities)", () => {
  const untaggedDebt = (totalLiabilities: number | null, totalAssets = 1000) =>
    makeRecord({ ...healthy, totalDebt: null, totalAssets, totalLiabilities });
  const debtSignal = (record: AnnualRecord) =>
    gates(record).find((signal) => signal.name === "debt_to_assets")!;

  it("passes when total liabilities are within the limit of assets, since debt is part of liabilities", () => {
    const signal = debtSignal(untaggedDebt(400));
    expect(signal.status).toBe("pass");
    expect(signal.value).toBe(0.4);
    expect(signal.fieldsUsed).toContain("totalLiabilities");
    expect(signal.caveats?.[0]).toContain("upper bound");
  });

  it("passes exactly at the limit", () => {
    expect(debtSignal(untaggedDebt(600)).status).toBe("pass");
  });

  it("stays not_computable, never fails, when the bound is above the limit", () => {
    expect(debtSignal(untaggedDebt(800)).status).toBe("not_computable");
    expect(debtSignal(untaggedDebt(5000)).status).toBe("not_computable");
  });

  it("stays not_computable when total liabilities or assets are unknown", () => {
    expect(debtSignal(untaggedDebt(null)).status).toBe("not_computable");
    expect(debtSignal(untaggedDebt(400, 0)).status).toBe("not_computable");
  });

  it("ignores the bound when debt is tagged", () => {
    const record = makeRecord({
      ...healthy,
      totalDebt: 700,
      totalLiabilities: 100,
    });
    expect(debtSignal(record).status).toBe("fail");
    expect(debtSignal(record).fieldsUsed).not.toContain("totalLiabilities");
  });
});

describe("positive_equity_or_profitable", () => {
  const withEquity = (
    totalEquity: number | null,
    netIncome: number | null,
    operatingCashFlow: number | null,
  ) => makeRecord({ ...healthy, totalEquity, netIncome, operatingCashFlow });
  const equityStatus = (record: AnnualRecord) =>
    statusByName(record).positive_equity_or_profitable;

  it("passes positive equity even for a loss-making company (the other gates judge losses)", () => {
    expect(equityStatus(withEquity(400, -10, -5))).toBe("pass");
  });

  it("passes non-positive equity when net income and operating cash flow are both positive", () => {
    expect(equityStatus(withEquity(-9994, 11348, 12233))).toBe("pass");
  });

  it("fails non-positive equity with a net loss", () => {
    expect(equityStatus(withEquity(-50, -10, 120))).toBe("fail");
  });

  it("fails non-positive equity with negative operating cash flow", () => {
    expect(equityStatus(withEquity(-50, 80, -5))).toBe("fail");
  });

  it("treats zero equity as not positive", () => {
    expect(equityStatus(withEquity(0, -10, 120))).toBe("fail");
    expect(equityStatus(withEquity(0, 80, 120))).toBe("pass");
  });

  it("fails when one measure is known to be non-positive even if the other is unknown", () => {
    expect(equityStatus(withEquity(-50, -5, null))).toBe("fail");
    expect(equityStatus(withEquity(-50, null, -5))).toBe("fail");
  });

  it("is not computable when equity is not positive and profitability cannot be judged", () => {
    expect(equityStatus(withEquity(-50, null, 120))).toBe("not_computable");
    expect(equityStatus(withEquity(-50, 80, null))).toBe("not_computable");
  });

  it("is not computable when equity is missing", () => {
    expect(equityStatus(withEquity(null, 80, 120))).toBe("not_computable");
  });
});

describe("interest_coverage (absolute floor, then the sector)", () => {
  const withCoverage = (ebit: number, interestExpense: number) =>
    makeRecord({ ...healthy, ebit, interestExpense });
  const coverageSignal = (
    record: AnnualRecord,
    benchmarks: PeerBenchmarks | null | undefined = typicalSector,
  ) =>
    gates(record, benchmarks).find(
      (signal) => signal.name === "interest_coverage",
    )!;

  it("passes at or above the absolute floor without needing any peer benchmark", () => {
    const signal = coverageSignal(withCoverage(30, 10), null);
    expect(signal.status).toBe("pass");
    expect(signal.value).toBe(3);
  });

  it("fails below the floor when also below half the sector median", () => {
    // coverage 2.0, sector median 8, peer floor 4
    const signal = coverageSignal(withCoverage(20, 10));
    expect(signal.status).toBe("fail");
    expect(signal.value).toBe(2);
  });

  it("passes below the floor when the sector is low across the board (a utility)", () => {
    const utilities: PeerBenchmarks = {
      currentRatio: benchmark("Utilities", 0.74),
      interestCoverage: benchmark("Utilities", 2.49),
    };
    // coverage 2.37 is below 3, but not below half of 2.49
    expect(coverageSignal(withCoverage(23.7, 10), utilities).status).toBe(
      "pass",
    );
    expect(coverageSignal(withCoverage(15, 10), utilities).status).toBe("pass"); // 1.5, above the peer floor of 1.245
    expect(coverageSignal(withCoverage(10, 10), utilities).status).toBe("fail"); // 1.0, below it
  });

  it("passes exactly at half the sector median", () => {
    const sector: PeerBenchmarks = {
      ...typicalSector,
      interestCoverage: benchmark("Test", 3),
    };
    // coverage 1.5 = 0.5 x 3
    expect(coverageSignal(withCoverage(15, 10), sector).status).toBe("pass");
  });

  it("fails a loss-making company (negative coverage) against a positive median", () => {
    expect(coverageSignal(withCoverage(-50, 10)).status).toBe("fail");
  });

  it("is not computable below the floor when there is no peer benchmark, never a pass", () => {
    expect(coverageSignal(withCoverage(20, 10), null).status).toBe(
      "not_computable",
    );
    const noCoverageBenchmark: PeerBenchmarks = {
      ...typicalSector,
      interestCoverage: null,
    };
    expect(
      coverageSignal(withCoverage(20, 10), noCoverageBenchmark).status,
    ).toBe("not_computable");
  });

  it("is not computable below the floor when the peer median is not positive", () => {
    const odd: PeerBenchmarks = {
      ...typicalSector,
      interestCoverage: benchmark("Odd", 0),
    };
    expect(coverageSignal(withCoverage(20, 10), odd).status).toBe(
      "not_computable",
    );
  });

  it("passes when interest expense is reported as zero", () => {
    expect(
      statusByName(makeRecord({ ...healthy, interestExpense: 0 }))
        .interest_coverage,
    ).toBe("pass");
  });

  it("treats null interest expense as not computable, never as zero", () => {
    expect(
      statusByName(makeRecord({ ...healthy, interestExpense: null }))
        .interest_coverage,
    ).toBe("not_computable");
  });
});

describe("current_ratio_vs_peers", () => {
  const withRatio = (currentAssets: number, currentLiabilities: number) =>
    makeRecord({ ...healthy, currentAssets, currentLiabilities });
  const withMedian = (median: number, groupLabel = "Test"): PeerBenchmarks => ({
    ...typicalSector,
    currentRatio: benchmark(groupLabel, median),
  });

  it("fails a company far below its peers and reports the relative value", () => {
    const signal = gates(withRatio(40, 100)).find(
      (candidate) => candidate.name === "current_ratio_vs_peers",
    )!;
    expect(signal.status).toBe("fail");
    expect(signal.value).toBeCloseTo(0.4, 6);
  });

  it("passes a low absolute ratio when the peers are low too (a utility)", () => {
    expect(
      statusByName(withRatio(55, 100), withMedian(0.74, "Utilities"))
        .current_ratio_vs_peers,
    ).toBe("pass");
  });

  it("fails the same low ratio against a high-ratio sector", () => {
    expect(
      statusByName(withRatio(55, 100), withMedian(1.66, "Software"))
        .current_ratio_vs_peers,
    ).toBe("fail");
  });

  it("passes exactly at the limit (half the median)", () => {
    expect(statusByName(withRatio(50, 100)).current_ratio_vs_peers).toBe(
      "pass",
    );
  });

  it("is not computable without a peer benchmark, never a pass", () => {
    expect(statusByName(makeRecord(healthy), null).current_ratio_vs_peers).toBe(
      "not_computable",
    );
    expect(
      evaluateSafetyGates(makeRecord(healthy)).find(
        (signal) => signal.name === "current_ratio_vs_peers",
      )!.status,
    ).toBe("not_computable");
  });

  it("is not computable when the peer median is not positive", () => {
    expect(
      statusByName(makeRecord(healthy), withMedian(0, "Odd"))
        .current_ratio_vs_peers,
    ).toBe("not_computable");
  });

  it("is not computable when current liabilities are zero or missing", () => {
    expect(statusByName(withRatio(300, 0)).current_ratio_vs_peers).toBe(
      "not_computable",
    );
    expect(
      statusByName(makeRecord({ ...healthy, currentAssets: null }))
        .current_ratio_vs_peers,
    ).toBe("not_computable");
  });
});

describe("ratio helpers", () => {
  it("currentRatioOf divides current assets by current liabilities, or returns null", () => {
    expect(
      currentRatioOf(
        makeRecord({ currentAssets: 150, currentLiabilities: 100 }),
      ),
    ).toBe(1.5);
    expect(
      currentRatioOf(makeRecord({ currentAssets: 150, currentLiabilities: 0 })),
    ).toBeNull();
    expect(
      currentRatioOf(
        makeRecord({ currentAssets: null, currentLiabilities: 100 }),
      ),
    ).toBeNull();
  });

  it("interestCoverageOf divides EBIT by interest expense, or returns null", () => {
    expect(
      interestCoverageOf(makeRecord({ ebit: 50, interestExpense: 10 })),
    ).toBe(5);
    expect(
      interestCoverageOf(makeRecord({ ebit: -20, interestExpense: 10 })),
    ).toBe(-2);
    expect(
      interestCoverageOf(makeRecord({ ebit: 50, interestExpense: 0 })),
    ).toBeNull();
    expect(
      interestCoverageOf(makeRecord({ ebit: 50, interestExpense: null })),
    ).toBeNull();
    expect(
      interestCoverageOf(makeRecord({ ebit: null, interestExpense: 10 })),
    ).toBeNull();
  });
});

describe("checkEligibility", () => {
  const usable = makeRecord(healthy);

  it("accepts an industrial company with a usable newest record", () => {
    expect(checkEligibility("industrial", [usable]).eligible).toBe(true);
  });

  it("rejects other routes", () => {
    expect(checkEligibility("financial", [usable])).toMatchObject({
      eligible: false,
      reason: "NOT_INDUSTRIAL",
    });
  });

  it("treats zero records as unscorable", () => {
    expect(checkEligibility("industrial", [])).toMatchObject({
      eligible: false,
      reason: "NO_RECORDS",
    });
  });

  it("rejects an unusable newest record even if older ones are fine", () => {
    const older = makeRecord(healthy, true, "2024-12-31");
    const newest = makeRecord(healthy, false, "2025-12-31");
    expect(checkEligibility("industrial", [older, newest])).toMatchObject({
      eligible: false,
      reason: "NEWEST_RECORD_UNUSABLE",
    });
  });

  it("returns only usable records when eligible", () => {
    const brokenOld = makeRecord(healthy, false, "2023-12-31");
    const goodNew = makeRecord(healthy, true, "2025-12-31");
    const result = checkEligibility("industrial", [brokenOld, goodNew]);
    expect(result.eligible && result.usableRecords).toHaveLength(1);
  });

  it("rejects a usable newest record that carries STALE_SERIES", () => {
    const stale = makeRecord(healthy);
    stale.issues.push({
      level: "warn",
      code: "STALE_SERIES",
      message:
        "Newest annual record ended 2025-12-31; a more recent 10-K may be missing.",
    });
    const result = checkEligibility("industrial", [stale]);
    expect(result).toMatchObject({ eligible: false, reason: "STALE_DATA" });
    expect(!result.eligible && result.message).toContain("Stale data");
  });
});
