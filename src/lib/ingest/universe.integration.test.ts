import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import type { SecClient } from "../sec/client";
import type { UniverseEntry } from "./sp500-csv";
import { ingestUniverse } from "./universe";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});
beforeEach(async () => {
  await testDb.reset();
});

const client = {
  getSubmissions: async (cik: number) => ({
    cik,
    name: "Test Co",
    sic: "3571",
    sicDescription: "Computers",
    exchanges: ["Nasdaq"],
    tickers: ["AAA"],
  }),
} as unknown as SecClient;

const entry = (dateAdded: string | null): UniverseEntry => ({
  ticker: "AAA",
  name: "Test Co",
  gicsSector: "Information Technology",
  gicsSubIndustry: null,
  dateAdded,
  cik: 1,
});

const load = (dateAdded: string | null) =>
  ingestUniverse(db, client, [entry(dateAdded)], "sp500", () => undefined);

const addedOn = async () =>
  (await db.select().from(schema.universeMembers)).map((member) => member.addedOn);

describe("ingestUniverse: added_on (issue 27)", () => {
  it("stores the date on the first load", async () => {
    await load("2001-02-03");
    expect(await addedOn()).toEqual(["2001-02-03"]);
  });

  it("fills a missing date on a later load", async () => {
    await load(null);
    await load("2001-02-03");
    expect(await addedOn()).toEqual(["2001-02-03"]);
  });

  it("keeps the stored date when a later load has none", async () => {
    await load("2001-02-03");
    await load(null);
    expect(await addedOn()).toEqual(["2001-02-03"]);
  });
});

describe("ingestUniverse: a failed lookup is not a removal", () => {
  // Eleven or more entries, so one failure stays under the 10% limit and the removal step runs.
  const entries = (): UniverseEntry[] =>
    Array.from({ length: 12 }, (_, index) => ({
      ...entry(null),
      ticker: `T${index}`,
      cik: index + 1,
    }));

  const clientFailingFor = (failingCik: number) =>
    ({
      getSubmissions: async (cik: number) => {
        if (cik === failingCik) throw new Error("bad response");
        return client.getSubmissions(cik);
      },
      lookupTicker: async () => {
        throw new Error("ticker list unavailable");
      },
    }) as unknown as SecClient;

  const removedCount = async () =>
    (await db.select().from(schema.universeMembers)).filter((member) => member.removedOn !== null).length;

  const loadAll = (using: SecClient, list: UniverseEntry[]) =>
    ingestUniverse(db, using, list, "sp500", () => undefined);

  it("keeps a member whose submissions call fails", async () => {
    await loadAll(client, entries());
    const result = await loadAll(clientFailingFor(3), entries());
    expect(result.failed).toHaveLength(1);
    expect(result.removed).toBe(0);
    expect(await removedCount()).toBe(0);
  });

  it("keeps a member whose CIK lookup fails", async () => {
    await loadAll(client, entries());
    const list = entries().map((item) => (item.ticker === "T3" ? { ...item, cik: null } : item));
    const result = await loadAll(clientFailingFor(-1), list);
    expect(result.failed).toHaveLength(1);
    expect(await removedCount()).toBe(0);
  });

  it("still removes a company that left the list while another one failed", async () => {
    await loadAll(client, entries());
    const result = await loadAll(clientFailingFor(3), entries().slice(0, 11));
    expect(result.removed).toBe(1);
    expect(await removedCount()).toBe(1);
  });
});
