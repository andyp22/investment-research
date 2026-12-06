import { describe, expect, it } from "vitest";
import type { RankingParameters } from "./ranking";
import {
  binLabel,
  countBy,
  legacyOverall,
  parseSnapshotArgs,
  resolution,
} from "./snapshot-report";

describe("parseSnapshotArgs", () => {
  const TODAY = "2026-12-06";

  it("defaults to today, sp500, fallback tags, and a dry run", () => {
    expect(parseSnapshotArgs([], TODAY)).toEqual({
      asOf: TODAY,
      universe: "sp500",
      tagPolicy: "fallback",
      write: false,
    });
  });

  it("reads a date and every option, in any order", () => {
    expect(parseSnapshotArgs(["--write", "--strict", "--universe=us-all", "2026-12-01"], TODAY)).toEqual({
      asOf: "2026-12-01",
      universe: "us-all",
      tagPolicy: "strict",
      write: true,
    });
  });

  // A wrongly typed date used to be ignored, and the run wrote TODAY's rows over today's snapshot.
  it.each(["2026-1-5", "20261205", "12/05/2026", "yesterday", "2026-12-05T00:00:00Z"])(
    "refuses %j as a date instead of falling back to today",
    (text) => {
      expect(() => parseSnapshotArgs([text, "--write"], TODAY)).toThrow(new RegExp(text.replace(/[/.]/g, "\\$&")));
    },
  );

  it.each(["2026-13-01", "2026-02-30", "2026-00-10", "2025-02-29"])("refuses %s, a date that does not exist", (text) => {
    expect(() => parseSnapshotArgs([text], TODAY)).toThrow(/date/i);
  });

  it("accepts a real leap day", () => {
    expect(parseSnapshotArgs(["2024-02-29"], TODAY).asOf).toBe("2024-02-29");
  });

  it("refuses two dates: one would be ignored", () => {
    expect(() => parseSnapshotArgs(["2026-12-01", "2026-12-02"], TODAY)).toThrow(/one date|two dates|more than one/i);
  });

  it("refuses an option it does not know, and an empty --universe", () => {
    expect(() => parseSnapshotArgs(["--wite"], TODAY)).toThrow(/--wite/);
    expect(() => parseSnapshotArgs(["--universe="], TODAY)).toThrow(/--universe/);
  });
});

describe("countBy", () => {
  it("counts, most frequent first", () => {
    const counts = countBy(["b", "a", "b", "c", "b", "a"]);
    expect(counts).toEqual({ b: 3, a: 2, c: 1 });
    expect(Object.keys(counts)).toEqual(["b", "a", "c"]);
  });

  it("gives an empty object for nothing", () => {
    expect(countBy([])).toEqual({});
  });
});

describe("binLabel", () => {
  it.each([
    [0, "00-09"],
    [9.99, "00-09"],
    [10, "10-19"],
    [55.5, "50-59"],
    [89.99, "80-89"],
    [90, "90-100"],
    [99.9, "90-100"],
    [100, "90-100"],
  ])("a score of %s is in bin %s", (score, label) => {
    expect(binLabel(score)).toBe(label);
  });
});

describe("resolution", () => {
  it("counts distinct scores, the top score, those at the top, and the largest tie", () => {
    expect(resolution("v", [50, 50, 50, 70, 70, 90])).toEqual({
      version: "v",
      candidates: 6,
      distinctScores: 3,
      topScore: 90,
      companiesAtTopScore: 1,
      largestTie: 3,
    });
  });

  it("treats scores that differ below 6 decimals as tied, and rounds the top to one decimal", () => {
    const result = resolution("v", [66.6666661, 66.6666664, 12]);
    expect(result.distinctScores).toBe(2);
    expect(result.largestTie).toBe(2);
    expect(result.topScore).toBe(66.7);
  });

  it("gives clean zeros for no scores, not -Infinity", () => {
    expect(resolution("v", [])).toEqual({
      version: "v",
      candidates: 0,
      distinctScores: 0,
      topScore: null,
      companiesAtTopScore: 0,
      largestTie: 0,
    });
  });
});

describe("legacyOverall (the fundamentals-1 score)", () => {
  const parameters: RankingParameters = {
    minPiotroskiComputable: 5,
    minImprovementComputable: 3,
    maxUncheckedGates: 2,
    requireLeverageGateChecked: true,
    qualityWeight: 0.5,
    improvementWeight: 0.5,
  };

  type Status = "pass" | "fail" | "not_computable";
  const entry = (options: {
    scored?: boolean;
    failedGates?: string[];
    uncheckedGates?: string[];
    passed?: number;
    computable?: number;
    trends?: Status[];
  }) =>
    ({
      result:
        options.scored === false
          ? { scored: false, reason: "NO_RECORDS" }
          : {
              scored: true,
              failedGates: options.failedGates ?? [],
              uncheckedGates: options.uncheckedGates ?? [],
              piotroski: { score: { passedCount: options.passed ?? 6, computableCount: options.computable ?? 8 } },
              improvement: (options.trends ?? ["pass", "pass", "fail", "pass"]).map((status) => ({ status })),
            },
    }) as never;

  it("is null for a company that was not scored", () => {
    expect(legacyOverall(entry({ scored: false }), parameters)).toBeNull();
  });

  it("averages the quality share and the share of passing trends, by the weights", () => {
    // quality 6/8 = 75; improvement 3 of 4 computable = 75
    expect(legacyOverall(entry({}), parameters)).toBe(75);
    // quality 4/8 = 50; improvement 1 of 2... use 3 computable: pass, fail, fail = 33.33
    const result = legacyOverall(entry({ passed: 4, trends: ["pass", "fail", "fail"] }), parameters)!;
    expect(result).toBeCloseTo((50 + 100 / 3) / 2, 10);
  });

  it("uses the weights it is given", () => {
    const weighted = { ...parameters, qualityWeight: 3, improvementWeight: 1 };
    // quality 100, improvement 0 -> (3*100 + 1*0) / 4
    expect(legacyOverall(entry({ passed: 8, trends: ["fail", "fail", "fail"] }), weighted)).toBe(75);
  });

  it("is null when any gate failed", () => {
    expect(legacyOverall(entry({ failedGates: ["current_ratio"] }), parameters)).toBeNull();
  });

  it("allows up to maxUncheckedGates unchecked gates and no more", () => {
    expect(legacyOverall(entry({ uncheckedGates: ["a", "b"] }), parameters)).not.toBeNull();
    expect(legacyOverall(entry({ uncheckedGates: ["a", "b", "c"] }), parameters)).toBeNull();
  });

  it("needs minPiotroskiComputable computable tests", () => {
    expect(legacyOverall(entry({ computable: 5, passed: 5 }), parameters)).not.toBeNull();
    expect(legacyOverall(entry({ computable: 4, passed: 4 }), parameters)).toBeNull();
  });

  it("needs minImprovementComputable computable trends, and ignores not_computable ones in the share", () => {
    expect(legacyOverall(entry({ trends: ["pass", "pass", "not_computable"] }), parameters)).toBeNull();
    expect(legacyOverall(entry({ trends: ["pass", "pass", "fail", "not_computable"] }), parameters)).not.toBeNull();
    // 2 of 3 computable pass: improvement 66.67; quality 75
    expect(legacyOverall(entry({ trends: ["pass", "pass", "fail", "not_computable"] }), parameters)).toBeCloseTo(
      (75 + 200 / 3) / 2,
      10,
    );
  });
});
