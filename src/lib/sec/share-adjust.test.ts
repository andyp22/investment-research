import { describe, expect, it } from "vitest";
import { buildRecords } from "./asof";
import type { FactRow } from "./rows";
import { buildShareAdjuster, type SplitEvent } from "./share-adjust";

const fourForOne: SplitEvent = {
  exDate: "2020-08-31",
  numerator: 4,
  denominator: 1,
};

describe("buildShareAdjuster: single filing", () => {
  const adjust = buildShareAdjuster([fourForOne]);

  it("adjusts a value filed before the split", () => {
    expect(adjust("2019-12-31", 1000, "2021-03-01", "2020-02-01")).toBe(4000);
  });

  it("leaves a value first filed after the split", () => {
    expect(adjust("2019-12-31", 4000, "2021-03-01", "2020-10-30")).toBe(4000);
  });

  it("ignores a split after the as-of date", () => {
    expect(adjust("2019-12-31", 1000, "2020-06-01", "2020-02-01")).toBe(1000);
  });

  it("applies a split on the as-of date", () => {
    expect(adjust("2019-12-31", 1000, "2020-08-31", "2020-02-01")).toBe(4000);
  });

  it("does not apply a split dated the same day as the filing", () => {
    expect(adjust("2019-12-31", 4000, "2021-03-01", "2020-08-31")).toBe(4000);
  });

  it("does not apply a split that happened before the period ended", () => {
    expect(adjust("2021-12-31", 4000, "2022-03-01", "2022-02-01")).toBe(4000);
  });

  it("multiplies several splits, including a reverse split", () => {
    const several = buildShareAdjuster([
      fourForOne,
      { exDate: "2022-01-10", numerator: 1, denominator: 10 },
    ]);
    expect(several("2019-12-31", 1000, "2023-01-01", "2020-02-01")).toBe(400);
  });

  it("skips a split with a zero or negative ratio part", () => {
    const broken = buildShareAdjuster([
      { exDate: "2020-08-31", numerator: 0, denominator: 1 },
      { exDate: "2020-09-01", numerator: 2, denominator: -1 },
    ]);
    expect(broken("2019-12-31", 1000, "2021-03-01", "2020-02-01")).toBe(1000);
  });

  it("returns the value unchanged with no splits", () => {
    expect(
      buildShareAdjuster([])("2019-12-31", 1000, "2021-03-01", "2020-02-01"),
    ).toBe(1000);
  });
});

describe("buildShareAdjuster: restatement detection", () => {
  it("leaves a value that a later filing restated (AAPL FY2019)", () => {
    const adjust = buildShareAdjuster([fourForOne]);
    const result = adjust(
      "2019-09-28",
      17_772_945_000,
      "2021-03-01",
      "2020-10-30",
      {
        filedDate: "2019-10-31",
        value: 4_443_236_000,
      },
    );
    expect(result).toBe(17_772_945_000);
  });

  it("adjusts only for splits after the restatement (AAPL FY2013)", () => {
    const adjust = buildShareAdjuster([
      { exDate: "2014-06-09", numerator: 7, denominator: 1 },
      fourForOne,
    ]);
    const result = adjust(
      "2013-09-28",
      6_294_494_000,
      "2021-03-01",
      "2014-10-27",
      {
        filedDate: "2013-10-30",
        value: 899_213_429,
      },
    );
    expect(result).toBe(6_294_494_000 * 4);
  });

  it("adjusts when a later filing repeated the old value (HWM FY2013)", () => {
    const adjust = buildShareAdjuster([
      { exDate: "2016-10-06", numerator: 1, denominator: 3 },
    ]);
    const result = adjust(
      "2013-12-31",
      1_071_011_162,
      "2021-03-01",
      "2017-02-28",
      {
        filedDate: "2014-02-20",
        value: 1_071_011_162,
      },
    );
    expect(result).toBeCloseTo(357_003_720.67, 0);
  });

  it("adjusts when the value changed but not by the split ratio", () => {
    const adjust = buildShareAdjuster([fourForOne]);
    const result = adjust("2019-12-31", 1050, "2021-03-01", "2020-11-01", {
      filedDate: "2020-02-01",
      value: 1000,
    });
    expect(result).toBe(4200);
  });

  it("treats a missing first report as a single filing", () => {
    const adjust = buildShareAdjuster([fourForOne]);
    expect(
      adjust("2019-12-31", 1000, "2021-03-01", "2020-02-01", undefined),
    ).toBe(4000);
  });
});

