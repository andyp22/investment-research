import { describe, expect, it } from "vitest";
import { appleLikeFacts, dur, inst, makeFacts, usd } from "./fixtures";
import { TRACKED_TAGS, factsToRows } from "./rows";

describe("factsToRows", () => {
  const rows = factsToRows(appleLikeFacts());

  it("drops quarterly and 10-Q values", () => {
    expect(rows.some((r) => r.value === 19_965e6)).toBe(false);
    expect(rows.some((r) => r.form === "10-Q")).toBe(false);
  });

  it("keeps every filing's version of the same period", () => {
    const fy19 = rows.filter(
      (r) =>
        r.tag === "RevenueFromContractWithCustomerExcludingAssessedTax" &&
        r.periodEnd === "2019-09-28",
    );
    expect(fy19.map((r) => r.value).sort()).toEqual([260_000e6, 260_174e6]);
    expect(fy19.map((r) => r.filedDate).sort()).toEqual([
      "2019-10-31",
      "2020-10-30",
    ]);
  });

  it("stores balance sheet values without a period start", () => {
    const assets = rows.filter((r) => r.tag === "Assets");
    expect(assets.length).toBe(3);
    expect(assets.every((r) => r.periodStart === null)).toBe(true);
  });

  it("uses the shares unit for share counts", () => {
    expect(
      rows.find((r) => r.tag === "CommonStockSharesOutstanding")?.unit,
    ).toBe("shares");
  });

  it("ignores tags we do not track", () => {
    const facts = makeFacts({
      SomethingWeNeverUse: usd(dur("2020-12-31", 1, "2021-02-01")),
      Assets: usd(inst("2020-12-31", 5, "2021-02-01")),
    });
    expect(factsToRows(facts).map((r) => r.tag)).toEqual(["Assets"]);
  });

  it("tracks the debt and cost-of-sales tags too", () => {
    for (const t of [
      "LongTermDebtNoncurrent",
      "CommercialPaper",
      "CostOfGoodsAndServicesSold",
      "Revenues",
    ]) {
      expect(TRACKED_TAGS).toContain(t);
    }
  });
});
