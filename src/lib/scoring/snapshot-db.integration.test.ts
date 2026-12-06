import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema";
import { connectTestDb } from "../db/test-db";
import { appleLikeFacts, dur, inst, makeFacts, usd } from "../sec/fixtures";
import { factsToRows } from "../sec/rows";
import type { CompanyFacts } from "../sec/types";
import { FUNDAMENTALS_METHODOLOGY_VERSION } from "./ranking";
import { buildFundamentalsSnapshots, saveSnapshots } from "./snapshot-db";

const testDb = connectTestDb();
const { db } = testDb;

afterAll(async () => {
  await testDb.close();
});

beforeEach(async () => {
  await testDb.reset();
});

async function addMember(
  cik: number,
  ticker: string,
  options: { universe?: string; removedOn?: string | null; route?: string } = {},
): Promise<number> {
  const [company] = await db
    .insert(schema.companies)
    .values({
      cik,
      ticker,
      gicsSector: "Utilities",
      scoringRoute: (options.route ?? "industrial") as "industrial",
    })
    .returning({ id: schema.companies.id });
  await db.insert(schema.universeMembers).values({
    universe: options.universe ?? "sp500",
    companyId: company!.id,
    removedOn: options.removedOn ?? null,
  });
  return company!.id;
}

async function addFacts(companyId: number, facts: CompanyFacts) {
  await db
    .insert(schema.secFacts)
    .values(factsToRows(facts).map((row) => ({ ...row, companyId })));
}

const oneYear = (end: string, filed: string, scale = 1): CompanyFacts =>
  makeFacts({
    Revenues: usd(dur(end, 1000 * scale, filed)),
    NetIncomeLoss: usd(dur(end, 70 * scale, filed)),
    Assets: usd(inst(end, 1000 * scale, filed)),
  });

describe("buildFundamentalsSnapshots", () => {
  it("builds one row per current member of the universe, ordered by ticker", async () => {
    await addMember(1, "CCC");
    await addMember(2, "AAA");
    await addMember(3, "BBB");
    const built = await buildFundamentalsSnapshots({ asOf: "2026-12-01" });
    expect(built.entries.map((entry) => entry.ticker)).toEqual([
      "AAA",
      "BBB",
      "CCC",
    ]);
    expect(built.rows).toHaveLength(3);
    for (const row of built.rows) {
      expect(row.asOfDate).toBe("2026-12-01");
      expect(row.methodologyVersion).toBe(FUNDAMENTALS_METHODOLOGY_VERSION);
    }
  });

  it("writes a row for a member with no facts at all, with null scores", async () => {
    await addMember(1, "NOFACTS");
    const built = await buildFundamentalsSnapshots({ asOf: "2026-12-01" });
    expect(built.rows).toHaveLength(1);
    expect(built.rows[0]!.overallScore).toBeNull();
    expect(built.entries[0]!.result).toMatchObject({
      scored: false,
      reason: "NO_RECORDS",
    });
  });

  it("leaves out removed members and members of another universe", async () => {
    await addMember(1, "KEEP");
    await addMember(2, "GONE", { removedOn: "2026-01-01" });
    await addMember(3, "OTHER", { universe: "us-all" });
    const built = await buildFundamentalsSnapshots({ asOf: "2026-12-01" });
    expect(built.entries.map((entry) => entry.ticker)).toEqual(["KEEP"]);
    const other = await buildFundamentalsSnapshots({
      asOf: "2026-12-01",
      universe: "us-all",
    });
    expect(other.entries.map((entry) => entry.ticker)).toEqual(["OTHER"]);
  });

  it("uses only facts filed on or before the as-of date", async () => {
    const id = await addMember(1, "AAA");
    await addFacts(id, oneYear("2024-12-31", "2025-02-01"));
    const asOf = "2025-06-30";
    const before = await buildFundamentalsSnapshots({ asOf });
    // A later year and a restatement of 2024, both filed after the as-of date.
    await addFacts(id, oneYear("2025-12-31", "2026-02-01", 5));
    await addFacts(
      id,
      makeFacts({ Revenues: usd(dur("2024-12-31", 1, "2025-09-01")) }),
    );
    const after = await buildFundamentalsSnapshots({ asOf });
    expect(after.rows).toEqual(before.rows);
  });

  it("does change when the as-of date moves past the later filing (so the test above can fail)", async () => {
    const id = await addMember(1, "AAA");
    await addFacts(id, oneYear("2024-12-31", "2025-02-01"));
    await addFacts(id, oneYear("2025-12-31", "2026-02-01", 5));
    const early = await buildFundamentalsSnapshots({ asOf: "2025-06-30" });
    const late = await buildFundamentalsSnapshots({ asOf: "2026-02-01" });
    const newestEnd = (built: typeof early) =>
      (built.entries[0]!.result as { newestPeriodEnd?: string })
        .newestPeriodEnd;
    expect(newestEnd(early)).toBe("2024-12-31");
    expect(newestEnd(late)).toBe("2025-12-31");
  });
});

describe("buildFundamentalsSnapshots: tag policy", () => {
  // In appleLikeFacts the FY2018 revenue sits under an older tag. "fallback" reads it, "strict" leaves
  // it null, so the 3-year revenue trend can be computed only under "fallback".
  const revenueTrendStatus = async (tagPolicy: "strict" | "fallback") => {
    const built = await buildFundamentalsSnapshots({
      asOf: "2021-03-01",
      tagPolicy,
    });
    const result = built.entries[0]!.result as unknown as {
      improvement: Array<{ name: string; status: string }>;
    };
    return result.improvement.find((signal) => signal.name === "revenue_growth")!
      .status;
  };

  it("passes the tag policy through to the extraction", async () => {
    const id = await addMember(1, "AAA");
    await addFacts(id, appleLikeFacts());
    expect(await revenueTrendStatus("fallback")).not.toBe("not_computable");
    expect(await revenueTrendStatus("strict")).toBe("not_computable");
  });

  it("defaults to fallback and records the policy in each row", async () => {
    const id = await addMember(1, "AAA");
    await addFacts(id, appleLikeFacts());
    const built = await buildFundamentalsSnapshots({ asOf: "2021-03-01" });
    expect((built.rows[0]!.detail as { tagPolicy: string }).tagPolicy).toBe(
      "fallback",
    );
    const result = built.entries[0]!.result as unknown as {
      improvement: Array<{ name: string; status: string }>;
    };
    expect(
      result.improvement.find((signal) => signal.name === "revenue_growth")!
        .status,
    ).not.toBe("not_computable");
  });
});

describe("buildFundamentalsSnapshots then saveSnapshots", () => {
  it("stores the whole built day, and a second run overwrites it rather than duplicating", async () => {
    const first = await addMember(1, "AAA");
    await addMember(2, "BBB");
    await addFacts(first, oneYear("2024-12-31", "2025-02-01"));
    const built = await buildFundamentalsSnapshots({ asOf: "2026-12-01" });
    expect(await saveSnapshots(built.rows)).toBe(2);
    expect(await saveSnapshots(built.rows)).toBe(2);
    const stored = await db.select().from(schema.analysisSnapshots);
    expect(stored).toHaveLength(2);
    expect(stored.map((row) => row.companyId).sort()).toEqual(
      built.rows.map((row) => row.companyId).sort(),
    );
  });
});
