import { describe, expect, it } from "vitest";
import type { AnnualRecord } from "../sec/types";
import { DEFAULT_RANKING_PARAMETERS, FUNDAMENTALS_METHODOLOGY_VERSION } from "./ranking";
import { DEFAULT_SAFETY_THRESHOLDS } from "./safety-gates";
import {
  buildSnapshotsFromMembers,
  type SnapshotMember,
} from "./snapshot-build";
import type { SnapshotParameters } from "./snapshot";
import { makeRecord } from "./test-records";

const parameters: SnapshotParameters = {
  ranking: DEFAULT_RANKING_PARAMETERS,
  thresholds: DEFAULT_SAFETY_THRESHOLDS,
  trendWindowYears: 3,
  minimumPeers: 3,
};

const baseFields = {
  revenue: 1000,
  grossProfit: 300,
  ebit: 100,
  netIncome: 70,
  totalAssets: 1000,
  totalEquity: 430,
  totalLiabilities: 570,
  retainedEarnings: 250,
  currentAssets: 320,
  currentLiabilities: 200,
  totalDebt: 300,
  operatingCashFlow: 95,
  interestExpense: 10,
};

const YEARS = ["2023-12-31", "2024-12-31", "2025-12-31"];

/** Three identical years: nothing improves, nothing worsens. */
const flatSeries = (): AnnualRecord[] =>
  YEARS.map((year) => makeRecord(baseFields, true, year));

/** Margins, returns and leverage all improve every year. */
const improvingSeries = (): AnnualRecord[] =>
  YEARS.map((year, index) =>
    makeRecord(
      {
        ...baseFields,
        revenue: 900 + index * 100,
        grossProfit: 270 + index * 45,
        ebit: 90 + index * 25,
        netIncome: 60 + index * 20,
        totalEquity: 400 + index * 35,
        totalLiabilities: 600 - index * 35,
        retainedEarnings: 200 + index * 60,
        totalDebt: 320 - index * 35,
        operatingCashFlow: 80 + index * 25,
      },
      true,
      year,
    ),
  );

let nextId = 1;
const member = (
  ticker: string,
  overrides: Partial<SnapshotMember> = {},
): SnapshotMember => ({
  id: nextId++,
  ticker,
  route: "industrial",
  sector: "Utilities",
  ...overrides,
});

const options = {
  asOf: "2026-11-28",
  universe: "sp500",
  tagPolicy: "fallback",
  parameters,
};

/** Four utilities (one improving, three flat) and one bank that this methodology cannot score. */
function scenario() {
  nextId = 1;
  const members = [
    member("AAA"),
    member("BBB"),
    member("CCC"),
    member("DDD"),
    member("BANK", { route: "financial", sector: "Financials" }),
  ];
  const records = new Map<number, AnnualRecord[]>([
    [members[0]!.id, improvingSeries()],
    [members[1]!.id, flatSeries()],
    [members[2]!.id, flatSeries()],
    [members[3]!.id, flatSeries()],
    [members[4]!.id, flatSeries()],
  ]);
  return { members, records };
}

describe("buildSnapshotsFromMembers: one row per member", () => {
  it("writes a row and an entry for every member, in the order given", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    expect(built.rows.map((row) => row.companyId)).toEqual(
      members.map((each) => each.id),
    );
    expect(built.entries.map((entry) => entry.ticker)).toEqual([
      "AAA",
      "BBB",
      "CCC",
      "DDD",
      "BANK",
    ]);
  });

  it("still writes a row for a company with no records at all", () => {
    nextId = 1;
    const members = [member("EMPTY")];
    const built = buildSnapshotsFromMembers(
      members,
      new Map([[members[0]!.id, []]]),
      options,
    );
    expect(built.rows).toHaveLength(1);
    expect(built.rows[0]!.overallScore).toBeNull();
    expect(
      (built.rows[0]!.detail as { result: { reason: string } }).result.reason,
    ).toBe("NO_RECORDS");
  });

  it("gives an empty member list an empty result", () => {
    const built = buildSnapshotsFromMembers([], new Map(), options);
    expect(built.rows).toEqual([]);
    expect(built.entries).toEqual([]);
    expect(built.candidateCount).toBe(0);
  });

  it("stamps every row with the as-of date, version, universe and tag policy", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    for (const row of built.rows) {
      expect(row.asOfDate).toBe("2026-11-28");
      expect(row.methodologyVersion).toBe(FUNDAMENTALS_METHODOLOGY_VERSION);
      expect(row.detail).toMatchObject({
        asOf: "2026-11-28",
        universe: "sp500",
        tagPolicy: "fallback",
        methodologyVersion: FUNDAMENTALS_METHODOLOGY_VERSION,
      });
    }
  });

  it("stores the parameters it was given", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    expect(built.parameters).toEqual(parameters);
    expect((built.rows[0]!.detail as { parameters: unknown }).parameters).toEqual(
      parameters,
    );
  });
});

describe("buildSnapshotsFromMembers: companies that are not scored", () => {
  it("gives a bank null scores, no rank, and the reason", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    const bankRow = built.rows[4]!;
    expect(bankRow.qualityScore).toBeNull();
    expect(bankRow.overallScore).toBeNull();
    expect(bankRow.detail).toMatchObject({
      rank: null,
      result: { scored: false, reason: "NOT_INDUSTRIAL" },
    });
    expect(built.entries[4]!.rank).toBeNull();
  });
});

