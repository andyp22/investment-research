import { describe, expect, it } from "vitest";
import { buildRecords } from "./asof";
import { dur, inst, makeFacts, usd } from "./fixtures";
import { factsToRows } from "./rows";
import { NUMERIC_FIELDS, type AnnualRecord, type NumericField } from "./types";
import { validateRecord, validateSeries } from "./validate";

function recordWith(
  overrides: Partial<Record<NumericField, number | null>> = {},
  periodEnd = "2020-12-31",
): AnnualRecord {
  const values = {} as Record<NumericField, number | null>;
  for (const field of NUMERIC_FIELDS) values[field] = null;
  return {
    ...values,
    totalAssets: 1000,
    netIncome: 10,
    revenue: 100,
    ...overrides,
    periodEnd,
    year: Number(periodEnd.slice(0, 4)),
    provenance: {},
    issues: [],
    usable: true,
  };
}

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

const issueMap = (record: AnnualRecord) =>
  new Map(
    validateRecord(record).map((found) => [found.code, found.level] as const),
  );

describe("validateRecord: baseline", () => {
  it("reports nothing for a consistent record", () => {
    expect(validateRecord(recordWith())).toEqual([]);
  });
});

describe("validateRecord: missing and non-positive values", () => {
  it("total assets missing is an error, and is not also reported as non-positive", () => {
    const found = issueMap(recordWith({ totalAssets: null }));
    expect(found.get("MISSING_TOTAL_ASSETS")).toBe("error");
    expect(found.has("NONPOSITIVE_ASSETS")).toBe(false);
  });

  it.each([0, -5])("total assets of %i is an error", (totalAssets) => {
    const found = issueMap(recordWith({ totalAssets }));
    expect(found.get("NONPOSITIVE_ASSETS")).toBe("error");
    expect(found.has("MISSING_TOTAL_ASSETS")).toBe(false);
  });

  it("net income missing is an error", () => {
    expect(issueMap(recordWith({ netIncome: null })).get("MISSING_NET_INCOME")).toBe(
      "error",
    );
  });

  it("net income of zero or below is fine", () => {
    expect(validateRecord(recordWith({ netIncome: -50 }))).toEqual([]);
    expect(validateRecord(recordWith({ netIncome: 0 }))).toEqual([]);
  });

  it("revenue missing is only a warning", () => {
    const found = issueMap(recordWith({ revenue: null }));
    expect(found.get("MISSING_REVENUE")).toBe("warn");
    expect([...found.values()]).not.toContain("error");
  });

  it.each([0, -1])("revenue of %i is only a warning", (revenue) => {
    const found = issueMap(recordWith({ revenue }));
    expect(found.get("NONPOSITIVE_REVENUE")).toBe("warn");
    expect(found.has("MISSING_REVENUE")).toBe(false);
  });
});

describe("validateRecord: one value above its ceiling", () => {
  // [issue code, level, field, ceiling field, value at the ceiling, value just above]
  const cases: Array<
    [string, "error" | "warn", NumericField, number, number]
  > = [
    ["GROSS_PROFIT_EXCEEDS_REVENUE", "error", "grossProfit", 100, 100.01],
    ["EBIT_EXCEEDS_REVENUE", "error", "ebit", 100, 100.01],
    ["NET_INCOME_EXCEEDS_REVENUE", "warn", "netIncome", 100, 100.01],
    ["CURRENT_ASSETS_EXCEED_TOTAL", "error", "currentAssets", 1000, 1000.01],
    ["CASH_EXCEEDS_ASSETS", "error", "cash", 1000, 1000.01],
    ["EQUITY_EXCEEDS_ASSETS", "error", "totalEquity", 1000, 1000.01],
  ];

  it.each(cases)(
    "%s (%s): silent at the ceiling, raised just above",
    (code, level, field, atCeiling, justAbove) => {
      expect(issueMap(recordWith({ [field]: atCeiling })).has(code)).toBe(false);
      expect(issueMap(recordWith({ [field]: justAbove })).get(code)).toBe(level);
    },
  );

  it.each(cases)(
    "%s: silent when the value is missing",
    (code, _level, field) => {
      expect(issueMap(recordWith({ [field]: null })).has(code)).toBe(false);
    },
  );

  it("does not compare to revenue when revenue is missing", () => {
    const found = issueMap(
      recordWith({ revenue: null, grossProfit: 5000, ebit: 5000 }),
    );
    expect(found.has("GROSS_PROFIT_EXCEEDS_REVENUE")).toBe(false);
    expect(found.has("EBIT_EXCEEDS_REVENUE")).toBe(false);
  });

  it("does not flag net income above a non-positive revenue as NET_INCOME_EXCEEDS_REVENUE", () => {
    const found = issueMap(recordWith({ revenue: 0, netIncome: 10 }));
    expect(found.has("NET_INCOME_EXCEEDS_REVENUE")).toBe(false);
    expect(found.get("NONPOSITIVE_REVENUE")).toBe("warn");
  });

  it("does not compare to total assets when total assets is missing", () => {
    const found = issueMap(
      recordWith({
        totalAssets: null,
        currentAssets: 9999,
        cash: 9999,
        totalEquity: 9999,
      }),
    );
    expect([...found.keys()]).toEqual(["MISSING_TOTAL_ASSETS"]);
  });
});

