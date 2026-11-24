import { describe, expect, it } from "vitest";
import { buildRecords, latestFirstFiled } from "./asof";
import { FY18, FY19, FY20, appleLikeFacts } from "./fixtures";
import { factsToRows, type FactRow } from "./rows";
import { CompanyFacts } from "./types";

const startFor = (end: string, days: number) =>
  new Date(Date.parse(end) - days * 86_400_000).toISOString().slice(0, 10);

/** Duration row (~1 year, 10-K). */
const dRow = (
  tag: string,
  end: string,
  value: number,
  filed: string,
): FactRow => ({
  tag,
  unit: "USD",
  periodStart: startFor(end, 364),
  periodEnd: end,
  value,
  accn: `acc-${filed}-${value}`,
  form: "10-K",
  filedDate: filed,
  fy: null,
  fp: null,
});

/** Instant row (balance sheet). */
const iRow = (
  tag: string,
  end: string,
  value: number,
  filed: string,
  unit = "USD",
): FactRow => ({
  tag,
  unit,
  periodStart: null,
  periodEnd: end,
  value,
  accn: `acc-${filed}-${value}`,
  form: "10-K",
  filedDate: filed,
  fy: null,
  fp: null,
});

const Y1 = "2018-12-31";
const Y2 = "2019-12-31";
const Y3 = "2020-12-31";
const F1 = "2019-02-01";
const F2 = "2020-02-01";
const F3 = "2021-02-01";

/** Net income and total assets for three calendar years: the minimum for usable records. */
const base = (): FactRow[] => [
  dRow("NetIncomeLoss", Y1, 10, F1),
  dRow("NetIncomeLoss", Y2, 11, F2),
  dRow("NetIncomeLoss", Y3, 12, F3),
  iRow("Assets", Y1, 500, F1),
  iRow("Assets", Y2, 510, F2),
  iRow("Assets", Y3, 520, F3),
];

const asOf = new Date("2021-03-01");
const codes = (r: { issues: { code: string }[] }) =>
  r.issues.map((i) => i.code);

describe("buildRecords: as-of visibility", () => {
  const apple = factsToRows(appleLikeFacts());
  const records = buildRecords(factsToRows(appleLikeFacts()), {
    asOf: "2021-03-01",
  });
  const byEnd = (end: string) => records.find((r) => r.periodEnd === end)!;

  it("returns nothing before the first filing", () => {
    expect(buildRecords(apple, { asOf: "2018-01-01" })).toHaveLength(0);
  });

  it("hides a restatement until its filing date, then shows it", () => {
    const before = buildRecords(apple, { asOf: "2020-01-01" });
    expect(before.map((r) => r.periodEnd)).toEqual([FY18, FY19]);
    const rev = before[1]!;
    expect(rev.revenue).toBe(260_174e6);
    expect(rev.provenance.revenue?.filed).toBe("2019-10-31");

    const after = buildRecords(apple, { asOf: "2021-03-01" });
    const restated = after.find((r) => r.periodEnd === FY19)!;
    expect(restated.revenue).toBe(260_000e6);
    expect(restated.provenance.revenue?.filed).toBe("2020-10-30");
    expect(restated.provenance.revenue?.firstFiled).toBe("2019-10-31");
  });

  it("is unchanged by filings that come after the as-of date", () => {
    const asOf = "2019-12-31";
    const onlyKnown = apple.filter((r) => r.filedDate <= asOf);
    expect(buildRecords(apple, { asOf })).toEqual(
      buildRecords(onlyKnown, { asOf }),
    );
  });

  it("leaves unfound fields null, not zero", () => {
    const r = buildRecords(apple, { asOf: "2021-03-01" })[1]!;
    expect(r.capex).toBeNull();
    expect(r.sharesOutstanding).toBeNull();
  });

  it("reads shares at the balance sheet date", () => {
    expect(byEnd(FY18).sharesOutstanding).toBe(4_754_986_000);
  });

  it("combines debt components noncurrent plus current pieces, with the DebtCurrent total preferred", () => {
    const recs = buildRecords(apple, { asOf: "2021-03-01" });
    expect(recs[0]!.totalDebt).toBe(93_735e6 + 8_784e6 + 11_977e6);
    expect(recs[2]!.totalDebt).toBe(98_667e6 + 13_769e6);
  });
});

describe("buildRecords: one tag per series", () => {
  const apple = factsToRows(appleLikeFacts());

  it("chooses the tag using only facts visible on the as-of date", () => {
    // Early on, the old revenue tag is the only one that exists.
    const early = buildRecords(apple, { asOf: "2018-12-01" });
    expect(early[0]!.revenue).toBe(265_595e6);
    expect(early[0]!.provenance.revenue?.tags).toEqual(["SalesRevenueNet"]);
  });

  it("strict: keeps the better-covered tag and leaves the gap null with TAG_GAP", () => {
    const fy18 = buildRecords(apple, {
      asOf: "2021-03-01",
      tagPolicy: "strict",
    })[0]!;
    expect(fy18.revenue).toBeNull();
    expect(codes(fy18)).toContain("TAG_GAP");
    expect(fy18.usable).toBe(true);
    // Derived gross profit needs revenue, so it is also unknown in strict mode.
    expect(fy18.grossProfit).toBeNull();
  });

  it("fallback: fills the gap from the other tag and says so", () => {
    const recs = buildRecords(apple, {
      asOf: "2021-03-01",
      tagPolicy: "fallback",
    });
    const fy18 = recs[0]!;
    expect(fy18.revenue).toBe(265_595e6);
    expect(fy18.provenance.revenue?.tags).toEqual(["SalesRevenueNet"]);
    expect(codes(fy18)).toContain("TAG_SWITCH");
    expect(fy18.grossProfit).toBe(265_595e6 - 163_756e6);
    expect(fy18.provenance.grossProfit?.derived).toBe(true);
    expect(recs[2]!.provenance.revenue?.tags).toEqual([
      "RevenueFromContractWithCustomerExcludingAssessedTax",
    ]);
  });

  it("does not switch cash tags between years when one tag covers more periods", () => {
    const rows = [
      ...base(),
      iRow("CashAndCashEquivalentsAtCarryingValue", Y2, 70, F2), // higher priority, 1 period
      iRow(
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        Y1,
        80,
        F1,
      ),
      iRow(
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        Y2,
        90,
        F2,
      ),
      iRow(
        "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
        Y3,
        95,
        F3,
      ),
    ];
    const recs = buildRecords(rows, { asOf: "2021-03-01" });
    expect(recs.map((r) => r.cash)).toEqual([80, 90, 95]);
    expect(recs[1]!.provenance.cash?.tags).toEqual([
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    ]);
    // The chosen tag has a value every year, so there is nothing to flag.
    expect(recs.flatMap(codes)).not.toContain("TAG_GAP");
    expect(recs.flatMap(codes)).not.toContain("TAG_SWITCH");
  });
});

