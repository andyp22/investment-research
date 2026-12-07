import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import type { SecClient } from "../sec/client";
import { dur, inst, makeFacts, usd } from "../sec/fixtures";
import type { CompanyFacts } from "../sec/types";
import { ingestCompanyFacts, listUniverseCompanies } from "./facts";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});
beforeEach(async () => {
  await testDb.reset();
});

let nextCik = 1000;

async function addCompany(ticker: string) {
  const cik = nextCik++;
  const [company] = await db
    .insert(schema.companies)
    .values({ cik, ticker })
    .returning({ id: schema.companies.id });
  return { id: company!.id, cik, ticker };
}

function fakeClient(factsByCik: Record<number, CompanyFacts | Error>) {
  const getCompanyFacts = vi.fn(async (cik: number) => {
    const answer = factsByCik[cik];
    if (answer instanceof Error) throw answer;
    return answer!;
  });
  return { client: { getCompanyFacts } as unknown as SecClient, getCompanyFacts };
}

const yearOne = () =>
  makeFacts({
    Revenues: usd(dur("2020-12-31", 1000, "2021-02-10")),
    Assets: usd(inst("2020-12-31", 5000, "2021-02-10")),
  });

describe("ingestCompanyFacts: storing", () => {
  it("stores the annual rows and reports the count and the newest filing date", async () => {
    const company = await addCompany("AAA");
    const { client, getCompanyFacts } = fakeClient({ [company.cik]: yearOne() });
    const result = await ingestCompanyFacts(db, client, company);
    expect(getCompanyFacts).toHaveBeenCalledWith(company.cik);
    expect(result).toEqual({ rows: 2, latestFiled: "2021-02-10" });
    const stored = await db.select().from(schema.secFacts);
    expect(stored.map((row) => [row.companyId, row.tag, row.value]).sort()).toEqual(
      [
        [company.id, "Assets", 5000],
        [company.id, "Revenues", 1000],
      ].sort(),
    );
  });

  it("keeps each filing's version of a value, and takes the newest filing date across them", async () => {
    const company = await addCompany("AAA");
    const facts = makeFacts({
      Revenues: usd(dur("2020-12-31", 1000, "2021-02-10"), dur("2020-12-31", 1010, "2022-02-10")),
    });
    const { client } = fakeClient({ [company.cik]: facts });
    const result = await ingestCompanyFacts(db, client, company);
    expect(result).toEqual({ rows: 2, latestFiled: "2022-02-10" });
  });

  it("stores more than one chunk of rows (over 1000)", async () => {
    const company = await addCompany("BIG");
    const facts = makeFacts({
      Revenues: usd(
        ...Array.from({ length: 1250 }, (_, index) => {
          const end = new Date(Date.UTC(2000, 0, 1) + index * 86_400_000).toISOString().slice(0, 10);
          return dur(end, 1000 + index, "2030-01-01");
        }),
      ),
    });
    const { client } = fakeClient({ [company.cik]: facts });
    const result = await ingestCompanyFacts(db, client, company);
    expect(result.rows).toBe(1250);
    expect(await db.$count(schema.secFacts)).toBe(1250);
  });

  // Postgres allows 65,535 bind parameters in one statement; ten columns per fact means about 6,500 rows.
  it("stores a company with too many facts for one statement (7,000 rows)", async () => {
    const company = await addCompany("HUGE");
    const facts = makeFacts({
      Revenues: usd(
        ...Array.from({ length: 7000 }, (_, index) => {
          const end = new Date(Date.UTC(1990, 0, 1) + index * 86_400_000).toISOString().slice(0, 10);
          return dur(end, 1000 + index, "2030-01-01");
        }),
      ),
    });
    const { client } = fakeClient({ [company.cik]: facts });
    expect((await ingestCompanyFacts(db, client, company)).rows).toBe(7000);
    expect(await db.$count(schema.secFacts)).toBe(7000);
  });

  it("keeps companies apart even when their facts are identical", async () => {
    const first = await addCompany("AAA");
    const second = await addCompany("BBB");
    const { client } = fakeClient({ [first.cik]: yearOne(), [second.cik]: yearOne() });
    await ingestCompanyFacts(db, client, first);
    await ingestCompanyFacts(db, client, second);
    expect(await db.$count(schema.secFacts, eq(schema.secFacts.companyId, first.id))).toBe(2);
    expect(await db.$count(schema.secFacts, eq(schema.secFacts.companyId, second.id))).toBe(2);
  });

  it("ignores tags it does not track", async () => {
    const company = await addCompany("AAA");
    const facts = yearOne();
    facts.facts["us-gaap"]!["SomethingElse"] = usd(dur("2020-12-31", 1, "2021-02-10"));
    const { client } = fakeClient({ [company.cik]: facts });
    expect((await ingestCompanyFacts(db, client, company)).rows).toBe(2);
  });
});