describe("buildRecords with buildShareAdjuster", () => {
  const yearOneEnd = "2018-12-31";
  const yearTwoEnd = "2019-12-31";
  const yearThreeEnd = "2020-12-31";
  const yearOneFiled = "2019-02-01";
  const yearTwoFiled = "2020-02-01";
  const yearThreeFiled = "2021-02-01";

  const startFor = (end: string) =>
    new Date(Date.parse(end) - 364 * 86_400_000).toISOString().slice(0, 10);

  const durationRow = (
    tag: string,
    end: string,
    value: number,
    filed: string,
  ): FactRow => ({
    tag,
    unit: "USD",
    periodStart: startFor(end),
    periodEnd: end,
    value,
    accn: `acc-${filed}-${value}`,
    form: "10-K",
    filedDate: filed,
    fy: null,
    fp: null,
  });

  const instantRow = (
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

  const sharesRow = (end: string, value: number, filed: string): FactRow =>
    instantRow("CommonStockSharesOutstanding", end, value, filed, "shares");

  const baseRows = (): FactRow[] => [
    durationRow("NetIncomeLoss", yearOneEnd, 10, yearOneFiled),
    durationRow("NetIncomeLoss", yearTwoEnd, 11, yearTwoFiled),
    durationRow("NetIncomeLoss", yearThreeEnd, 12, yearThreeFiled),
    instantRow("Assets", yearOneEnd, 500, yearOneFiled),
    instantRow("Assets", yearTwoEnd, 510, yearTwoFiled),
    instantRow("Assets", yearThreeEnd, 520, yearThreeFiled),
  ];

  const issueCodes = (records: ReturnType<typeof buildRecords>) =>
    records.flatMap((record) => record.issues.map((issue) => issue.code));

  it("puts pre-split filings on the new basis and removes the SHARES_JUMP warning", () => {
    const adjustShares = buildShareAdjuster([fourForOne]);
    const rows = [
      ...baseRows(),
      sharesRow(yearOneEnd, 1000, yearOneFiled),
      sharesRow(yearTwoEnd, 1100, yearTwoFiled),
      sharesRow(yearThreeEnd, 4400, yearThreeFiled),
    ];
    const records = buildRecords(rows, { asOf: "2021-03-01", adjustShares });
    expect(records.map((record) => record.sharesOutstanding)).toEqual([
      4000, 4400, 4400,
    ]);
    expect(issueCodes(records)).not.toContain("SHARES_JUMP");
  });

  it("does not adjust twice when a later filing restated the old period", () => {
    const adjustShares = buildShareAdjuster([fourForOne]);
    const rows = [
      ...baseRows(),
      sharesRow(yearOneEnd, 1000, yearOneFiled),
      // The 2021 filing restates the 2018 value to the post-split basis.
      sharesRow(yearOneEnd, 4000, yearThreeFiled),
      sharesRow(yearTwoEnd, 1100, yearTwoFiled),
      sharesRow(yearThreeEnd, 4400, yearThreeFiled),
    ];
    const records = buildRecords(rows, { asOf: "2021-03-01", adjustShares });
    expect(records[0]!.sharesOutstanding).toBe(4000);
    expect(records[1]!.sharesOutstanding).toBe(4400);
    expect(issueCodes(records)).not.toContain("SHARES_JUMP");
  });

  it("adjusts when a later filing repeated the old count after a reverse split (HWM case)", () => {
    const adjustShares = buildShareAdjuster([
      { exDate: "2020-08-31", numerator: 1, denominator: 3 },
    ]);
    const rows = [
      ...baseRows(),
      sharesRow(yearOneEnd, 900, yearOneFiled),
      sharesRow(yearTwoEnd, 900, yearTwoFiled),
      // The 2021 filing repeats the old count, not restated.
      sharesRow(yearTwoEnd, 900, yearThreeFiled),
      sharesRow(yearThreeEnd, 300, yearThreeFiled),
    ];
    const records = buildRecords(rows, { asOf: "2021-03-01", adjustShares });
    expect(records.map((record) => record.sharesOutstanding)).toEqual([
      300, 300, 300,
    ]);
    expect(issueCodes(records)).not.toContain("SHARES_JUMP");
  });

  it("leaves values alone when the as-of date is before the split", () => {
    const adjustShares = buildShareAdjuster([fourForOne]);
    const rows = [
      ...baseRows(),
      sharesRow(yearOneEnd, 1000, yearOneFiled),
      sharesRow(yearTwoEnd, 1100, yearTwoFiled),
    ];
    const records = buildRecords(rows, { asOf: "2020-06-01", adjustShares });
    expect(records.map((record) => record.sharesOutstanding)).toEqual([
      1000, 1100,
    ]);
  });
});
