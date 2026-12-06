import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import { dur, inst, makeFacts, usd } from "../sec/fixtures";
import { factsToRows } from "../sec/rows";
import { loadPeerBenchmarks } from "./peers-db";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});

beforeEach(async () => {
  await testDb.reset();
});

const AS_OF = "2021-03-01";

interface PeerSpec {
  ticker: string;
  sector?: string | null;
  route?: string;
  universe?: string;
  removedOn?: string | null;
  /** Current ratio: current assets / 100 current liabilities. */
  currentRatio?: number;
  /** Interest coverage: EBIT / interest expense of 10. Use `interest` to change the expense. */
  coverage?: number;
  interest?: number;
  periodEnd?: string;
  filed?: string;
}

let nextCik = 1;

async function addPeer(spec: PeerSpec): Promise<number> {
  const [company] = await db
    .insert(schema.companies)
    .values({
      cik: nextCik++,
      ticker: spec.ticker,
      gicsSector: spec.sector === undefined ? "Utilities" : spec.sector,
      scoringRoute: (spec.route ?? "industrial") as "industrial",
    })
    .returning({ id: schema.companies.id });
  await db.insert(schema.universeMembers).values({
    universe: spec.universe ?? "sp500",
    companyId: company!.id,
    removedOn: spec.removedOn ?? null,
  });
  return company!.id;
}

async function addYear(
  companyId: number,
  spec: Pick<PeerSpec, "currentRatio" | "coverage" | "interest" | "periodEnd" | "filed">,
) {
  const end = spec.periodEnd ?? "2020-12-31";
  const filed = spec.filed ?? "2021-02-01";
  const interest = spec.interest ?? 10;
  const facts = makeFacts({
    // Large totals, so no ratio below trips a sanity check (current assets above total assets, and so on).
    Revenues: usd(dur(end, 100_000, filed)),
    NetIncomeLoss: usd(dur(end, 5_000, filed)),
    Assets: usd(inst(end, 1_000_000, filed)),
    AssetsCurrent: usd(inst(end, (spec.currentRatio ?? 2) * 100, filed)),
    LiabilitiesCurrent: usd(inst(end, 100, filed)),
    OperatingIncomeLoss: usd(dur(end, (spec.coverage ?? 5) * 10, filed)),
    InterestExpense: usd(dur(end, interest, filed)),
  });
  await db
    .insert(schema.secFacts)
    .values(factsToRows(facts).map((row) => ({ ...row, companyId })));
}

/** One company with one fiscal year. */
async function addCompany(spec: PeerSpec): Promise<number> {
  const id = await addPeer(spec);
  await addYear(id, spec);
  return id;
}

async function addFive(
  sector: string,
  ratios: number[],
  coverages: number[] = [10, 20, 30, 40, 50],
) {
  for (const [index, ratio] of ratios.entries()) {
    await addCompany({
      ticker: `${sector.slice(0, 3).toUpperCase()}${index}`,
      sector,
      currentRatio: ratio,
      coverage: coverages[index],
    });
  }
}

describe("loadPeerBenchmarks: medians", () => {
  it("builds the sector median of the newest current ratio and interest coverage", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toEqual({
      groupLabel: "Utilities",
      count: 5,
      median: 3,
    });
    expect(table.interestCoverage.get("Utilities")).toEqual({
      groupLabel: "Utilities",
      count: 5,
      median: 30,
    });
  });

  it("averages the middle two for an even number of peers", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "UTIL6", currentRatio: 6 });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toMatchObject({
      count: 6,
      median: 3.5,
    });
  });

  it("keeps sectors apart", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addFive("Energy", [10, 20, 30, 40, 50]);
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")!.median).toBe(3);
    expect(table.currentRatio.get("Energy")!.median).toBe(30);
  });

  it("uses each company's newest record, not an older one", async () => {
    await addFive("Utilities", [1, 2, 3, 4]);
    const id = await addPeer({ ticker: "TWO" });
    await addYear(id, { currentRatio: 100, periodEnd: "2019-12-31", filed: "2020-02-01" });
    await addYear(id, { currentRatio: 5 });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toMatchObject({ count: 5, median: 3 });
  });
});

