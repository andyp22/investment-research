import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "./schema";
import { connectTestDb } from "./test-db";

const testDb = connectTestDb();

afterAll(async () => {
  await testDb.close();
});

beforeEach(async () => {
  await testDb.reset();
});

describe("test database", () => {
  it("is the throwaway database, not the real one", async () => {
    const result = await testDb.pool.query<{ name: string }>(
      "SELECT current_database() AS name",
    );
    expect(result.rows[0]!.name).toBe("investment_test");
  });

  it("has the app schema", async () => {
    const result = await testDb.pool.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    const names = result.rows.map((row) => row.tablename);
    expect(names).toEqual(
      expect.arrayContaining([
        "companies",
        "price_daily",
        "analysis_snapshots",
        "price_fetch_state",
      ]),
    );
  });

  it("enforces the unique CIK constraint", async () => {
    await testDb.db.insert(schema.companies).values({ cik: 1, ticker: "AAA" });
    await expect(
      testDb.db.insert(schema.companies).values({ cik: 1, ticker: "BBB" }),
    ).rejects.toThrow();
  });

  it("reset empties tables and restarts ids", async () => {
    await testDb.db.insert(schema.companies).values({ cik: 1, ticker: "AAA" });
    await testDb.reset();
    const rows = await testDb.db.select().from(schema.companies);
    expect(rows).toEqual([]);
    const [fresh] = await testDb.db
      .insert(schema.companies)
      .values({ cik: 2, ticker: "BBB" })
      .returning();
    expect(fresh!.id).toBe(1);
  });

  it("starts every test with empty tables", async () => {
    const rows = await testDb.db.select().from(schema.companies);
    expect(rows).toEqual([]);
  });
});

describe("integration run environment", () => {
  it("points the app's DATABASE_URL at the test database, so app modules never reach the real one", () => {
    expect(new URL(process.env.DATABASE_URL!).port).toBe("5433");
    expect(new URL(process.env.DATABASE_URL!).pathname).toBe("/investment_test");
  });
});

describe("connectTestDb safety", () => {
  const withEnv = (values: Record<string, string>, action: () => void) => {
    const saved = { ...process.env };
    Object.assign(process.env, values);
    try {
      action();
    } finally {
      process.env = saved;
    }
  };

  it("refuses a _test database on the production server", () => {
    withEnv(
      {
        DATABASE_URL: "postgres://app:localdev@localhost:5432/investment",
        TEST_DATABASE_URL: "postgres://app:localdev@localhost:5432/investment_test",
      },
      () => expect(() => connectTestDb()).toThrow(/production/i),
    );
  });

  it("refuses a TEST_DATABASE_URL that points at the production database", () => {
    withEnv(
      {
        DATABASE_URL: "postgres://app:localdev@localhost:5432/investment",
        TEST_DATABASE_URL: "postgres://app:localdev@localhost:5432/investment",
      },
      () => expect(() => connectTestDb()).toThrow(/production|_test/i),
    );
  });
});
