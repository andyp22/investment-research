import { describe, expect, it } from "vitest";
import {
  CONCEPTS,
  DEBT,
  DEFAULT_UNIT,
  GROSS_PROFIT_COST_TAGS,
  UNIT_FOR,
  type Candidate,
} from "./concepts";
import { factsToRows, TRACKED_TAGS } from "./rows";
import { NUMERIC_FIELDS, type CompanyFacts, type NumericField } from "./types";

/**
 * Checks that the tag tables agree with each other and with how rows.ts reads them. rows.ts builds one
 * table keyed by tag, so a tag listed twice would silently take the kind and unit of the last entry.
 */

const conceptFields = Object.keys(CONCEPTS) as Array<keyof typeof CONCEPTS>;

interface Listed {
  group: string;
  candidate: Candidate;
  expectedUnit: string;
}

const everyListed: Listed[] = [
  ...conceptFields.flatMap((field) =>
    CONCEPTS[field].map((candidate) => ({
      group: field,
      candidate,
      expectedUnit: UNIT_FOR[field] ?? DEFAULT_UNIT,
    })),
  ),
  ...GROSS_PROFIT_COST_TAGS.map((candidate) => ({
    group: "grossProfitCost",
    candidate,
    expectedUnit: DEFAULT_UNIT,
  })),
  ...Object.entries(DEBT).flatMap(([group, list]) =>
    list.map((candidate) => ({ group: `debt.${group}`, candidate, expectedUnit: DEFAULT_UNIT })),
  ),
];

describe("CONCEPTS: coverage", () => {
  it("has an entry for every numeric field except totalDebt, and no other key", () => {
    const expected = NUMERIC_FIELDS.filter((field) => field !== "totalDebt").sort();
    expect([...conceptFields].sort()).toEqual(expected);
  });

  it("has at least one candidate tag for every field", () => {
    for (const field of conceptFields) expect(CONCEPTS[field].length, field).toBeGreaterThan(0);
  });

  it("builds totalDebt from the DEBT groups, every group with at least one tag", () => {
    expect(Object.keys(DEBT).sort()).toEqual(
      ["commercialPaper", "currentPortion", "currentTotal", "floor", "longTermNoncurrent", "longTermTotal", "seniorNotesFallback", "shortTermBorrowings"].sort(),
    );
    for (const [group, list] of Object.entries(DEBT)) expect(list.length, group).toBeGreaterThan(0);
  });

  it("has cost tags for the derived gross profit", () => {
    expect(GROSS_PROFIT_COST_TAGS.length).toBeGreaterThan(0);
  });
});

describe("CONCEPTS: no tag is listed twice", () => {
  it("never repeats a tag inside one field", () => {
    for (const field of conceptFields) {
      const tags = CONCEPTS[field].map((candidate) => candidate.tag);
      expect(new Set(tags).size, field).toBe(tags.length);
    }
  });

  it("never lists a tag under two fields, the cost tags, or the debt groups", () => {
    const where = new Map<string, string[]>();
    for (const { group, candidate } of everyListed) {
      where.set(candidate.tag, [...(where.get(candidate.tag) ?? []), group]);
    }
    const repeated = [...where].filter(([, groups]) => groups.length > 1);
    expect(repeated).toEqual([]);
  });

  it("gives rows.ts exactly one tracked tag per listed tag", () => {
    expect(new Set(TRACKED_TAGS).size).toBe(TRACKED_TAGS.length);
    expect([...TRACKED_TAGS].sort()).toEqual(everyListed.map(({ candidate }) => candidate.tag).sort());
  });
});

describe("CONCEPTS: the tags themselves", () => {
  it("are written like us-gaap element names: letters and digits, starting with a capital", () => {
    for (const { group, candidate } of everyListed) {
      expect(candidate.tag, `${group}: ${candidate.tag}`).toMatch(/^[A-Z][A-Za-z0-9]+$/);
    }
  });

  it("use only the two period kinds", () => {
    for (const { candidate } of everyListed) expect(["duration", "instant"]).toContain(candidate.kind);
  });
});

