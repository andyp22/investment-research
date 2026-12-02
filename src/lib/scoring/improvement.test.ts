import { describe, expect, it } from "vitest";
import { evaluateImprovement } from "./improvement";
import { makeRecord } from "./test-records";

const oldestYear = () =>
  makeRecord(
    {
      revenue: 900,
      ebit: 90,
      netIncome: 60,
      totalAssets: 1000,
      totalDebt: 320,
    },
    true,
    "2023-12-31",
  );
const middleYear = () =>
  makeRecord(
    {
      revenue: 1000,
      ebit: 110,
      netIncome: 75,
      totalAssets: 1000,
      totalDebt: 300,
    },
    true,
    "2024-12-31",
  );
const newestYear = () =>
  makeRecord(
    {
      revenue: 1100,
      ebit: 140,
      netIncome: 100,
      totalAssets: 1000,
      totalDebt: 250,
    },
    true,
    "2025-12-31",
  );

const statusByName = (signals: ReturnType<typeof evaluateImprovement>) =>
  Object.fromEntries(signals.map((signal) => [signal.name, signal.status]));

describe("evaluateImprovement", () => {
  it("passes every trend for a company improving over three years", () => {
    const signals = evaluateImprovement([
      oldestYear(),
      middleYear(),
      newestYear(),
    ]);
    expect(signals).toHaveLength(4);
    expect(signals.every((signal) => signal.status === "pass")).toBe(true);
    const growth = signals.find((signal) => signal.name === "revenue_growth")!;
    expect(growth.value).toBeCloseTo(1100 / 900 - 1, 6);
  });

  it("fails trends that worsened, comparing only the two ends of the window", () => {
    // A dip in the middle year does not matter: newest is compared with oldest.
    const dippedMiddle = { ...middleYear(), revenue: 500, ebit: 10 };
    const worseNewest = { ...newestYear(), revenue: 800, totalDebt: 400 };
    const statuses = statusByName(
      evaluateImprovement([oldestYear(), dippedMiddle, worseNewest]),
    );
    expect(statuses.revenue_growth).toBe("fail");
    expect(statuses.leverage_trend).toBe("fail");
  });

  it("is not computable with fewer records than the window", () => {
    const signals = evaluateImprovement([middleYear(), newestYear()]);
    expect(signals.every((signal) => signal.status === "not_computable")).toBe(
      true,
    );
  });

  it("is not computable when a fiscal year is missing inside the window", () => {
    const gapYear = { ...middleYear(), periodEnd: "2024-03-31" };
    const signals = evaluateImprovement([oldestYear(), gapYear, newestYear()]);
    expect(signals.every((signal) => signal.status === "not_computable")).toBe(
      true,
    );
  });

  it("leaves only the affected signals not computable when revenue is missing", () => {
    const noRevenue = { ...oldestYear(), revenue: null };
    const statuses = statusByName(
      evaluateImprovement([noRevenue, middleYear(), newestYear()]),
    );
    expect(statuses.revenue_growth).toBe("not_computable");
    expect(statuses.operating_margin_trend).toBe("not_computable");
    expect(statuses.roa_trend).toBe("pass");
    expect(statuses.leverage_trend).toBe("pass");
  });

  it("treats untagged debt as unknown, not as zero debt", () => {
    const noDebt = { ...newestYear(), totalDebt: null };
    const statuses = statusByName(
      evaluateImprovement([oldestYear(), middleYear(), noDebt]),
    );
    expect(statuses.leverage_trend).toBe("not_computable");
  });

  it("supports a two-year window and rejects a window below two", () => {
    const signals = evaluateImprovement([middleYear(), newestYear()], 2);
    expect(signals.every((signal) => signal.status === "pass")).toBe(true);
    expect(() => evaluateImprovement([newestYear()], 1)).toThrow(RangeError);
  });
});
