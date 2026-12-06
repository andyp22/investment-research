import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import {
  getRecordsAsOf,
  getRecordsAsOfSplitAdjusted,
  loadFactRows,
  loadSplits,
} from "./asof-db";
import { dur, inst, makeFacts, shares, usd } from "./fixtures";
import { factsToRows } from "./rows";
import type { CompanyFacts } from "./types";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});

beforeEach(async () => {
  await testDb.reset();
});

async function insertCompany(cik: number, ticker: string): Promise<number> {
  const [inserted] = await db
    .insert(schema.companies)
    .values({ cik, ticker })
    .returning({ id: schema.companies.id });
  return inserted!.id;
}

async function insertFacts(
  companyId: number,
  facts: CompanyFacts,
): Promise<void> {
  const rows = factsToRows(facts).map((row) => ({ ...row, companyId }));
  if (rows.length > 0) await db.insert(schema.secFacts).values(rows);
}

type ActionKind = "split" | "dividend" | "review";

async function insertAction(
  companyId: number,
  exDate: string,
  kind: ActionKind,
  numerator: number | null = null,
  denominator: number | null = null,
): Promise<void> {
  await db.insert(schema.corporateActions).values({
    companyId,
    exDate,
    kind,
    splitNumerator: numerator,
    splitDenominator: denominator,
    source: "test",
  });
}

/** Two fiscal years. FY2019 filed 2020-02-01, FY2020 filed 2021-02-01. Shares: 1,000 then 1,100. */
const twoYears = (): CompanyFacts =>
  makeFacts({
    Revenues: usd(
      dur("2019-12-31", 100, "2020-02-01"),
      dur("2020-12-31", 110, "2021-02-01"),
    ),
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
      inst("2020-12-31", 1100, "2021-02-01"),
    ),
  });

const periodEnds = (records: Array<{ periodEnd: string }>) =>
  records.map((record) => record.periodEnd);

describe("loadFactRows", () => {
  it("returns a company's stored facts with every column mapped", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    const rows = await loadFactRows(id);
    expect(rows.length).toBe(factsToRows(twoYears()).length);
    const instant = rows.find(
      (row) => row.tag === "Assets" && row.periodEnd === "2020-12-31",
    )!;
    expect(instant).toMatchObject({
      unit: "USD",
      periodStart: null,
      value: 520,
      form: "10-K",
      filedDate: "2021-02-01",
    });
    const duration = rows.find(
      (row) => row.tag === "Revenues" && row.periodEnd === "2020-12-31",
    )!;
    expect(duration.periodStart).not.toBeNull();
  });

  it("returns only that company's rows", async () => {
    const first = await insertCompany(1, "AAA");
    const second = await insertCompany(2, "BBB");
    await insertFacts(first, twoYears());
    await insertFacts(
      second,
      makeFacts({ Revenues: usd(dur("2020-12-31", 999, "2021-02-01")) }),
    );
    const rows = await loadFactRows(second);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.value).toBe(999);
  });

  it("returns an empty list for a company with no facts", async () => {
    const id = await insertCompany(1, "AAA");
    expect(await loadFactRows(id)).toEqual([]);
  });
});

describe("loadSplits", () => {
  it("returns split rows only: not dividends, not review rows", async () => {
    const id = await insertCompany(1, "AAA");
    await insertAction(id, "2021-06-01", "split", 4, 1);
    await insertAction(id, "2021-07-01", "dividend");
    await insertAction(id, "2021-08-01", "review", 3, 1);
    expect(await loadSplits(id)).toEqual([
      { exDate: "2021-06-01", numerator: 4, denominator: 1 },
    ]);
  });

  it("skips a split row that has no ratio", async () => {
    const id = await insertCompany(1, "AAA");
    await insertAction(id, "2021-06-01", "split", null, null);
    await insertAction(id, "2021-09-01", "split", 3, 2);
    expect(await loadSplits(id)).toEqual([
      { exDate: "2021-09-01", numerator: 3, denominator: 2 },
    ]);
  });

  it("returns only that company's splits", async () => {
    const first = await insertCompany(1, "AAA");
    const second = await insertCompany(2, "BBB");
    await insertAction(first, "2021-06-01", "split", 4, 1);
    expect(await loadSplits(second)).toEqual([]);
  });
});