describe("usable flag: error blocks, warning does not", () => {
  const build = (usGaap: Parameters<typeof makeFacts>[0]) =>
    buildRecords(factsToRows(makeFacts(usGaap)), { asOf: "2021-03-01" });

  it("a record with only a warning stays usable", () => {
    const [record] = build({
      NetIncomeLoss: usd(dur("2020-12-31", 10, "2021-02-01")),
      Assets: usd(inst("2020-12-31", 500, "2021-02-01")),
    });
    expect(record!.issues.map((found) => found.code)).toContain("MISSING_REVENUE");
    expect(record!.usable).toBe(true);
  });

  it("a record with an error is unusable", () => {
    const [record] = build({
      Revenues: usd(dur("2020-12-31", 100, "2021-02-01")),
      NetIncomeLoss: usd(dur("2020-12-31", 10, "2021-02-01")),
    });
    expect(record!.issues.some((found) => found.level === "error")).toBe(true);
    expect(record!.usable).toBe(false);
  });
});

describe("validateSeries: gaps between years", () => {
  const issuesOfSecond = (gapDays: number) => {
    const first = recordWith({}, "2019-12-31");
    const second = recordWith({}, addDays("2019-12-31", gapDays));
    validateSeries([first, second], new Date(second.periodEnd));
    return { first, second };
  };

  it("400 days is normal, 401 is a YEAR_GAP warning on the later record", () => {
    expect(issuesOfSecond(400).second.issues).toEqual([]);
    const { first, second } = issuesOfSecond(401);
    expect(second.issues).toEqual([
      expect.objectContaining({ code: "YEAR_GAP", level: "warn" }),
    ]);
    expect(first.issues).toEqual([]);
  });

  it("330 days is normal, 329 is a SHORT_INTERVAL warning", () => {
    expect(issuesOfSecond(330).second.issues).toEqual([]);
    expect(issuesOfSecond(329).second.issues).toEqual([
      expect.objectContaining({ code: "SHORT_INTERVAL", level: "warn" }),
    ]);
  });
});

describe("validateSeries: revenue jumps", () => {
  const jump = (previousRevenue: number | null, currentRevenue: number | null) => {
    const first = recordWith({ revenue: previousRevenue }, "2019-12-31");
    const second = recordWith({ revenue: currentRevenue }, "2020-12-31");
    validateSeries([first, second], new Date("2020-12-31"));
    return second.issues.map((found) => found.code);
  };

  it("3x is allowed, above 3x is flagged", () => {
    expect(jump(100, 300)).toEqual([]);
    expect(jump(100, 301)).toEqual(["REVENUE_JUMP"]);
  });

  it("a drop to a third is allowed, below a third is flagged", () => {
    expect(jump(300, 100)).toEqual([]);
    expect(jump(301, 100)).toEqual(["REVENUE_JUMP"]);
  });

  it.each([
    [null, 100],
    [100, null],
    [0, 100],
    [-100, 5000],
    [100, -5000],
  ])("is not judged when revenue is %s then %s", (previous, current) => {
    expect(jump(previous, current)).toEqual([]);
  });
});

describe("validateSeries: stale newest record", () => {
  const staleFlags = (ageDays: number) => {
    const older = recordWith({}, "2018-12-31");
    const newest = recordWith({}, "2019-12-31");
    validateSeries([older, newest], new Date(addDays("2019-12-31", ageDays)));
    return { older, newest };
  };

  it("455 days old is fine, 456 is STALE_SERIES on the newest record only", () => {
    expect(staleFlags(455).newest.issues).toEqual([]);
    const { older, newest } = staleFlags(456);
    expect(newest.issues).toEqual([
      expect.objectContaining({ code: "STALE_SERIES", level: "warn" }),
    ]);
    expect(older.issues).toEqual([]);
  });

  it("an empty series is accepted", () => {
    expect(() => validateSeries([], new Date("2026-01-01"))).not.toThrow();
  });

  it("a stale series stays usable: it is a warning, not an error", () => {
    const { newest } = staleFlags(2000);
    expect(newest.issues.map((found) => found.level)).not.toContain("error");
  });
});