describe("CONCEPTS: period kinds", () => {
  const balanceSheet: Array<keyof typeof CONCEPTS> = [
    "totalAssets",
    "totalEquity",
    "totalLiabilities",
    "retainedEarnings",
    "cash",
    "currentAssets",
    "currentLiabilities",
    "accountsReceivable",
  ];
  const flow: Array<keyof typeof CONCEPTS> = [
    "revenue",
    "grossProfit",
    "ebit",
    "ebt",
    "netIncome",
    "incomeTaxExpense",
    "interestExpense",
    "capex",
    "depreciation",
    "operatingCashFlow",
    "dividendsPaid",
  ];

  it("reads balance-sheet fields as instants", () => {
    for (const field of balanceSheet) {
      expect(CONCEPTS[field].every((candidate) => candidate.kind === "instant"), field).toBe(true);
    }
  });

  it("reads income-statement and cash-flow fields as durations", () => {
    for (const field of flow) {
      expect(CONCEPTS[field].every((candidate) => candidate.kind === "duration"), field).toBe(true);
    }
  });

  it("covers every concept field in one of those two lists, or the share count", () => {
    const covered = new Set<string>([...balanceSheet, ...flow, "sharesOutstanding"]);
    expect([...covered].sort()).toEqual([...conceptFields].sort());
  });

  it("reads the share count at the balance-sheet date first, and uses weighted averages only as a fallback", () => {
    const [first, ...fallbacks] = CONCEPTS.sharesOutstanding;
    expect(first!.kind).toBe("instant");
    expect(fallbacks.length).toBeGreaterThan(0);
    expect(fallbacks.every((candidate) => candidate.kind === "duration")).toBe(true);
  });

  it("reads every debt tag as an instant, and every cost tag as a duration", () => {
    for (const list of Object.values(DEBT)) expect(list.every((candidate) => candidate.kind === "instant")).toBe(true);
    expect(GROSS_PROFIT_COST_TAGS.every((candidate) => candidate.kind === "duration")).toBe(true);
  });
});

describe("UNIT_FOR", () => {
  it("names only real fields, and only the share count is not in dollars", () => {
    for (const field of Object.keys(UNIT_FOR)) expect(NUMERIC_FIELDS).toContain(field as NumericField);
    expect(UNIT_FOR).toEqual({ sharesOutstanding: "shares" });
    expect(DEFAULT_UNIT).toBe("USD");
  });
});

describe("concepts and rows.ts agree", () => {
  const SOMETIME = { end: "2020-12-31", accn: "acc-1", form: "10-K", filed: "2021-02-01", val: 7 };
  const annualFact = (kind: Candidate["kind"]) =>
    kind === "duration" ? { ...SOMETIME, start: "2020-01-01" } : { ...SOMETIME };

  const factsFor = (listed: Listed, unit: string): CompanyFacts => ({
    cik: 1,
    entityName: "Test",
    facts: { "us-gaap": { [listed.candidate.tag]: { units: { [unit]: [annualFact(listed.candidate.kind)] } } } },
  });
  const otherUnit = (unit: string) => (unit === "USD" ? "shares" : "USD");

  it.each(everyListed.map((listed) => [`${listed.group} / ${listed.candidate.tag}`, listed] as const))(
    "stores %s once, in its own unit, and ignores it in the other unit",
    (_label, listed) => {
      const stored = factsToRows(factsFor(listed, listed.expectedUnit));
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ tag: listed.candidate.tag, unit: listed.expectedUnit, value: 7 });
      expect(factsToRows(factsFor(listed, otherUnit(listed.expectedUnit)))).toEqual([]);
    },
  );

  it("ignores a duration fact for an instant tag and an instant fact for a duration tag", () => {
    for (const listed of everyListed) {
      const wrongKind: Candidate["kind"] = listed.candidate.kind === "duration" ? "instant" : "duration";
      const facts: CompanyFacts = {
        cik: 1,
        entityName: "Test",
        facts: {
          "us-gaap": {
            [listed.candidate.tag]: { units: { [listed.expectedUnit]: [annualFact(wrongKind)] } },
          },
        },
      };
      expect(factsToRows(facts), listed.candidate.tag).toEqual([]);
    }
  });
});
