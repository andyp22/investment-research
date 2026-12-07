import { describe, expect, it } from "vitest";
import { buildRecords } from "./asof";
import { toFinRatiosSeries } from "./finratios";
import { appleLikeFacts, dur, inst, makeFacts, shares, usd } from "./fixtures";
import { factsToRows } from "./rows";
import type { CompanyFacts } from "./types";

const build = (facts: CompanyFacts, asOf = "2021-03-01") =>
  buildRecords(factsToRows(facts), { asOf });
const codes = (record: { issues: { code: string }[] }) =>
  record.issues.map((issue) => issue.code);

describe("validation", () => {
  it("flags gross profit above revenue as an error and makes the record unusable", () => {
    const [record] = build(
      makeFacts({
        Revenues: usd(dur("2020-12-31", 100, "2021-02-01")),
        NetIncomeLoss: usd(dur("2020-12-31", 10, "2021-02-01")),
        GrossProfit: usd(dur("2020-12-31", 150, "2021-02-01")),
        Assets: usd(inst("2020-12-31", 500, "2021-02-01")),
      }),
    );
    expect(record!.usable).toBe(false);
    expect(codes(record!)).toContain("GROSS_PROFIT_EXCEEDS_REVENUE");
  });

  it("flags records with no total assets", () => {
    const [record] = build(
      makeFacts({
        Revenues: usd(dur("2020-12-31", 100, "2021-02-01")),
        NetIncomeLoss: usd(dur("2020-12-31", 10, "2021-02-01")),
      }),
    );
    expect(record!.usable).toBe(false);
    expect(codes(record!)).toContain("MISSING_TOTAL_ASSETS");
  });

  it("warns about a missing fiscal year", () => {
    const recs = build(
      makeFacts({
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
      }),
    );
    expect(codes(recs[1]!)).toContain("YEAR_GAP");
  });

  it("warns when the newest record is old", () => {
    const recs = build(appleLikeFacts(), "2026-11-21");
    expect(codes(recs[recs.length - 1]!)).toContain("STALE_SERIES");
  });
});

describe("toFinRatiosSeries", () => {
  it("returns oldest-first usable records with string years and no null fields", () => {
    const series = toFinRatiosSeries(build(appleLikeFacts()));
    expect(series.map((entry) => entry.year)).toEqual(["2018", "2019", "2020"]);
    expect("capex" in series[0]!).toBe(false);
    expect(series[0]!.netIncome).toBe(59_531e6);
  });

  it("drops shares from every record when any record has SHARES_JUMP", () => {
    const series = toFinRatiosSeries(
      build(
        makeFacts({
          NetIncomeLoss: usd(
            dur("2019-12-31", 10, "2020-02-01"),
            dur("2020-12-31", 11, "2021-02-01"),
          ),
          Assets: usd(
            inst("2019-12-31", 500, "2020-02-01"),
            inst("2020-12-31", 520, "2021-02-01"),
          ),
          CommonStockSharesOutstanding: shares(
            inst("2019-12-31", 1000, "2020-02-01"),
            inst("2020-12-31", 4000, "2021-02-01"),
          ),
        }),
      ),
    );
    expect(series).toHaveLength(2);
    expect(series.some((entry) => "sharesOutstanding" in entry)).toBe(false);
  });
});