describe("ingestCompanyFacts: running again", () => {
  it("adds no duplicates when the same facts come back", async () => {
    const company = await addCompany("AAA");
    const { client } = fakeClient({ [company.cik]: yearOne() });
    await ingestCompanyFacts(db, client, company);
    await ingestCompanyFacts(db, client, company);
    expect(await db.$count(schema.secFacts)).toBe(2);
  });

  it("adds only the new filing and moves the newest filing date forward", async () => {
    const company = await addCompany("AAA");
    const answers: Record<number, CompanyFacts> = { [company.cik]: yearOne() };
    const { client } = fakeClient(answers);
    await ingestCompanyFacts(db, client, company);
    answers[company.cik] = makeFacts({
      Revenues: usd(dur("2020-12-31", 1000, "2021-02-10"), dur("2021-12-31", 1200, "2022-02-09")),
      Assets: usd(inst("2020-12-31", 5000, "2021-02-10")),
    });
    await ingestCompanyFacts(db, client, company);
    expect(await db.$count(schema.secFacts)).toBe(3);
    const [state] = await db.select().from(schema.secFetchState);
    expect(state!.latestFiledDate).toBe("2022-02-09");
  });

  it("never overwrites a stored value with a restated one from the same filing key", async () => {
    const company = await addCompany("AAA");
    const answers: Record<number, CompanyFacts> = { [company.cik]: yearOne() };
    const { client } = fakeClient(answers);
    await ingestCompanyFacts(db, client, company);
    const restated = yearOne();
    const revenue = restated.facts["us-gaap"]!["Revenues"]!.units["USD"]![0]!;
    revenue.val = 999;
    revenue.accn = "acc-2021-02-10-1000";
    answers[company.cik] = restated;
    await ingestCompanyFacts(db, client, company);
    const [row] = await db.select().from(schema.secFacts).where(eq(schema.secFacts.tag, "Revenues"));
    expect(row!.value).toBe(1000);
  });
});

