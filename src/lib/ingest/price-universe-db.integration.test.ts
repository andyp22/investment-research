import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import { dur, inst, makeFacts, usd } from "../sec/fixtures";
import { factsToRows } from "../sec/rows";
import { loadPriceUniverseCandidates } from "./price-universe-db";

/** Company ids whose fact loading should fail, to test the failure list. */
const failingCompanyIds = new Set<number>();

vi.mock("../sec/asof-db", async (importOriginal) => {
  const original = await importOriginal<typeof import("../sec/asof-db")>();
  return {
    ...original,
    loadFactRows: async (companyId: number) => {
      if (failingCompanyIds.has(companyId)) throw new Error(`facts unavailable for ${companyId}`);
      return original.loadFactRows(companyId);
    },
  };
});

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});
beforeEach(async () => {
  failingCompanyIds.clear();
  await testDb.reset();
});

const AS_OF = "2021-03-01";
let nextCik = 1;

interface MemberSpec {
  ticker: string;
  route?: "industrial" | "financial" | "real_estate" | "excluded" | "unclassified";
  universe?: string;
  removedOn?: string | null;
}

async function addMember(spec: MemberSpec): Promise<number> {
  const [company] = await db
    .insert(schema.companies)
    .values({ cik: nextCik++, ticker: spec.ticker, scoringRoute: spec.route ?? "industrial" })
    .returning({ id: schema.companies.id });
  await db.insert(schema.universeMembers).values({
    universe: spec.universe ?? "sp500",
    companyId: company!.id,
    removedOn: spec.removedOn ?? null,
  });
  return company!.id;
}

async function addYear(companyId: number, periodEnd: string, filed: string) {
  const facts = makeFacts({
    Revenues: usd(dur(periodEnd, 100_000, filed)),
    NetIncomeLoss: usd(dur(periodEnd, 5_000, filed)),
    Assets: usd(inst(periodEnd, 1_000_000, filed)),
  });
  await db.insert(schema.secFacts).values(factsToRows(facts).map((row) => ({ ...row, companyId })));
}

const load = (overrides: Partial<Parameters<typeof loadPriceUniverseCandidates>[0]> = {}) =>
  loadPriceUniverseCandidates({ asOf: AS_OF, universe: "sp500", countedSymbols: new Set(), ...overrides });

describe("loadPriceUniverseCandidates: who is a candidate", () => {
  it("lists current members of the universe with their route", async () => {
    await addMember({ ticker: "AAA", route: "industrial" });
    await addMember({ ticker: "BBB", route: "financial" });
    const { candidates } = await load();
    expect(candidates.map((candidate) => [candidate.ticker, candidate.route]).sort()).toEqual([
      ["AAA", "industrial"],
      ["BBB", "financial"],
    ]);
  });

  it("leaves out removed members and other universes", async () => {
    await addMember({ ticker: "KEEP" });
    await addMember({ ticker: "GONE", removedOn: "2020-01-01" });
    await addMember({ ticker: "OTHER", universe: "us-all" });
    expect((await load()).candidates.map((candidate) => candidate.ticker)).toEqual(["KEEP"]);
    expect((await load({ universe: "us-all" })).candidates.map((candidate) => candidate.ticker)).toEqual(["OTHER"]);
  });

  it("is empty for an empty universe", async () => {
    expect(await load()).toEqual({ candidates: [], companyIdByTicker: new Map(), failures: [] });
  });

  it("maps upper-case ticker to company id", async () => {
    const id = await addMember({ ticker: "brk-b" });
    const { companyIdByTicker, candidates } = await load();
    expect(companyIdByTicker.get("BRK-B")).toBe(id);
    expect(companyIdByTicker.has("brk-b")).toBe(false);
    expect(candidates[0]!.ticker).toBe("brk-b");
  });
});

describe("loadPriceUniverseCandidates: the flags", () => {
  const position = (companyId: number, isOpen: boolean) =>
    db.insert(schema.positions).values({
      companyId,
      openedOn: "2020-06-01",
      entryPrice: 10,
      shares: 5,
      isOpen,
    });

  it("marks a company with an open position, and not one with only a closed position", async () => {
    const held = await addMember({ ticker: "HELD" });
    const sold = await addMember({ ticker: "SOLD" });
    await addMember({ ticker: "NONE" });
    await position(held, true);
    await position(sold, false);
    const byTicker = Object.fromEntries((await load()).candidates.map((candidate) => [candidate.ticker, candidate]));
    expect(byTicker["HELD"]!.hasOpenPosition).toBe(true);
    expect(byTicker["SOLD"]!.hasOpenPosition).toBe(false);
    expect(byTicker["NONE"]!.hasOpenPosition).toBe(false);
  });

  it("marks a company that counts for this month, matching the upper-case ticker", async () => {
    await addMember({ ticker: "done" });
    await addMember({ ticker: "NEW" });
    const { candidates } = await load({ countedSymbols: new Set(["DONE"]) });
    const byTicker = Object.fromEntries(candidates.map((candidate) => [candidate.ticker, candidate]));
    expect(byTicker["done"]!.fetchedThisMonth).toBe(true);
    expect(byTicker["NEW"]!.fetchedThisMonth).toBe(false);
  });
});

describe("loadPriceUniverseCandidates: the records", () => {
  it("builds the as-of records, one per fiscal year filed by the as-of date", async () => {
    const id = await addMember({ ticker: "AAA" });
    await addYear(id, "2019-12-31", "2020-02-10");
    await addYear(id, "2020-12-31", "2021-02-10");
    const { candidates } = await load();
    expect(candidates[0]!.records.map((record) => (record as unknown as { periodEnd: string }).periodEnd)).toEqual([
      "2019-12-31",
      "2020-12-31",
    ]);
    expect(candidates[0]!.records.every((record) => record.usable)).toBe(true);
  });

  it("never uses a filing made after the as-of date", async () => {
    const id = await addMember({ ticker: "AAA" });
    await addYear(id, "2020-12-31", "2021-02-10");
    await addYear(id, "2021-12-31", "2022-02-10");
    const { candidates } = await load();
    expect(candidates[0]!.records).toHaveLength(1);
    const later = await load({ asOf: "2022-03-01" });
    expect(later.candidates[0]!.records).toHaveLength(2);
  });

  it("gives a company with no facts an empty record list, not a failure", async () => {
    await addMember({ ticker: "NEW" });
    const { candidates, failures } = await load();
    expect(candidates[0]!.records).toEqual([]);
    expect(failures).toEqual([]);
  });
});

describe("loadPriceUniverseCandidates: failures", () => {
  it("lists a company whose facts fail to load, and carries on with the others", async () => {
    const bad = await addMember({ ticker: "BAD" });
    await addMember({ ticker: "GOOD" });
    failingCompanyIds.add(bad);
    const { candidates, companyIdByTicker, failures } = await load();
    expect(failures).toEqual([`BAD: facts unavailable for ${bad}`]);
    expect(candidates.map((candidate) => candidate.ticker)).toEqual(["GOOD"]);
    expect(companyIdByTicker.has("BAD")).toBe(false);
    expect(companyIdByTicker.has("GOOD")).toBe(true);
  });
});
