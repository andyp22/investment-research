import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import type { SnapshotRow } from "./snapshot";
import { saveSnapshotRows } from "./snapshot-save-db";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});

beforeEach(async () => {
  await testDb.reset();
});

async function insertCompanies(count: number): Promise<number[]> {
  const inserted = await db
    .insert(schema.companies)
    .values(
      Array.from({ length: count }, (_unused, index) => ({
        cik: index + 1,
        ticker: `T${index + 1}`,
      })),
    )
    .returning({ id: schema.companies.id });
  return inserted.map((row) => row.id);
}

const row = (
  companyId: number,
  overrides: Partial<SnapshotRow> = {},
): SnapshotRow => ({
  companyId,
  asOfDate: "2026-12-01",
  methodologyVersion: "fundamentals-test",
  qualityScore: 50,
  valuationScore: null,
  momentumScore: null,
  riskScore: null,
  overallScore: 60,
  price: null,
  fairValueBear: null,
  fairValueBase: null,
  fairValueBull: null,
  detail: { kind: "test", rank: 1 },
  ...overrides,
});

const allSnapshots = () => db.select().from(schema.analysisSnapshots);

describe("saveSnapshotRows", () => {
  it("stores one row per company and returns the count", async () => {
    const ids = await insertCompanies(3);
    const saved = await saveSnapshotRows(
      db,
      ids.map((id) => row(id)),
    );
    expect(saved).toBe(3);
    const stored = await allSnapshots();
    expect(stored.map((each) => each.companyId).sort()).toEqual([...ids].sort());
  });

  it("round-trips scores, nulls and the detail JSON", async () => {
    const [id] = await insertCompanies(1);
    await saveSnapshotRows(db, [
      row(id!, {
        qualityScore: 77.5,
        overallScore: null,
        detail: { kind: "test", nested: { list: [1, 2, 3] } },
      }),
    ]);
    const [stored] = await allSnapshots();
    expect(stored).toMatchObject({
      qualityScore: 77.5,
      overallScore: null,
      valuationScore: null,
      asOfDate: "2026-12-01",
      methodologyVersion: "fundamentals-test",
      detail: { kind: "test", nested: { list: [1, 2, 3] } },
    });
  });

  it("accepts an empty list and writes nothing", async () => {
    await insertCompanies(1);
    expect(await saveSnapshotRows(db, [])).toBe(0);
    expect(await allSnapshots()).toEqual([]);
  });

  it("saves more rows than one chunk holds", async () => {
    const ids = await insertCompanies(250);
    const saved = await saveSnapshotRows(
      db,
      ids.map((id) => row(id)),
    );
    expect(saved).toBe(250);
    expect(await allSnapshots()).toHaveLength(250);
  });
});

describe("saveSnapshotRows: re-running a day", () => {
  it("overwrites the same company, date and version instead of adding a second row", async () => {
    const [id] = await insertCompanies(1);
    await saveSnapshotRows(db, [row(id!, { overallScore: 60, detail: { rank: 5 } })]);
    await saveSnapshotRows(db, [row(id!, { overallScore: 90, detail: { rank: 1 } })]);
    const stored = await allSnapshots();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ overallScore: 90, detail: { rank: 1 } });
  });

  it("overwrites a score with null when the new run has no score", async () => {
    const [id] = await insertCompanies(1);
    await saveSnapshotRows(db, [row(id!, { overallScore: 60 })]);
    await saveSnapshotRows(db, [row(id!, { overallScore: null })]);
    const [stored] = await allSnapshots();
    expect(stored!.overallScore).toBeNull();
  });

  it("refreshes created_at on an overwrite", async () => {
    const [id] = await insertCompanies(1);
    await saveSnapshotRows(db, [row(id!)]);
    const [first] = await allSnapshots();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await saveSnapshotRows(db, [row(id!)]);
    const [second] = await allSnapshots();
    expect(second!.createdAt.getTime()).toBeGreaterThan(first!.createdAt.getTime());
  });

  it("keeps history: another as-of date or another methodology version is a separate row", async () => {
    const [id] = await insertCompanies(1);
    await saveSnapshotRows(db, [
      row(id!),
      row(id!, { asOfDate: "2026-12-02" }),
      row(id!, { methodologyVersion: "fundamentals-next" }),
    ]);
    expect(await allSnapshots()).toHaveLength(3);
  });

  it("does not touch other companies' rows for the same day", async () => {
    const [first, second] = await insertCompanies(2);
    await saveSnapshotRows(db, [
      row(first!, { overallScore: 10 }),
      row(second!, { overallScore: 20 }),
    ]);
    await saveSnapshotRows(db, [row(first!, { overallScore: 11 })]);
    const stored = await db
      .select()
      .from(schema.analysisSnapshots)
      .where(and(eq(schema.analysisSnapshots.companyId, second!)));
    expect(stored[0]!.overallScore).toBe(20);
  });
});

describe("saveSnapshotRows: a failure part-way", () => {
  it("writes nothing when one row is invalid: a day's snapshot is all or nothing", async () => {
    // 150 rows, so 2 chunks of 100. The 120th row names a company that does not exist.
    // Every row's rank and candidate count describe the whole universe, so a half-written
    // day would look complete to a reader but not be.
    const ids = await insertCompanies(150);
    const rows = ids.map((id) => row(id));
    rows[119] = row(999_999);
    await expect(saveSnapshotRows(db, rows)).rejects.toThrow();
    expect(await allSnapshots()).toEqual([]);
  });
});
