import { describe, expect, it } from "vitest";
import type { AnnualRecord, NumericField } from "../sec/types";
import {
  areConsecutiveYears,
  evaluatePiotroski,
  scorePiotroski,
} from "./piotroski";
import { makeRecord } from "./test-records";
import type { ScoreSignal } from "./types";

type Fields = Partial<Record<NumericField, number | null>>;

const PRIOR_END = "2024-12-31";
const CURRENT_END = "2025-12-31";

/** Prior year. Ratios: ROA 0.05, debt 0.30, current ratio 1.5, gross margin 0.30, turnover 1.0. */
const priorFields: Fields = {
  netIncome: 50,
  totalAssets: 1000,
  totalDebt: 300,
  currentAssets: 300,
  currentLiabilities: 200,
  grossProfit: 300,
  revenue: 1000,
};

/** Current year, equal to the prior year on every year-over-year ratio. */
const equalFields: Fields = { ...priorFields, operatingCashFlow: 120 };

const prior = (overrides: Fields = {}): AnnualRecord =>
  makeRecord({ ...priorFields, ...overrides }, true, PRIOR_END);
const current = (overrides: Fields = {}): AnnualRecord =>
  makeRecord({ ...equalFields, ...overrides }, true, CURRENT_END);

const signalNamed = (signals: ScoreSignal[], name: string) =>
  signals.find((signal) => signal.name === name)!;
const statusOf = (name: string, now: AnnualRecord, before: AnnualRecord | null) =>
  signalNamed(evaluatePiotroski(now, before), name).status;

describe("evaluatePiotroski: shape", () => {
  it("returns nine signals in a fixed order", () => {
    expect(evaluatePiotroski(current(), prior()).map((signal) => signal.name)).toEqual([
      "roa_positive",
      "ocf_positive",
      "roa_improving",
      "quality_earnings",
      "lower_leverage",
      "higher_liquidity",
      "no_dilution",
      "higher_gross_margin",
      "higher_asset_turnover",
    ]);
  });

  it("does not change its inputs", () => {
    const now = current();
    const before = prior();
    const snapshot = JSON.stringify([now, before]);
    evaluatePiotroski(now, before);
    expect(JSON.stringify([now, before])).toBe(snapshot);
  });

  it("a not-computable signal carries no value", () => {
    const signal = signalNamed(evaluatePiotroski(current(), null), "roa_improving");
    expect(signal.status).toBe("not_computable");
    expect(signal.value).toBeNull();
  });
});

describe("level tests: strictly above zero", () => {
  it("roa_positive: positive passes, zero fails, negative fails", () => {
    expect(statusOf("roa_positive", current({ netIncome: 1 }), null)).toBe("pass");
    expect(statusOf("roa_positive", current({ netIncome: 0 }), null)).toBe("fail");
    expect(statusOf("roa_positive", current({ netIncome: -1 }), null)).toBe("fail");
  });

  it("roa_positive: unknown when net income or a positive total assets is missing", () => {
    expect(statusOf("roa_positive", current({ netIncome: null }), null)).toBe("not_computable");
    expect(statusOf("roa_positive", current({ totalAssets: null }), null)).toBe("not_computable");
    expect(statusOf("roa_positive", current({ totalAssets: 0 }), null)).toBe("not_computable");
    expect(statusOf("roa_positive", current({ totalAssets: -10 }), null)).toBe("not_computable");
  });

  it("ocf_positive: positive passes, zero fails, negative fails, null is unknown", () => {
    expect(statusOf("ocf_positive", current({ operatingCashFlow: 1 }), null)).toBe("pass");
    expect(statusOf("ocf_positive", current({ operatingCashFlow: 0 }), null)).toBe("fail");
    expect(statusOf("ocf_positive", current({ operatingCashFlow: -1 }), null)).toBe("fail");
    expect(statusOf("ocf_positive", current({ operatingCashFlow: null }), null)).toBe(
      "not_computable",
    );
  });

  it("quality_earnings: cash flow must be strictly above net income, both over assets", () => {
    // net income 50 over assets 1000
    expect(statusOf("quality_earnings", current({ netIncome: 50, operatingCashFlow: 51 }), null)).toBe("pass");
    expect(statusOf("quality_earnings", current({ netIncome: 50, operatingCashFlow: 50 }), null)).toBe("fail");
    expect(statusOf("quality_earnings", current({ netIncome: 50, operatingCashFlow: 49 }), null)).toBe("fail");
  });

  it("quality_earnings: unknown when any input is missing or assets are not positive", () => {
    for (const missing of [
      { operatingCashFlow: null },
      { netIncome: null },
      { totalAssets: null },
      { totalAssets: 0 },
    ]) {
      expect(statusOf("quality_earnings", current(missing), null)).toBe("not_computable");
    }
  });
});