describe("buildSnapshotsFromMembers: ranking", () => {
  it("ranks the improving company above flat ones, and gives every ranked row a rank", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    const rankOf = (ticker: string) =>
      built.entries.find((entry) => entry.ticker === ticker)!.rank;
    expect(rankOf("AAA")).toBe(1);
    for (const flat of ["BBB", "CCC", "DDD"]) {
      expect(rankOf(flat)).toBeGreaterThan(1);
    }
    expect(rankOf("BANK")).toBeNull();
  });

  it("flat companies with equal scores share a rank", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    const flatRanks = ["BBB", "CCC", "DDD"].map(
      (ticker) => built.entries.find((entry) => entry.ticker === ticker)!.rank,
    );
    expect(new Set(flatRanks).size).toBe(1);
  });

  it("writes the same rank into the entry and into the row detail", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    built.entries.forEach((entry, index) => {
      expect((built.rows[index]!.detail as { rank: number | null }).rank).toBe(
        entry.rank,
      );
    });
  });

  it("counts candidates once and writes that count into every row", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    const expected = built.entries.filter((entry) => entry.score.candidate).length;
    expect(expected).toBeGreaterThan(0);
    expect(built.candidateCount).toBe(expected);
    for (const row of built.rows) {
      expect((row.detail as { candidateCount: number }).candidateCount).toBe(
        expected,
      );
    }
  });
});

describe("buildSnapshotsFromMembers: sectors", () => {
  it("does not borrow peers from another sector", () => {
    // The improving company is alone in its sector: 1 peer is below the minimum of 3,
    // so it has no sector percentile and is not a candidate, however good it looks.
    nextId = 1;
    const loner = member("LONE", { sector: "Energy" });
    const crowd = ["C1", "C2", "C3", "C4"].map((ticker) => member(ticker));
    const records = new Map<number, AnnualRecord[]>([
      [loner.id, improvingSeries()],
      ...crowd.map((each) => [each.id, flatSeries()] as const),
    ]);
    const built = buildSnapshotsFromMembers([loner, ...crowd], records, options);
    const lone = built.entries[0]!;
    expect(lone.score.candidate).toBe(false);
    expect(lone.rank).toBeNull();
  });

  it("does not count companies that were not scored as peers", () => {
    // Four financials share the improving company's sector but are never scored,
    // so they must not push its sector over the minimum of 3 peers.
    nextId = 1;
    const target = member("TGT", { sector: "Financials" });
    const banks = ["B1", "B2", "B3", "B4"].map((ticker) =>
      member(ticker, { route: "financial", sector: "Financials" }),
    );
    const records = new Map<number, AnnualRecord[]>([
      [target.id, improvingSeries()],
      ...banks.map((each) => [each.id, flatSeries()] as const),
    ]);
    const built = buildSnapshotsFromMembers([target, ...banks], records, options);
    expect(built.entries[0]!.score.candidate).toBe(false);
  });
});

describe("buildSnapshotsFromMembers: parameters reach the scorers", () => {
  const gateStatus = (
    entry: { result: { scored: boolean } },
    name: string,
  ): string | undefined =>
    (
      entry.result as unknown as {
        gates: Array<{ name: string; status: string }>;
      }
    ).gates.find((gate) => gate.name === name)?.status;

  it("judges a sector against its peers only when it has the minimum number of scored companies", () => {
    nextId = 1;
    const crowd = ["C1", "C2", "C3"].map((ticker) =>
      member(ticker, { sector: "Utilities" }),
    );
    const pair = ["P1", "P2"].map((ticker) =>
      member(ticker, { sector: "Energy" }),
    );
    const all = [...crowd, ...pair];
    const records = new Map<number, AnnualRecord[]>(
      all.map((each) => [each.id, flatSeries()] as const),
    );
    const built = buildSnapshotsFromMembers(all, records, options);
    const status = (ticker: string) =>
      gateStatus(
        built.entries.find((entry) => entry.ticker === ticker)!,
        "current_ratio_vs_peers",
      );
    // 3 peers meets the minimum of 3. 2 peers does not, so that gate cannot be checked.
    expect(status("C1")).toBe("pass");
    expect(status("P1")).toBe("not_computable");
  });

  it("uses the trend window it was given", () => {
    const { members, records } = scenario();
    const ruleOf = (windowYears: number) => {
      const built = buildSnapshotsFromMembers(members, records, {
        ...options,
        parameters: { ...parameters, trendWindowYears: windowYears },
      });
      const result = built.entries[0]!.result as unknown as {
        improvement: Array<{ name: string; rule: string }>;
      };
      return result.improvement.find((signal) => signal.name === "revenue_growth")!
        .rule;
    };
    expect(ruleOf(2)).toContain("1 year(s) earlier");
    expect(ruleOf(3)).toContain("2 year(s) earlier");
  });
});

describe("buildSnapshotsFromMembers: inputs and errors", () => {
  it("throws a clear error when a member has no entry in the records map", () => {
    nextId = 1;
    const lost = member("LOST");
    expect(() =>
      buildSnapshotsFromMembers([lost], new Map(), options),
    ).toThrow(/LOST/);
  });

  it("is deterministic and leaves its inputs untouched", () => {
    const { members, records } = scenario();
    const before = JSON.stringify([members, [...records.entries()]]);
    const first = buildSnapshotsFromMembers(members, records, options);
    const second = buildSnapshotsFromMembers(members, records, options);
    expect(JSON.stringify([members, [...records.entries()]])).toBe(before);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("produces rows that survive a JSON round trip (they go into a jsonb column)", () => {
    const { members, records } = scenario();
    const built = buildSnapshotsFromMembers(members, records, options);
    for (const row of built.rows) {
      expect(JSON.parse(JSON.stringify(row.detail))).toEqual(row.detail);
    }
  });
});