describe("ingestCompanyFacts: the fetch state", () => {
  it("writes one state row with status 200 and the fetch time", async () => {
    const company = await addCompany("AAA");
    const { client } = fakeClient({ [company.cik]: yearOne() });
    const before = Date.now();
    await ingestCompanyFacts(db, client, company);
    const states = await db.select().from(schema.secFetchState);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ companyId: company.id, lastStatus: 200, latestFiledDate: "2021-02-10" });
    expect(states[0]!.lastFetchedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("updates the same row on a second fetch, with a later time", async () => {
    const company = await addCompany("AAA");
    const { client } = fakeClient({ [company.cik]: yearOne() });
    await ingestCompanyFacts(db, client, company);
    const [first] = await db.select().from(schema.secFetchState);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await ingestCompanyFacts(db, client, company);
    const states = await db.select().from(schema.secFetchState);
    expect(states).toHaveLength(1);
    expect(states[0]!.lastFetchedAt.getTime()).toBeGreaterThan(first!.lastFetchedAt.getTime());
  });

  it("records a company with no tracked facts: zero rows, no filing date", async () => {
    const company = await addCompany("NEW");
    const { client } = fakeClient({ [company.cik]: makeFacts({}) });
    expect(await ingestCompanyFacts(db, client, company)).toEqual({ rows: 0, latestFiled: null });
    const [state] = await db.select().from(schema.secFetchState);
    expect(state).toMatchObject({ companyId: company.id, latestFiledDate: null, lastStatus: 200 });
  });

  it("fails when a company that has stored facts yields no rows, and leaves the facts and the state untouched", async () => {
    const company = await addCompany("AAA");
    await ingestCompanyFacts(db, fakeClient({ [company.cik]: yearOne() }).client, company);
    const [before] = await db.select().from(schema.secFetchState);
    const { client } = fakeClient({ [company.cik]: makeFacts({}) });
    await expect(ingestCompanyFacts(db, client, company)).rejects.toThrow("no rows");
    expect(await db.$count(schema.secFacts)).toBe(2);
    expect(await db.select().from(schema.secFetchState)).toEqual([before]);
  });

  it("does not fail an empty company because another company has stored facts", async () => {
    const stored = await addCompany("AAA");
    const empty = await addCompany("NEW");
    const { client } = fakeClient({ [stored.cik]: yearOne(), [empty.cik]: makeFacts({}) });
    await ingestCompanyFacts(db, client, stored);
    expect((await ingestCompanyFacts(db, client, empty)).rows).toBe(0);
  });

  it("throws when the client fails, and leaves the facts and the state untouched", async () => {
    const company = await addCompany("AAA");
    const { client } = fakeClient({ [company.cik]: new Error("SEC request failed: 404") });
    await expect(ingestCompanyFacts(db, client, company)).rejects.toThrow("404");
    expect(await db.$count(schema.secFacts)).toBe(0);
    expect(await db.$count(schema.secFetchState)).toBe(0);
  });
});

describe("listUniverseCompanies", () => {
  async function member(ticker: string, options: { universe?: string; removedOn?: string | null } = {}) {
    const company = await addCompany(ticker);
    await db.insert(schema.universeMembers).values({
      universe: options.universe ?? "sp500",
      companyId: company.id,
      removedOn: options.removedOn ?? null,
    });
    return company;
  }

  it("lists current members by ticker", async () => {
    await member("CCC");
    await member("AAA");
    await member("BBB");
    const list = await listUniverseCompanies(db);
    expect(list.map((row) => row.ticker)).toEqual(["AAA", "BBB", "CCC"]);
  });

  it("leaves out removed members, other universes, and companies that are in none", async () => {
    await member("KEEP");
    await member("GONE", { removedOn: "2020-01-01" });
    await member("OTHER", { universe: "us-all" });
    await addCompany("LOOSE");
    expect((await listUniverseCompanies(db)).map((row) => row.ticker)).toEqual(["KEEP"]);
    expect((await listUniverseCompanies(db, "us-all")).map((row) => row.ticker)).toEqual(["OTHER"]);
  });

  it("gives a null fetch time to a company never fetched, and the time to one that was", async () => {
    const never = await member("NEVER");
    const fetched = await member("DONE");
    const when = new Date("2026-12-01T10:00:00Z");
    await db.insert(schema.secFetchState).values({ companyId: fetched.id, lastFetchedAt: when, lastStatus: 200 });
    const list = await listUniverseCompanies(db);
    const byTicker = Object.fromEntries(list.map((row) => [row.ticker, row]));
    expect(byTicker["NEVER"]).toMatchObject({ id: never.id, cik: never.cik, lastFetchedAt: null });
    expect(byTicker["DONE"]!.lastFetchedAt).toEqual(when);
  });

  it("is empty for an empty universe", async () => {
    expect(await listUniverseCompanies(db)).toEqual([]);
  });
});