describe("buildRecords: shares", () => {
  const shareRows = (a: number, b: number, c: number): FactRow[] => [
    iRow("CommonStockSharesOutstanding", Y1, a, F1, "shares"),
    iRow("CommonStockSharesOutstanding", Y2, b, F2, "shares"),
    iRow("CommonStockSharesOutstanding", Y3, c, F3, "shares"),
  ];

  it("warns on a 2x or larger jump, on the later record only", () => {
    const recs = buildRecords([...base(), ...shareRows(1000, 4000, 4100)], {
      asOf: "2021-03-01",
    });
    expect(codes(recs[0]!)).not.toContain("SHARES_JUMP");
    expect(codes(recs[1]!)).toContain("SHARES_JUMP");
    expect(codes(recs[2]!)).not.toContain("SHARES_JUMP");
  });

  it("warns on a large drop too (reverse split)", () => {
    const recs = buildRecords([...base(), ...shareRows(4000, 1000, 1000)], {
      asOf: "2021-03-01",
    });
    expect(codes(recs[1]!)).toContain("SHARES_JUMP");
  });

  it("applies the adjustShares hook before the jump check", () => {
    const recs = buildRecords([...base(), ...shareRows(1000, 4000, 4100)], {
      asOf: "2021-03-01",
      adjustShares: (end, v) => (end <= Y1 ? v * 4 : v), // 4-for-1 split after Y1
    });
    expect(recs[0]!.sharesOutstanding).toBe(4000);
    expect(recs.flatMap(codes)).not.toContain("SHARES_JUMP");
  });
});

describe("buildRecords: fiscal-year labels", () => {
  it("flags two period ends in the same calendar year", () => {
    const e1 = "2018-01-01";
    const e2 = "2018-12-30";
    const e3 = "2019-12-29";
    const rows = [
      dRow("NetIncomeLoss", e1, 10, "2018-02-20"),
      dRow("NetIncomeLoss", e2, 11, "2019-02-20"),
      dRow("NetIncomeLoss", e3, 12, "2020-02-20"),
      iRow("Assets", e1, 500, "2018-02-20"),
      iRow("Assets", e2, 510, "2019-02-20"),
      iRow("Assets", e3, 520, "2020-02-20"),
    ];
    const recs = buildRecords(rows, { asOf: "2020-03-01" });
    expect(recs.map((r) => r.year)).toEqual([2018, 2018, 2019]);
    expect(codes(recs[0]!)).not.toContain("DUPLICATE_YEAR_LABEL");
    expect(codes(recs[1]!)).toContain("DUPLICATE_YEAR_LABEL");
    expect(codes(recs[1]!)).not.toContain("YEAR_GAP");
    expect(codes(recs[1]!)).not.toContain("SHORT_INTERVAL");
  });
});

describe("buildRecords: zero revenue", () => {
  it("skips a zero-valued top-priority revenue tag when another tag is positive (ETN case)", () => {
    const rows = [
      ...base(),
      dRow("Revenues", Y1, 0, F1),
      dRow("Revenues", Y2, 0, F2),
      dRow("Revenues", Y3, 0, F3),
      dRow("RevenueFromContractWithCustomerExcludingAssessedTax", Y1, 100, F1),
      dRow("RevenueFromContractWithCustomerExcludingAssessedTax", Y2, 110, F2),
      dRow("RevenueFromContractWithCustomerExcludingAssessedTax", Y3, 120, F3),
    ];
    const recs = buildRecords(rows, { asOf: "2021-03-01" });
    expect(recs.map((r) => r.revenue)).toEqual([100, 110, 120]);
    expect(recs.flatMap(codes)).not.toContain("NONPOSITIVE_REVENUE");
  });
});

describe("latestFirstFiled", () => {
  it("returns the latest first-public date over only the fields asked for", () => {
    const apple = factsToRows(appleLikeFacts());
    const fy19 = buildRecords(apple, { asOf: "2021-03-01" }).find(
      (r) => r.periodEnd === FY19,
    )!;
    expect(latestFirstFiled(fy19, ["revenue", "netIncome"])).toBe("2019-10-31");
    expect(latestFirstFiled(fy19, ["capex"])).toBeNull();
    const fy20 = buildRecords(apple, { asOf: "2021-03-01" }).find(
      (r) => r.periodEnd === FY20,
    )!;
    expect(latestFirstFiled(fy20, ["revenue", "totalDebt"])).toBe("2020-10-30");
  });
});
