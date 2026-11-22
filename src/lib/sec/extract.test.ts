import { describe, expect, it } from "vitest";
import { extractAnnualRecords, toFinRatiosSeries } from "./extract";
import {
  FY18,
  FY19,
  FY20,
  appleLikeFacts,
  dur,
  inst,
  makeFacts,
  usd,
} from "./fixtures";

const asOf = new Date("2021-03-01");

describe("extractAnnualRecords", () => {
  const { records } = extractAnnualRecords(appleLikeFacts(), { asOf });
  const byEnd = (end: string) => records.find((r) => r.periodEnd === end)!;

  it("returns one record per fiscal year, oldest first", () => {
    expect(records.map((r) => r.periodEnd)).toEqual([FY18, FY19, FY20]);
  });

  it("ignores quarterly facts, even ones inside a 10-K", () => {
    // The quarterly 19,965 must never win over the annual 59,531.
    expect(byEnd(FY18).netIncome).toBe(59_531e6);
  });

  it("ignores balance sheet values from 10-Qs", () => {
    expect(byEnd(FY18).totalAssets).toBe(365_725e6);
  });

  it("falls through to older tags for years where the newer tag is absent", () => {
    expect(byEnd(FY18).revenue).toBe(265_595e6);
    expect(byEnd(FY18).provenance.revenue?.tags).toEqual(["SalesRevenueNet"]);
    expect(byEnd(FY20).provenance.revenue?.tags).toEqual([
      "RevenueFromContractWithCustomerExcludingAssessedTax",
    ]);
  });

  it("uses the latest restated value but remembers when it was first public", () => {
    const rev = byEnd(FY19);
    expect(rev.revenue).toBe(260_000e6);
    expect(rev.provenance.revenue?.filed).toBe("2020-10-30");
    expect(rev.provenance.revenue?.firstFiled).toBe("2019-10-31");
  });

  it("derives gross profit from cost of sales when GrossProfit is not tagged", () => {
    const r = byEnd(FY18);
    expect(r.grossProfit).toBe(265_595e6 - 163_756e6);
    expect(r.provenance.grossProfit?.derived).toBe(true);
    expect(byEnd(FY19).provenance.grossProfit?.derived).toBe(false);
  });

  it("combines debt components without double counting", () => {
    expect(byEnd(FY18).totalDebt).toBe(93_735e6 + 8_784e6 + 11_977e6);
    // When DebtCurrent exists it replaces current portion + commercial paper.
    expect(byEnd(FY20).totalDebt).toBe(98_667e6 + 13_769e6);
  });

  it("reads shares at the balance sheet date", () => {
    expect(byEnd(FY18).sharesOutstanding).toBe(4_754_986_000);
  });

  it("leaves fields it cannot find as null rather than guessing", () => {
    expect(byEnd(FY19).sharesOutstanding).toBeNull();
    expect(byEnd(FY19).capex).toBeNull();
  });

  it("marks clean records usable and reports availableDate as the latest first-public date", () => {
    expect(byEnd(FY18).usable).toBe(true);
    expect(byEnd(FY19).availableDate).toBe("2019-10-31");
  });
});

describe("validation", () => {
  it("flags gross profit above revenue as an error and makes the record unusable", () => {
    const facts = makeFacts({
      Revenues: usd(dur("2020-12-31", 100, "2021-02-01")),
      NetIncomeLoss: usd(dur("2020-12-31", 10, "2021-02-01")),
      GrossProfit: usd(dur("2020-12-31", 150, "2021-02-01")),
      Assets: usd(inst("2020-12-31", 500, "2021-02-01")),
    });
    const [r] = extractAnnualRecords(facts, { asOf }).records;
    expect(r!.usable).toBe(false);
    expect(r!.issues.map((i) => i.code)).toContain(
      "GROSS_PROFIT_EXCEEDS_REVENUE",
    );
  });

  it("flags records with no total assets", () => {
    const facts = makeFacts({
      Revenues: usd(dur("2020-12-31", 100, "2021-02-01")),
      NetIncomeLoss: usd(dur("2020-12-31", 10, "2021-02-01")),
    });
    const [r] = extractAnnualRecords(facts, { asOf }).records;
    expect(r!.usable).toBe(false);
    expect(r!.issues.map((i) => i.code)).toContain("MISSING_TOTAL_ASSETS");
  });

  it("warns about a missing fiscal year", () => {
    const facts = makeFacts({
      Revenues: usd(
        dur("2018-12-31", 100, "2019-02-01"),
        dur("2020-12-31", 110, "2021-02-01"),
      ),
      NetIncomeLoss: usd(
        dur("2018-12-31", 10, "2019-02-01"),
        dur("2020-12-31", 11, "2021-02-01"),
      ),
      Assets: usd(
        inst("2018-12-31", 500, "2019-02-01"),
        inst("2020-12-31", 520, "2021-02-01"),
      ),
    });
    const { records } = extractAnnualRecords(facts, { asOf });
    expect(records[1]!.issues.map((i) => i.code)).toContain("YEAR_GAP");
  });

  it("warns when the newest record is old", () => {
    const { records } = extractAnnualRecords(appleLikeFacts(), {
      asOf: new Date("2026-11-21"),
    });
    expect(records[records.length - 1]!.issues.map((i) => i.code)).toContain(
      "STALE_SERIES",
    );
  });
});

describe("toFinRatiosSeries", () => {
  it("returns oldest-first usable records with string years and no null fields", () => {
    const series = toFinRatiosSeries(
      extractAnnualRecords(appleLikeFacts(), { asOf }).records,
    );
    expect(series.map((s) => s.year)).toEqual(["2018", "2019", "2020"]);
    expect("capex" in series[0]!).toBe(false);
    expect(series[0]!.netIncome).toBe(59_531e6);
  });
});
