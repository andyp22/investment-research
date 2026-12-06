import { describe, expect, it } from "vitest";
import type { AnnualRecord, NumericField } from "../sec/types";
import {
  DEFAULT_TREND_WINDOW_YEARS,
  evaluateImprovement,
} from "./improvement";
import { makeRecord } from "./test-records";

type Fields = Partial<Record<NumericField, number | null>>;

const OLDEST_END = "2023-12-31";
const NEWEST_END = "2025-12-31";

const baseline: Fields = {
  revenue: 1000,
  ebit: 100,
  netIncome: 80,
  totalAssets: 1000,
  totalDebt: 300,
};

const record = (overrides: Fields, periodEnd: string): AnnualRecord =>
  makeRecord({ ...baseline, ...overrides }, true, periodEnd);

/** Three consecutive years. `oldest` and `newest` override the ends of the window. */
const threeYears = (oldest: Fields = {}, newest: Fields = {}): AnnualRecord[] => [
  record(oldest, OLDEST_END),
  record({}, "2024-12-31"),
  record(newest, NEWEST_END),
];

const signalNamed = (signals: ReturnType<typeof evaluateImprovement>, name: string) =>
  signals.find((signal) => signal.name === name)!;

describe("evaluateImprovement: shape", () => {
  it("returns the four signals in a fixed order, each with the fields it uses", () => {
    const signals = evaluateImprovement(threeYears());
    expect(signals.map((signal) => signal.name)).toEqual([
      "revenue_growth",
      "operating_margin_trend",
      "roa_trend",
      "leverage_trend",
    ]);
    expect(signals.map((signal) => signal.fieldsUsed)).toEqual([
      ["revenue"],
      ["ebit", "revenue"],
      ["netIncome", "totalAssets"],
      ["totalDebt", "totalAssets"],
    ]);
  });

  it("defaults to a three-year window", () => {
    expect(DEFAULT_TREND_WINDOW_YEARS).toBe(3);
    const signals = evaluateImprovement(threeYears());
    expect(signals[0]!.rule).toContain("2 year(s) earlier");
  });

  it("states the window in each rule", () => {
    const signals = evaluateImprovement(
      [
        record({}, "2022-12-31"),
        record({}, OLDEST_END),
        record({}, "2024-12-31"),
        record({}, NEWEST_END),
      ],
      4,
    );
    for (const signal of signals) expect(signal.rule).toContain("3 year(s) earlier");
  });

  it("does not change its input", () => {
    const series = threeYears();
    const before = JSON.stringify(series);
    evaluateImprovement(series);
    expect(JSON.stringify(series)).toBe(before);
  });
});

describe("evaluateImprovement: strict comparison at the ends of the window", () => {
  // [signal, field overrides that make newest slightly better, equal, slightly worse]
  const cases: Array<[string, Fields, Fields]> = [
    ["revenue_growth", { revenue: 1001 }, { revenue: 999 }],
    ["operating_margin_trend", { ebit: 101 }, { ebit: 99 }],
    ["roa_trend", { netIncome: 81 }, { netIncome: 79 }],
    ["leverage_trend", { totalDebt: 299 }, { totalDebt: 301 }],
  ];

  it.each(cases)("%s: better passes", (name, better) => {
    expect(signalNamed(evaluateImprovement(threeYears({}, better)), name).status).toBe("pass");
  });

  it.each(cases)("%s: unchanged fails, because only a strict improvement counts", (name) => {
    expect(signalNamed(evaluateImprovement(threeYears()), name).status).toBe("fail");
  });

  it.each(cases)("%s: worse fails", (name, _better, worse) => {
    expect(signalNamed(evaluateImprovement(threeYears({}, worse)), name).status).toBe("fail");
  });

  it("only the middle year is ignored: it can be anything", () => {
    const series = threeYears({}, { revenue: 1100 });
    series[1] = record({ revenue: 1, ebit: -999, totalDebt: 999999 }, "2024-12-31");
    expect(signalNamed(evaluateImprovement(series), "revenue_growth").status).toBe("pass");
  });
});

describe("evaluateImprovement: reported values", () => {
  it("revenue growth is relative: newest / oldest - 1", () => {
    const signals = evaluateImprovement(threeYears({ revenue: 800 }, { revenue: 1000 }));
    expect(signalNamed(signals, "revenue_growth").value).toBeCloseTo(0.25, 10);
  });

  it("the other trends are absolute differences in their ratio", () => {
    const signals = evaluateImprovement(
      threeYears(
        { ebit: 100, netIncome: 50, totalDebt: 400 },
        { ebit: 200, netIncome: 90, totalDebt: 250 },
      ),
    );
    expect(signalNamed(signals, "operating_margin_trend").value).toBeCloseTo(0.1, 10);
    expect(signalNamed(signals, "roa_trend").value).toBeCloseTo(0.04, 10);
    expect(signalNamed(signals, "leverage_trend").value).toBeCloseTo(-0.15, 10);
  });

  it("a margin that rises from a loss toward break-even is an improvement", () => {
    const signals = evaluateImprovement(threeYears({ ebit: -200 }, { ebit: -100 }));
    expect(signalNamed(signals, "operating_margin_trend").status).toBe("pass");
  });
});