describe("year-over-year tests: strictly better than the previous year, unknown when an input is missing", () => {
  // [signal, current overrides that are better, worse, a field to null, prior overrides that make the prior ratio unknown]
  const cases: Array<[string, Fields, Fields, NumericField, Fields]> = [
    ["roa_improving", { netIncome: 51 }, { netIncome: 49 }, "netIncome", { totalAssets: 0 }],
    ["lower_leverage", { totalDebt: 299 }, { totalDebt: 301 }, "totalDebt", { totalAssets: 0 }],
    ["higher_liquidity", { currentAssets: 301 }, { currentAssets: 299 }, "currentAssets", { currentLiabilities: 0 }],
    ["higher_gross_margin", { grossProfit: 301 }, { grossProfit: 299 }, "grossProfit", { revenue: 0 }],
    ["higher_asset_turnover", { revenue: 1001, grossProfit: 300 }, { revenue: 999, grossProfit: 300 }, "revenue", { totalAssets: 0 }],
  ];

  it.each(cases)("%s: better passes", (name, better) => {
    expect(statusOf(name, current(better), prior())).toBe("pass");
  });

  it.each(cases)("%s: equal fails, because strictly better is required", (name) => {
    expect(statusOf(name, current(), prior())).toBe("fail");
  });

  it.each(cases)("%s: worse fails", (name, _better, worse) => {
    expect(statusOf(name, current(worse), prior())).toBe("fail");
  });

  it.each(cases)("%s: unknown when the current year's input is null", (name, _better, _worse, field) => {
    expect(statusOf(name, current({ [field]: null }), prior())).toBe("not_computable");
  });

  it.each(cases)("%s: unknown when the prior year's input is null", (name, _better, _worse, field) => {
    expect(statusOf(name, current(), prior({ [field]: null }))).toBe("not_computable");
  });

  it.each(cases)("%s: unknown when the prior ratio has a non-positive denominator", (name, _better, _worse, _field, brokenPrior) => {
    expect(statusOf(name, current(), prior(brokenPrior))).toBe("not_computable");
  });

  it.each(cases)("%s: unknown with no prior record", (name) => {
    expect(statusOf(name, current(), null)).toBe("not_computable");
  });

  it("reports the change as current minus prior", () => {
    const signal = signalNamed(
      evaluatePiotroski(current({ netIncome: 80 }), prior()),
      "roa_improving",
    );
    expect(signal.value).toBeCloseTo(0.08 - 0.05, 10);
  });

  it("a loss that shrinks is an improvement in ROA", () => {
    expect(
      statusOf("roa_improving", current({ netIncome: -20 }), prior({ netIncome: -50 })),
    ).toBe("pass");
  });

  it("lower leverage: zero debt this year, some debt last year, passes", () => {
    expect(statusOf("lower_leverage", current({ totalDebt: 0 }), prior())).toBe("pass");
  });
});

describe("the prior record must be the previous fiscal year", () => {
  it("every year-over-year test is unknown for a prior from two years ago, but level tests still run", () => {
    const stale = makeRecord(priorFields, true, "2023-12-31");
    const signals = evaluatePiotroski(current(), stale);
    for (const name of [
      "roa_improving",
      "lower_leverage",
      "higher_liquidity",
      "higher_gross_margin",
      "higher_asset_turnover",
    ]) {
      expect(signalNamed(signals, name).status).toBe("not_computable");
    }
    expect(signalNamed(signals, "roa_positive").status).toBe("pass");
    expect(signalNamed(signals, "ocf_positive").status).toBe("pass");
  });

  it("a prior dated after the current record is not consecutive either", () => {
    const later = makeRecord(priorFields, true, "2026-12-31");
    expect(statusOf("roa_improving", current(), later)).toBe("not_computable");
  });
});

describe("areConsecutiveYears: day boundaries", () => {
  const at = (priorEnd: string, currentEnd = CURRENT_END) =>
    areConsecutiveYears(
      makeRecord({}, true, priorEnd),
      makeRecord({}, true, currentEnd),
    );

  it("accepts 330 to 400 days and nothing outside", () => {
    const edge = (days: number) => {
      const end = new Date(Date.parse(`${CURRENT_END}T00:00:00Z`) - days * 86_400_000)
        .toISOString()
        .slice(0, 10);
      return at(end);
    };
    expect(edge(329)).toBe(false);
    expect(edge(330)).toBe(true);
    expect(edge(400)).toBe(true);
    expect(edge(401)).toBe(false);
  });

  it("rejects the same date and a reversed order", () => {
    expect(at(CURRENT_END)).toBe(false);
    expect(at("2026-12-31", CURRENT_END)).toBe(false);
  });
});

describe("scorePiotroski", () => {
  const signal = (status: ScoreSignal["status"]): ScoreSignal => ({
    name: "x",
    status,
    value: null,
    rule: "",
    reason: "",
    fieldsUsed: [],
  });

  it("counts passes among the computable tests only", () => {
    expect(
      scorePiotroski([signal("pass"), signal("fail"), signal("not_computable"), signal("pass")]),
    ).toEqual({ passedCount: 2, computableCount: 3 });
  });

  it("an empty list scores nothing out of nothing", () => {
    expect(scorePiotroski([])).toEqual({ passedCount: 0, computableCount: 0 });
  });

  it("all unknown scores zero computable, not zero passes out of nine", () => {
    expect(
      scorePiotroski(Array.from({ length: 9 }, () => signal("not_computable"))),
    ).toEqual({ passedCount: 0, computableCount: 0 });
  });

  it("never reports more passes than computable tests", () => {
    const score = scorePiotroski(evaluatePiotroski(current({ operatingCashFlow: 200 }), prior()));
    expect(score.passedCount).toBeLessThanOrEqual(score.computableCount);
  });

  it("the share test never counts: at most eight tests are computable", () => {
    const score = scorePiotroski(
      evaluatePiotroski(
        { ...current(), sharesOutstanding: 100 },
        { ...prior(), sharesOutstanding: 200 },
      ),
    );
    expect(score.computableCount).toBeLessThanOrEqual(8);
  });

  it("a record missing most fields has few computable tests, and the count says so", () => {
    const sparse = makeRecord({ netIncome: 10, totalAssets: 100 }, true, CURRENT_END);
    const score = scorePiotroski(evaluatePiotroski(sparse, null));
    expect(score).toEqual({ passedCount: 1, computableCount: 1 });
  });
});
