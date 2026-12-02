import { describe, expect, it } from "vitest";
import {
  areConsecutiveYears,
  evaluatePiotroski,
  scorePiotroski,
} from "./piotroski";
import { makeRecord } from "./test-records";

const priorYear = () =>
  makeRecord(
    {
      netIncome: 50,
      totalAssets: 1000,
      totalDebt: 300,
      currentAssets: 300,
      currentLiabilities: 200,
      grossProfit: 300,
      revenue: 1000,
    },
    true,
    "2024-12-31",
  );

/** Better than the prior year on every test except the share count, which is always skipped. */
const improvingYear = () =>
  makeRecord(
    {
      netIncome: 80,
      totalAssets: 1000,
      operatingCashFlow: 120,
      totalDebt: 250,
      currentAssets: 350,
      currentLiabilities: 200,
      grossProfit: 360,
      revenue: 1100,
    },
    true,
    "2025-12-31",
  );

const statusByName = (signals: ReturnType<typeof evaluatePiotroski>) =>
  Object.fromEntries(signals.map((signal) => [signal.name, signal.status]));

describe("evaluatePiotroski", () => {
  it("passes all eight computable tests for an improving company", () => {
    const signals = evaluatePiotroski(improvingYear(), priorYear());
    expect(scorePiotroski(signals)).toEqual({
      passedCount: 8,
      computableCount: 8,
    });
    expect(statusByName(signals).no_dilution).toBe("not_computable");
  });

  it("never computes the share test, even when share counts are present", () => {
    const current = { ...improvingYear(), sharesOutstanding: 100 };
    const prior = { ...priorYear(), sharesOutstanding: 100 };
    expect(statusByName(evaluatePiotroski(current, prior)).no_dilution).toBe(
      "not_computable",
    );
  });

  it("computes only the level tests when there is no prior record", () => {
    const statuses = statusByName(evaluatePiotroski(improvingYear(), null));
    expect(statuses.roa_positive).toBe("pass");
    expect(statuses.ocf_positive).toBe("pass");
    expect(statuses.quality_earnings).toBe("pass");
    expect(statuses.roa_improving).toBe("not_computable");
    expect(statuses.higher_gross_margin).toBe("not_computable");
  });

  it("does not compare against a prior record that is not the previous fiscal year", () => {
    const olderPrior = { ...priorYear(), periodEnd: "2023-12-31" };
    const statuses = statusByName(
      evaluatePiotroski(improvingYear(), olderPrior),
    );
    expect(statuses.roa_improving).toBe("not_computable");
    expect(statuses.lower_leverage).toBe("not_computable");
  });

  it("treats untagged debt as unknown, not as a fail", () => {
    const current = { ...improvingYear(), totalDebt: null };
    expect(
      statusByName(evaluatePiotroski(current, priorYear())).lower_leverage,
    ).toBe("not_computable");
  });

  it("fails an unchanged gross margin (strictly higher is required)", () => {
    const current = { ...improvingYear(), grossProfit: 330, revenue: 1100 };
    expect(
      statusByName(evaluatePiotroski(current, priorYear())).higher_gross_margin,
    ).toBe("fail");
  });

  it("fails quality_earnings when net income exceeds operating cash flow", () => {
    const current = { ...improvingYear(), operatingCashFlow: 60 };
    expect(
      statusByName(evaluatePiotroski(current, priorYear())).quality_earnings,
    ).toBe("fail");
  });

  it("fails roa_positive and ocf_positive for a loss-making company", () => {
    const current = {
      ...improvingYear(),
      netIncome: -10,
      operatingCashFlow: -5,
    };
    const statuses = statusByName(evaluatePiotroski(current, priorYear()));
    expect(statuses.roa_positive).toBe("fail");
    expect(statuses.ocf_positive).toBe("fail");
  });
});

describe("areConsecutiveYears", () => {
  it("accepts 52 and 53 week years and rejects gaps and short intervals", () => {
    const current = makeRecord({}, true, "2025-12-31");
    expect(
      areConsecutiveYears(makeRecord({}, true, "2024-12-31"), current),
    ).toBe(true);
    expect(
      areConsecutiveYears(makeRecord({}, true, "2025-01-04"), current),
    ).toBe(true);
    expect(
      areConsecutiveYears(makeRecord({}, true, "2023-12-31"), current),
    ).toBe(false);
    expect(
      areConsecutiveYears(makeRecord({}, true, "2025-06-30"), current),
    ).toBe(false);
  });
});
