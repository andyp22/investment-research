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