describe("getRecordsAsOf: nothing filed after the as-of date is visible", () => {
  it("hides a fiscal year until the day its 10-K is filed, and shows it on that day", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    const dayBefore = await getRecordsAsOf(id, { asOf: "2021-01-31" });
    const onFilingDay = await getRecordsAsOf(id, { asOf: "2021-02-01" });
    expect(periodEnds(dayBefore)).toEqual(["2019-12-31"]);
    expect(periodEnds(onFilingDay)).toEqual(["2019-12-31", "2020-12-31"]);
  });

  it("returns an earlier restated-later value before the restatement is filed", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(
      id,
      makeFacts({
        Revenues: usd(
          dur("2020-12-31", 110, "2021-02-01"),
          dur("2020-12-31", 105, "2021-08-01"), // restated later
        ),
        NetIncomeLoss: usd(dur("2020-12-31", 11, "2021-02-01")),
        Assets: usd(inst("2020-12-31", 520, "2021-02-01")),
      }),
    );
    const before = await getRecordsAsOf(id, { asOf: "2021-07-31" });
    const after = await getRecordsAsOf(id, { asOf: "2021-08-01" });
    expect(before[0]!.revenue).toBe(110);
    expect(after[0]!.revenue).toBe(105);
  });

  it("gives the same records whether or not later filings are in the database", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(
      id,
      makeFacts({
        Revenues: usd(dur("2019-12-31", 100, "2020-02-01")),
        NetIncomeLoss: usd(dur("2019-12-31", 10, "2020-02-01")),
        Assets: usd(inst("2019-12-31", 500, "2020-02-01")),
      }),
    );
    const without = await getRecordsAsOf(id, { asOf: "2020-06-30" });
    // Everything below was filed after 2020-06-30: a restated FY2019 and all of FY2020.
    await insertFacts(
      id,
      makeFacts({
        Revenues: usd(
          dur("2019-12-31", 95, "2020-09-01"),
          dur("2020-12-31", 110, "2021-02-01"),
        ),
        NetIncomeLoss: usd(dur("2020-12-31", 11, "2021-02-01")),
        Assets: usd(inst("2020-12-31", 520, "2021-02-01")),
      }),
    );
    const withLater = await getRecordsAsOf(id, { asOf: "2020-06-30" });
    expect(withLater).toEqual(without);
  });

  it("does not use another company's facts", async () => {
    const first = await insertCompany(1, "AAA");
    const second = await insertCompany(2, "BBB");
    await insertFacts(first, twoYears());
    expect(await getRecordsAsOf(second, { asOf: "2021-12-31" })).toEqual([]);
  });

  it("returns no records for a company with no facts", async () => {
    const id = await insertCompany(1, "AAA");
    expect(await getRecordsAsOf(id, { asOf: "2021-12-31" })).toEqual([]);
  });
});

describe("getRecordsAsOfSplitAdjusted: share counts and splits", () => {
  const newestShares = async (id: number, asOf: string) => {
    const records = await getRecordsAsOfSplitAdjusted(id, { asOf });
    return records[records.length - 1]!.sharesOutstanding;
  };

  it("leaves shares as reported when the company has no splits", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    expect(await newestShares(id, "2021-12-31")).toBe(1100);
  });

  it("multiplies shares by a 4-for-1 split that happened after the filing and on or before the as-of date", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    await insertAction(id, "2021-06-01", "split", 4, 1);
    expect(await newestShares(id, "2021-12-31")).toBe(4400);
  });

  it("ignores a split that happens after the as-of date: no look-ahead", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    await insertAction(id, "2021-06-01", "split", 4, 1);
    expect(await newestShares(id, "2021-05-31")).toBe(1100);
  });

  it("applies a split on the as-of date itself, not the day after", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    await insertAction(id, "2021-06-01", "split", 4, 1);
    expect(await newestShares(id, "2021-06-01")).toBe(4400);
  });

  it("ignores review rows and dividends: only vendor splits adjust shares", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    await insertAction(id, "2021-06-01", "review", 4, 1);
    await insertAction(id, "2021-07-01", "dividend");
    expect(await newestShares(id, "2021-12-31")).toBe(1100);
  });

  it("does not apply another company's split", async () => {
    const first = await insertCompany(1, "AAA");
    const second = await insertCompany(2, "BBB");
    await insertFacts(first, twoYears());
    await insertAction(second, "2021-06-01", "split", 4, 1);
    expect(await newestShares(first, "2021-12-31")).toBe(1100);
  });

  it("adjusts only shares: other fields keep their reported values", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    await insertAction(id, "2021-06-01", "split", 4, 1);
    const adjusted = await getRecordsAsOfSplitAdjusted(id, { asOf: "2021-12-31" });
    const plain = await getRecordsAsOf(id, { asOf: "2021-12-31" });
    expect(adjusted[1]!.revenue).toBe(plain[1]!.revenue);
    expect(adjusted[1]!.sharesOutstanding).not.toBe(plain[1]!.sharesOutstanding);
  });

  it("getRecordsAsOf never adjusts shares, even when a split is stored", async () => {
    const id = await insertCompany(1, "AAA");
    await insertFacts(id, twoYears());
    await insertAction(id, "2021-06-01", "split", 4, 1);
    const plain = await getRecordsAsOf(id, { asOf: "2021-12-31" });
    expect(plain[plain.length - 1]!.sharesOutstanding).toBe(1100);
  });
});