describe("evaluateImprovement: the window", () => {
  it("uses only the newest records when there are more than the window", () => {
    const series = [
      record({ revenue: 1 }, "2021-12-31"),
      record({ revenue: 1 }, "2022-12-31"),
      ...threeYears({ revenue: 900 }, { revenue: 1000 }),
    ];
    const growth = signalNamed(evaluateImprovement(series), "revenue_growth");
    expect(growth.value).toBeCloseTo(1000 / 900 - 1, 10);
  });

  it("ignores a fiscal-year gap that lies before the window", () => {
    const series = [record({}, "2019-12-31"), ...threeYears()];
    const statuses = evaluateImprovement(series).map((signal) => signal.status);
    expect(statuses).not.toContain("not_computable");
  });

  it("is not computable when the gap is between the middle and newest years", () => {
    const series = threeYears();
    series[2] = record({}, "2026-06-30");
    for (const signal of evaluateImprovement(series)) {
      expect(signal.status).toBe("not_computable");
    }
  });

  it("is not computable when the gap is between the oldest and middle years", () => {
    const series = threeYears();
    series[0] = record({}, "2023-03-31");
    for (const signal of evaluateImprovement(series)) {
      expect(signal.status).toBe("not_computable");
    }
  });

  it("with a two-year window, a gap between the two years makes every signal not computable", () => {
    const gapped = [record({}, "2023-12-31"), record({}, "2025-12-31")];
    for (const signal of evaluateImprovement(gapped, 2)) {
      expect(signal.status).toBe("not_computable");
    }
    const consecutive = [record({}, "2024-12-31"), record({}, "2025-12-31")];
    for (const signal of evaluateImprovement(consecutive, 2)) {
      expect(signal.status).not.toBe("not_computable");
    }
  });

  it("has exactly enough records at the window size, and not enough one record short", () => {
    const enough = evaluateImprovement(threeYears({}, { revenue: 1100 }));
    expect(signalNamed(enough, "revenue_growth").status).toBe("pass");
    const tooFew = evaluateImprovement(threeYears().slice(1));
    expect(tooFew.every((signal) => signal.status === "not_computable")).toBe(true);
  });

  it("is not computable for an empty series, and says why", () => {
    const signals = evaluateImprovement([]);
    expect(signals).toHaveLength(4);
    for (const signal of signals) {
      expect(signal.status).toBe("not_computable");
      expect(signal.value).toBeNull();
      expect(signal.reason).toContain("3 usable records");
    }
  });

  it.each([0, 1, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects a window of %s",
    (windowYears) => {
      expect(() => evaluateImprovement(threeYears(), windowYears)).toThrow(RangeError);
    },
  );

  it("accepts a longer window when the records exist", () => {
    const series = [record({ revenue: 500 }, "2022-12-31"), ...threeYears({}, { revenue: 1000 })];
    const growth = signalNamed(evaluateImprovement(series, 4), "revenue_growth");
    expect(growth.status).toBe("pass");
    expect(growth.value).toBeCloseTo(1, 10);
  });
});

describe("evaluateImprovement: unknown is never a pass, a fail or zero", () => {
  it("revenue growth needs positive revenue at both ends", () => {
    for (const bad of [null, 0, -100]) {
      expect(
        signalNamed(evaluateImprovement(threeYears({ revenue: bad })), "revenue_growth").status,
      ).toBe("not_computable");
      expect(
        signalNamed(evaluateImprovement(threeYears({}, { revenue: bad })), "revenue_growth")
          .status,
      ).toBe("not_computable");
    }
  });

  it("a margin needs EBIT and positive revenue", () => {
    const status = (oldest: Fields, newest: Fields = {}) =>
      signalNamed(evaluateImprovement(threeYears(oldest, newest)), "operating_margin_trend").status;
    expect(status({ ebit: null })).toBe("not_computable");
    expect(status({}, { ebit: null })).toBe("not_computable");
    expect(status({ revenue: 0 })).toBe("not_computable");
    expect(status({}, { revenue: -5 })).toBe("not_computable");
  });

  it("ROA needs net income and positive total assets", () => {
    const status = (oldest: Fields, newest: Fields = {}) =>
      signalNamed(evaluateImprovement(threeYears(oldest, newest)), "roa_trend").status;
    expect(status({ netIncome: null })).toBe("not_computable");
    expect(status({}, { totalAssets: 0 })).toBe("not_computable");
    expect(status({}, { totalAssets: null })).toBe("not_computable");
  });

  it("leverage needs total debt and positive total assets; zero debt is a real zero", () => {
    const status = (oldest: Fields, newest: Fields = {}) =>
      signalNamed(evaluateImprovement(threeYears(oldest, newest)), "leverage_trend").status;
    expect(status({ totalDebt: null })).toBe("not_computable");
    expect(status({}, { totalAssets: -1 })).toBe("not_computable");
    expect(status({}, { totalDebt: 0 })).toBe("pass");
  });

  it("a missing input in one signal leaves the others alone", () => {
    const signals = evaluateImprovement(threeYears({ totalDebt: null }));
    expect(signalNamed(signals, "leverage_trend").status).toBe("not_computable");
    expect(signalNamed(signals, "roa_trend").status).not.toBe("not_computable");
    expect(signalNamed(signals, "revenue_growth").status).not.toBe("not_computable");
  });

  it("a not-computable signal carries no value", () => {
    const signals = evaluateImprovement(threeYears({ ebit: null }));
    expect(signalNamed(signals, "operating_margin_trend").value).toBeNull();
  });
});
