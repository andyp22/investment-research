import { describe, expect, it } from "vitest";
import { appleLikeFacts, dur, inst, makeFacts, usd } from "./fixtures";
import { TRACKED_TAGS, factsToRows } from "./rows";

describe("factsToRows", () => {
  const rows = factsToRows(appleLikeFacts());

  it("drops quarterly and 10-Q values", () => {
    expect(rows.some((row) => row.value === 19_965e6)).toBe(false);
    expect(rows.some((row) => row.form === "10-Q")).toBe(false);
  });

  it("keeps every filing's version of the same period", () => {
    const fy19 = rows.filter(
      (row) =>
        row.tag === "RevenueFromContractWithCustomerExcludingAssessedTax" &&
        row.periodEnd === "2019-09-28",
    );
    expect(fy19.map((row) => row.value).sort()).toEqual([260_000e6, 260_174e6]);
    expect(fy19.map((row) => row.filedDate).sort()).toEqual([
      "2019-10-31",
      "2020-10-30",
    ]);
  });

  it("stores balance sheet values without a period start", () => {
    const assets = rows.filter((row) => row.tag === "Assets");
    expect(assets.length).toBe(3);
    expect(assets.every((row) => row.periodStart === null)).toBe(true);
  });

  it("uses the shares unit for share counts", () => {
    expect(
      rows.find((row) => row.tag === "CommonStockSharesOutstanding")?.unit,
    ).toBe("shares");
  });

  it("ignores tags we do not track", () => {
    const facts = makeFacts({
      SomethingWeNeverUse: usd(dur("2020-12-31", 1, "2021-02-01")),
      Assets: usd(inst("2020-12-31", 5, "2021-02-01")),
    });
    expect(factsToRows(facts).map((row) => row.tag)).toEqual(["Assets"]);
  });

  it("tracks the debt and cost-of-sales tags too", () => {
    for (const tag of [
      "LongTermDebtNoncurrent",
      "CommercialPaper",
      "CostOfGoodsAndServicesSold",
      "Revenues",
    ]) {
      expect(TRACKED_TAGS).toContain(tag);
    }
  });
});