describe("loadPeerBenchmarks: the minimum number of peers", () => {
  it("needs 5 by default: 5 peers give a benchmark and 4 do not", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    for (const [index, ratio] of [1, 2, 3, 4].entries()) {
      await addCompany({ ticker: `E${index}`, sector: "Energy", currentRatio: ratio });
    }
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.has("Utilities")).toBe(true);
    expect(table.currentRatio.has("Energy")).toBe(false);
  });

  it("can be lowered, and then 4 peers are enough", async () => {
    for (const [index, ratio] of [1, 2, 3, 4].entries()) {
      await addCompany({ ticker: `U${index}`, currentRatio: ratio });
    }
    expect((await loadPeerBenchmarks({ asOf: AS_OF })).currentRatio.size).toBe(0);
    const lowered = await loadPeerBenchmarks({ asOf: AS_OF, minimumPeers: 4 });
    expect(lowered.currentRatio.get("Utilities")).toMatchObject({ count: 4, median: 2.5 });
  });
});

describe("loadPeerBenchmarks: who counts as a peer", () => {
  it("leaves out removed members and members of another universe", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "GONE", currentRatio: 1000, removedOn: "2020-06-01" });
    await addCompany({ ticker: "OTHER", currentRatio: 1000, universe: "us-all" });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toMatchObject({ count: 5, median: 3 });
  });

  it("can build the benchmarks of another universe", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    for (const [index, ratio] of [10, 20, 30, 40, 50].entries()) {
      await addCompany({ ticker: `W${index}`, currentRatio: ratio, universe: "us-all" });
    }
    const table = await loadPeerBenchmarks({ asOf: AS_OF, universe: "us-all" });
    expect(table.currentRatio.get("Utilities")!.median).toBe(30);
  });

  it("leaves out companies the models do not score", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "BANK", route: "financial", currentRatio: 1000 });
    await addCompany({ ticker: "REIT", route: "real_estate", currentRatio: 1000 });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toMatchObject({ count: 5, median: 3 });
  });

  it("leaves out companies with no sector: they belong to no group", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "NOSEC", sector: null, currentRatio: 1000 });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect([...table.currentRatio.keys()]).toEqual(["Utilities"]);
    expect(table.currentRatio.get("Utilities")!.count).toBe(5);
  });

  it("skips a member with no facts without failing", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addPeer({ ticker: "EMPTY" });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")!.count).toBe(5);
  });

  it("returns empty tables for an empty universe", async () => {
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.size).toBe(0);
    expect(table.interestCoverage.size).toBe(0);
  });
});

describe("loadPeerBenchmarks: each metric counts its own peers", () => {
  it("zero interest expense has no coverage, but the company still counts for the current ratio", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "NODEBT", currentRatio: 6, interest: 0 });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")!.count).toBe(6);
    expect(table.interestCoverage.get("Utilities")!.count).toBe(5);
  });

  it("a sector can have a current-ratio benchmark and no coverage benchmark", async () => {
    for (let index = 0; index < 5; index++) {
      await addCompany({ ticker: `Z${index}`, currentRatio: index + 1, interest: 0 });
    }
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.has("Utilities")).toBe(true);
    expect(table.interestCoverage.has("Utilities")).toBe(false);
  });
});

describe("loadPeerBenchmarks: nothing filed after the as-of date", () => {
  it("ignores a company whose only filing came later", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "LATE", currentRatio: 1000, filed: "2021-03-02" });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toMatchObject({ count: 5, median: 3 });
  });

  it("includes a filing made on the as-of date itself", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    await addCompany({ ticker: "SAMEDAY", currentRatio: 6, filed: AS_OF });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")!.count).toBe(6);
  });

  it("does not use a later year of a company that also has an earlier one", async () => {
    await addFive("Utilities", [1, 2, 3, 4]);
    const id = await addPeer({ ticker: "TWOYEARS" });
    await addYear(id, { currentRatio: 5 });
    await addYear(id, { currentRatio: 1000, periodEnd: "2021-12-31", filed: "2022-02-01" });
    const table = await loadPeerBenchmarks({ asOf: AS_OF });
    expect(table.currentRatio.get("Utilities")).toMatchObject({ count: 5, median: 3 });
  });

  it("gives different medians for different as-of dates when later filings exist", async () => {
    await addFive("Utilities", [1, 2, 3, 4, 5]);
    for (let index = 0; index < 5; index++) {
      const id = await addPeer({ ticker: `NEXT${index}` });
      await addYear(id, { currentRatio: 100 + index, periodEnd: "2021-12-31", filed: "2022-02-01" });
    }
    const early = await loadPeerBenchmarks({ asOf: AS_OF });
    const late = await loadPeerBenchmarks({ asOf: "2022-03-01" });
    expect(early.currentRatio.get("Utilities")!.median).toBe(3);
    // The original five (FY2020, not yet stale) and the five new ones (FY2021) all count.
    expect(late.currentRatio.get("Utilities")).toMatchObject({ count: 10, median: 52.5 });
  });
});
