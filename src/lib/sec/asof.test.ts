import { describe, expect, it } from "vitest";
import { buildRecords, latestFirstFiled } from "./asof";
import { FY18, FY19, FY20, appleLikeFacts } from "./fixtures";
import { factsToRows, type FactRow } from "./rows";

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

const codes = (record: { issues: { code: string }[] }) =>
  record.issues.map((issue) => issue.code);

describe("buildRecords: as-of visibility", () => {
  const apple = factsToRows(appleLikeFacts());
  const records = buildRecords(factsToRows(appleLikeFacts()), {
    asOf: "2021-03-01",
  });
  const byEnd = (end: string) => records.find((record) => record.periodEnd === end)!;

  it("returns nothing before the first filing", () => {
    expect(buildRecords(apple, { asOf: "2018-01-01" })).toHaveLength(0);
  });

  it("hides a restatement until its filing date, then shows it", () => {
    const before = buildRecords(apple, { asOf: "2020-01-01" });
    expect(before.map((record) => record.periodEnd)).toEqual([FY18, FY19]);
    const rev = before[1]!;
    expect(rev.revenue).toBe(260_174e6);
    expect(rev.provenance.revenue?.filed).toBe("2019-10-31");

    const after = buildRecords(apple, { asOf: "2021-03-01" });
    const restated = after.find((record) => record.periodEnd === FY19)!;
    expect(restated.revenue).toBe(260_000e6);
    expect(restated.provenance.revenue?.filed).toBe("2020-10-30");
    expect(restated.provenance.revenue?.firstFiled).toBe("2019-10-31");
  });

  it("is unchanged by filings that come after the as-of date", () => {
    const asOf = "2019-12-31";
    const onlyKnown = apple.filter((record) => record.filedDate <= asOf);
    expect(buildRecords(apple, { asOf })).toEqual(
      buildRecords(onlyKnown, { asOf }),
    );
  });

  it("leaves unfound fields null, not zero", () => {
    const record = buildRecords(apple, { asOf: "2021-03-01" })[1]!;
    expect(record.capex).toBeNull();
    expect(record.sharesOutstanding).toBeNull();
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
    expect(recs.map((record) => record.cash)).toEqual([80, 90, 95]);
    expect(recs[1]!.provenance.cash?.tags).toEqual([
      "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    ]);
    // The chosen tag has a value every year, so there is nothing to flag.
    expect(recs.flatMap(codes)).not.toContain("TAG_GAP");
    expect(recs.flatMap(codes)).not.toContain("TAG_SWITCH");
  });
});

describe("buildRecords: shares", () => {
  const shareRows = (first: number, second: number, third: number): FactRow[] => [
    iRow("CommonStockSharesOutstanding", Y1, first, F1, "shares"),
    iRow("CommonStockSharesOutstanding", Y2, second, F2, "shares"),
    iRow("CommonStockSharesOutstanding", Y3, third, F3, "shares"),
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
      adjustShares: (end, value) => (end <= Y1 ? value * 4 : value), // 4-for-1 split after Y1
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
    expect(recs.map((record) => record.year)).toEqual([2018, 2018, 2019]);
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
    expect(recs.map((record) => record.revenue)).toEqual([100, 110, 120]);
    expect(recs.flatMap(codes)).not.toContain("NONPOSITIVE_REVENUE");
  });
});

describe("buildRecords: total debt from SeniorNotes (issue 26)", () => {
  const debtOf = (...extra: FactRow[]) =>
    buildRecords([...base(), ...extra], { asOf: "2021-03-01" }).map((record) => record.totalDebt);

  it("uses SeniorNotes when no long-term debt tag has a value", () => {
    expect(debtOf(iRow("SeniorNotes", Y3, 70, F3))).toEqual([null, null, 70]);
  });

  it("adds commercial paper and short-term borrowings to it", () => {
    expect(
      debtOf(iRow("SeniorNotes", Y3, 70, F3), iRow("CommercialPaper", Y3, 5, F3), iRow("ShortTermBorrowings", Y3, 2, F3)),
    ).toEqual([null, null, 77]);
  });

  it("ignores a SeniorNotes value of 0: it does not show that there is no debt", () => {
    expect(debtOf(iRow("SeniorNotes", Y3, 0, F3))).toEqual([null, null, null]);
  });

  it.each(["LongTermDebt", "LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"])(
    "is not used in any year when %s has a value in another year of the window",
    (tag) => {
      expect(debtOf(iRow("SeniorNotes", Y2, 2700, F2), iRow(tag, Y3, 64, F3))).toEqual([null, null, 64]);
    },
  );

  it("is used until a LongTermDebt value for the window becomes public", () => {
    const rows = [...base(), iRow("SeniorNotes", Y2, 500, F2), iRow("LongTermDebt", Y2, 643, F3)];
    const debtAt = (asOf: string) => buildRecords(rows, { asOf }).find((record) => record.periodEnd === Y2)!.totalDebt;
    expect(debtAt("2020-06-01")).toBe(500);
    expect(debtAt("2021-03-01")).toBe(643);
  });

  it("looks only at the years in the window", () => {
    const rows = [...base(), iRow("LongTermDebt", Y1, 9, F1), iRow("SeniorNotes", Y3, 70, F3)];
    const windowed = buildRecords(rows, { asOf: "2021-03-01", numYears: 2 });
    expect(windowed.map((record) => record.totalDebt)).toEqual([null, 70]);
  });

  it.each(["LongTermDebt", "LongTermDebtNoncurrent"])("ignores it when %s has a value", (tag) => {
    expect(debtOf(iRow("SeniorNotes", Y3, 70, F3), iRow(tag, Y3, 100, F3))).toEqual([null, null, 100]);
  });
});

describe("buildRecords: total debt floor (issue 49)", () => {
  const floorTags = ["DebtLongtermAndShorttermCombinedAmount", "NotesPayable", "SeniorNotes"];
  const newest = (extra: FactRow[], asOf = "2021-03-01") =>
    buildRecords([...base(), ...extra], { asOf }).find((record) => record.periodEnd === Y3)!;
  const ownTotal = iRow("LongTermDebt", Y3, 44, F3);

  it.each(floorTags)("takes %s when it is larger than our own sum", (tag) => {
    const record = newest([ownTotal, iRow(tag, Y3, 1631, F3)]);
    expect(record.totalDebt).toBe(1631);
    expect(record.provenance.totalDebt?.tags).toEqual([tag]);
  });

  it.each(floorTags)("keeps our own sum when %s is smaller", (tag) => {
    const record = newest([iRow("LongTermDebt", Y3, 100, F3), iRow(tag, Y3, 60, F3)]);
    expect(record.totalDebt).toBe(100);
    expect(record.provenance.totalDebt?.tags).toEqual(["LongTermDebt"]);
  });

  it("takes the largest of them and never adds them", () => {
    const record = newest([ownTotal, iRow("NotesPayable", Y3, 1631, F3), iRow("SeniorNotes", Y3, 1584, F3)]);
    expect(record.totalDebt).toBe(1631);
  });

  it("compares with the whole sum, current part included", () => {
    const record = newest([
      iRow("LongTermDebtNoncurrent", Y3, 700, F3),
      iRow("DebtCurrent", Y3, 400, F3),
      iRow("NotesPayable", Y3, 900, F3),
    ]);
    expect(record.totalDebt).toBe(1100);
  });

  it.each(["DebtLongtermAndShorttermCombinedAmount", "NotesPayable"])(
    "does not create a debt total from %s alone",
    (tag) => {
      expect(newest([iRow(tag, Y3, 500, F3)]).totalDebt).toBeNull();
    },
  );

  it("is first public only when our own sum is too: the floor needs a total to raise", () => {
    const rows = [iRow("NotesPayable", Y3, 1631, F3), iRow("LongTermDebt", Y3, 44, "2022-02-01")];
    expect(newest(rows, "2021-03-01").totalDebt).toBeNull();
    const later = newest(rows, "2022-03-01");
    expect(later.totalDebt).toBe(1631);
    expect(later.provenance.totalDebt?.tags).toEqual(["NotesPayable"]);
    expect(later.provenance.totalDebt?.firstFiled).toBe("2022-02-01");
  });

  it("does not use a larger figure before it is filed", () => {
    const rows = [ownTotal, iRow("NotesPayable", Y3, 1631, "2021-06-01")];
    expect(newest(rows, "2021-03-01").totalDebt).toBe(44);
    expect(newest(rows, "2021-07-01").totalDebt).toBe(1631);
    expect(newest(rows, "2021-07-01").provenance.totalDebt?.firstFiled).toBe("2021-06-01");
  });
});

describe("latestFirstFiled", () => {
  it("returns the latest first-public date over only the fields asked for", () => {
    const apple = factsToRows(appleLikeFacts());
    const fy19 = buildRecords(apple, { asOf: "2021-03-01" }).find(
      (record) => record.periodEnd === FY19,
    )!;
    expect(latestFirstFiled(fy19, ["revenue", "netIncome"])).toBe("2019-10-31");
    expect(latestFirstFiled(fy19, ["capex"])).toBeNull();
    const fy20 = buildRecords(apple, { asOf: "2021-03-01" }).find(
      (record) => record.periodEnd === FY20,
    )!;
    expect(latestFirstFiled(fy20, ["revenue", "totalDebt"])).toBe("2020-10-30");
  });
});

describe("buildRecords: liabilities and retained earnings", () => {
  it("reads both as balance sheet values, keeping a negative retained earnings", () => {
    const rows = [
      ...base(),
      iRow("Liabilities", Y1, 300, F1),
      iRow("Liabilities", Y2, 310, F2),
      iRow("Liabilities", Y3, 320, F3),
      iRow("RetainedEarningsAccumulatedDeficit", Y1, 50, F1),
      iRow("RetainedEarningsAccumulatedDeficit", Y2, -20, F2),
      iRow("RetainedEarningsAccumulatedDeficit", Y3, -40, F3),
    ];
    const records = buildRecords(rows, { asOf: "2021-03-01" });
    expect(records.map((record) => record.totalLiabilities)).toEqual([
      300, 310, 320,
    ]);
    expect(records.map((record) => record.retainedEarnings)).toEqual([
      50, -20, -40,
    ]);
    expect(records.flatMap(codes)).not.toContain("TAG_GAP");
  });

  it("leaves both null when the filer does not tag them", () => {
    const records = buildRecords(base(), { asOf: "2021-03-01" });
    expect(records[0]!.totalLiabilities).toBeNull();
    expect(records[0]!.retainedEarnings).toBeNull();
  });
});

describe("buildRecords: derived total liabilities", () => {
  const equityRows = (
    first: number,
    second: number,
    third: number,
  ): FactRow[] => [
    iRow("StockholdersEquity", Y1, first, F1),
    iRow("StockholdersEquity", Y2, second, F2),
    iRow("StockholdersEquity", Y3, third, F3),
  ];

  it("derives assets minus equity when Liabilities is untagged, and says so", () => {
    const records = buildRecords([...base(), ...equityRows(200, 210, 220)], {
      asOf: "2021-03-01",
    });
    expect(records.map((record) => record.totalLiabilities)).toEqual([
      300, 300, 300,
    ]);
    const provenance = records[0]!.provenance.totalLiabilities!;
    expect(provenance.derived).toBe(true);
    expect(provenance.tags).toEqual(["Assets", "StockholdersEquity"]);
    expect(codes(records[0]!)).toContain("LIABILITIES_DERIVED");
  });

  it("prefers the tagged value and adds no warning", () => {
    const records = buildRecords(
      [
        ...base(),
        ...equityRows(200, 210, 220),
        iRow("Liabilities", Y1, 310, F1),
      ],
      { asOf: "2021-03-01" },
    );
    expect(records[0]!.totalLiabilities).toBe(310);
    expect(records[0]!.provenance.totalLiabilities?.derived).toBe(false);
    expect(codes(records[0]!)).not.toContain("LIABILITIES_DERIVED");
    // Other periods have no tag, so they fall through to the derived value.
    expect(records[1]!.totalLiabilities).toBe(300);
    expect(codes(records[1]!)).toContain("LIABILITIES_DERIVED");
  });

  it("leaves liabilities null when equity is missing", () => {
    const records = buildRecords(base(), { asOf: "2021-03-01" });
    expect(records.every((record) => record.totalLiabilities === null)).toBe(
      true,
    );
    expect(records.flatMap(codes)).not.toContain("LIABILITIES_DERIVED");
  });

  it("does not derive a negative value when equity exceeds assets", () => {
    const records = buildRecords([...base(), ...equityRows(600, 610, 620)], {
      asOf: "2021-03-01",
    });
    expect(records[0]!.totalLiabilities).toBeNull();
    expect(codes(records[0]!)).toContain("EQUITY_EXCEEDS_ASSETS");
  });

  it("is first public only when both components were", () => {
    const lateEquity = iRow("StockholdersEquity", Y1, 200, "2019-06-01");
    const records = buildRecords([...base(), lateEquity], {
      asOf: "2021-03-01",
    });
    expect(records[0]!.provenance.totalLiabilities?.firstFiled).toBe(
      "2019-06-01",
    );
  });
});

describe("buildRecords: share count scale errors (issue 29)", () => {
  const shareRow = (end: string, value: number, filed: string): FactRow =>
    iRow("CommonStockSharesOutstanding", end, value, filed, "shares");
  const build = (rows: FactRow[], asOf = "2021-12-31") =>
    buildRecords([...base(), ...rows], { asOf });
  const typical = [shareRow(Y1, 351_000_000, F1), shareRow(Y3, 352_000_000, F3)];

  it("keeps the earlier filed value when a later filing is 1,000,000x too small (PCAR)", () => {
    const records = build([...typical, shareRow(Y2, 351_800_000, F2), shareRow(Y2, 351.8, F3)]);
    expect(records[1]!.sharesOutstanding).toBe(351_800_000);
    expect(records[1]!.provenance.sharesOutstanding!.filed).toBe(F2);
    expect(codes(records[1]!)).toContain("SHARES_SCALE");
    expect(codes(records[0]!)).not.toContain("SHARES_SCALE");
  });

  it("uses the later correction when the first filing is 1,000x too small (WSM, BALL)", () => {
    const records = build([...typical, shareRow(Y2, 351_800, F2), shareRow(Y2, 351_800_000, F3)]);
    expect(records[1]!.sharesOutstanding).toBe(351_800_000);
    expect(records[1]!.provenance.sharesOutstanding!.firstFiled).toBe(F3);
  });

  it("rejects a value that is far too large (SHW)", () => {
    const records = build([...typical, shareRow(Y2, 351_800_000_000, F2)]);
    expect(records[1]!.sharesOutstanding).toBeNull();
    expect(codes(records[1]!)).toContain("SHARES_SCALE");
  });

  it("leaves the field empty when no filed value is in range (MCD)", () => {
    const records = build([...typical, shareRow(Y2, 351.8, F2)]);
    expect(records[1]!.sharesOutstanding).toBeNull();
    expect(codes(records[1]!)).toContain("SHARES_SCALE");
  });

  it("falls back to another share tag with a good value", () => {
    const weighted: FactRow = { ...dRow("WeightedAverageNumberOfDilutedSharesOutstanding", Y2, 350_000_000, F2), unit: "shares" };
    const records = build([...typical, shareRow(Y2, 351.8, F2), weighted]);
    expect(records[1]!.sharesOutstanding).toBe(350_000_000);
    expect(codes(records[1]!)).toContain("TAG_SWITCH");
  });

  it("leaves a real 50-for-1 change alone", () => {
    const records = build([shareRow(Y1, 28_000_000, F1), shareRow(Y2, 1_400_000_000, F2), shareRow(Y3, 1_390_000_000, F3)]);
    expect(records.map((record) => record.sharesOutstanding)).toEqual([28_000_000, 1_400_000_000, 1_390_000_000]);
    expect(records.flatMap(codes)).not.toContain("SHARES_SCALE");
  });

  it("judges the scale only from filings on or before the as-of date", () => {
    const small = [shareRow(Y1, 3_510_000, F1), shareRow(Y2, 3_518_000, F2), shareRow(Y3, 3_520_000, F3)];
    const later = ["2021", "2022", "2023", "2024", "2025", "2026", "2027", "2028", "2029", "2030"].map((year) =>
      shareRow(`${year}-12-31`, 3_500_000_000, `${Number(year) + 1}-02-01`),
    );
    const records = build([...small, ...later]);
    expect(records.map((record) => record.sharesOutstanding)).toEqual([3_510_000, 3_518_000, 3_520_000]);
  });

  it("reports a filed zero as a zero, not as a scale error (CRWD, CI)", () => {
    const records = build([...typical, shareRow(Y2, 0, F2)]);
    expect(records[1]!.sharesOutstanding).toBeNull();
    expect(codes(records[1]!)).toContain("SHARES_ZERO");
    expect(codes(records[1]!)).not.toContain("SHARES_SCALE");
  });

  it("keeps the good values when most filings are in thousands (COP, EG)", () => {
    const thousands = ["2012-12-31", "2013-12-31", "2014-12-31", "2015-12-31"].map((end) => shareRow(end, 1_200_000, F1));
    const records = build([...thousands, ...typical, shareRow(Y2, 351_800_000, F2)]);
    expect(records.map((record) => record.sharesOutstanding)).toEqual([351_000_000, 351_800_000, 352_000_000]);
  });

  it("does not let sub-million thousands values set the reference (EG)", () => {
    const thousands = ["2010-12-31", "2011-12-31", "2012-12-31", "2013-12-31", "2014-12-31", "2015-12-31", "2016-12-31", "2017-12-31", "2018-01-31", "2018-02-28", "2018-03-31", "2018-04-30"].map((end) => shareRow(end, 40_000, F1));
    const records = build([...thousands, shareRow(Y1, 40_000_000, F1), shareRow(Y2, 40_100_000, F2), shareRow(Y3, 39_000_000, F3)]);
    expect(records.map((record) => record.sharesOutstanding)).toEqual([40_000_000, 40_100_000, 39_000_000]);
  });

  it("leaves a real 1-for-200 reverse split alone (EXE)", () => {
    const records = build([shareRow(Y1, 909_000_000, F1), shareRow(Y2, 4_546_000, F2), shareRow(Y3, 915_000_000, F3)]);
    expect(records[1]!.sharesOutstanding).toBe(4_546_000);
  });

  it("does not move the whole series to another tag because some values are bad (CI)", () => {
    const weighted = ([[Y1, 300_000_000, F1], [Y2, 301_000_000, F2], [Y3, 302_000_000, F3]] as const).map(
      ([end, value, filed]): FactRow => ({ ...dRow("WeightedAverageNumberOfDilutedSharesOutstanding", end, value, filed), unit: "shares" }),
    );
    const records = build([...weighted, shareRow(Y1, 0, F1), shareRow(Y2, 0, F2), shareRow(Y3, 352_000_000, F3)]);
    expect(records.map((record) => record.sharesOutstanding)).toEqual([300_000_000, 301_000_000, 352_000_000]);
    expect(codes(records[2]!)).not.toContain("TAG_SWITCH");
  });
});
