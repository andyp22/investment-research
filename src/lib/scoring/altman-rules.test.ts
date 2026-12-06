import { describe, expect, it } from "vitest";
import type { NumericField } from "../sec/types";
import {
  ALTMAN_PRIME_COEFFICIENTS,
  ALTMAN_PRIME_DISTRESS_BELOW,
  ALTMAN_PRIME_FIELDS,
  ALTMAN_PRIME_SAFE_ABOVE,
  altmanZone,
  computeAltmanPrime,
  evaluateAltmanPrime,
} from "./altman";
import { makeRecord } from "./test-records";

type Fields = Partial<Record<NumericField, number | null>>;

/** X1 0.2, X2 0.3, X3 0.1, X4 1.0, X5 0.8: Z' = 1.9266. */
const grey: Fields = {
  totalAssets: 1000,
  currentAssets: 400,
  currentLiabilities: 200,
  retainedEarnings: 300,
  ebit: 100,
  totalEquity: 500,
  totalLiabilities: 500,
  revenue: 800,
};

const zScoreOf = (overrides: Fields): number => {
  const outcome = computeAltmanPrime(makeRecord({ ...grey, ...overrides }));
  if (!outcome.computed) throw new Error("expected a computed Z'");
  return outcome.result.zScore;
};

describe("Altman Z' constants", () => {
  it("are the published 1983 coefficients and cutoffs", () => {
    expect(ALTMAN_PRIME_COEFFICIENTS).toEqual({
      workingCapitalToAssets: 0.717,
      retainedEarningsToAssets: 0.847,
      ebitToAssets: 3.107,
      bookEquityToLiabilities: 0.42,
      salesToAssets: 0.998,
    });
    expect(ALTMAN_PRIME_DISTRESS_BELOW).toBe(1.23);
    expect(ALTMAN_PRIME_SAFE_ABOVE).toBe(2.9);
  });

  it("lists the eight inputs the score needs", () => {
    expect([...ALTMAN_PRIME_FIELDS].sort()).toEqual(
      [
        "currentAssets",
        "currentLiabilities",
        "ebit",
        "retainedEarnings",
        "revenue",
        "totalAssets",
        "totalEquity",
        "totalLiabilities",
      ].sort(),
    );
  });
});

describe("computeAltmanPrime: each ratio gets its own coefficient", () => {
  // Raise one input so exactly one ratio moves by 0.1, and check Z' moves by 0.1 x that coefficient.
  const baseline = zScoreOf({});

  it("X1 working capital / assets: x 0.717", () => {
    expect(zScoreOf({ currentAssets: 500 }) - baseline).toBeCloseTo(0.1 * 0.717, 10);
  });

  it("X2 retained earnings / assets: x 0.847", () => {
    expect(zScoreOf({ retainedEarnings: 400 }) - baseline).toBeCloseTo(0.1 * 0.847, 10);
  });

  it("X3 EBIT / assets: x 3.107", () => {
    expect(zScoreOf({ ebit: 200 }) - baseline).toBeCloseTo(0.1 * 3.107, 10);
  });

  it("X4 book equity / liabilities: x 0.42", () => {
    expect(zScoreOf({ totalEquity: 550 }) - baseline).toBeCloseTo(0.1 * 0.42, 10);
  });

  it("X5 revenue / assets: x 0.998", () => {
    expect(zScoreOf({ revenue: 900 }) - baseline).toBeCloseTo(0.1 * 0.998, 10);
  });

  it("all five ratios at 1 give the sum of the coefficients, 6.089", () => {
    const outcome = computeAltmanPrime(
      makeRecord({
        totalAssets: 100,
        currentAssets: 150,
        currentLiabilities: 50,
        retainedEarnings: 100,
        ebit: 100,
        totalEquity: 50,
        totalLiabilities: 50,
        revenue: 100,
      }),
    );
    expect(outcome.computed && outcome.result.zScore).toBeCloseTo(6.089, 10);
  });

  it("reports every component", () => {
    const outcome = computeAltmanPrime(makeRecord(grey));
    expect(outcome.computed && outcome.result.components).toEqual({
      workingCapitalToAssets: 0.2,
      retainedEarningsToAssets: 0.3,
      ebitToAssets: 0.1,
      bookEquityToLiabilities: 1,
      salesToAssets: 0.8,
    });
  });

  it("working capital can be negative", () => {
    const outcome = computeAltmanPrime(
      makeRecord({ ...grey, currentAssets: 100, currentLiabilities: 300 }),
    );
    expect(outcome.computed && outcome.result.components.workingCapitalToAssets).toBeCloseTo(-0.2, 10);
  });

  it("negative equity gives a negative X4 instead of failing", () => {
    const outcome = computeAltmanPrime(
      makeRecord({ ...grey, totalEquity: -100, totalLiabilities: 1100 }),
    );
    expect(outcome.computed && outcome.result.components.bookEquityToLiabilities).toBeLessThan(0);
  });

  it("a zero in a numerator is a real zero, not a missing value", () => {
    const outcome = computeAltmanPrime(makeRecord({ ...grey, ebit: 0, retainedEarnings: 0 }));
    expect(outcome.computed).toBe(true);
  });
});

describe("computeAltmanPrime: not computable", () => {
  it.each(ALTMAN_PRIME_FIELDS)("names %s when it alone is missing", (field) => {
    const outcome = computeAltmanPrime(makeRecord({ ...grey, [field]: null }));
    expect(outcome).toMatchObject({
      computed: false,
      missingFields: [field],
    });
    expect(!outcome.computed && outcome.reason).toContain(field);
  });

  it("lists every missing field at once", () => {
    const outcome = computeAltmanPrime(makeRecord({ totalAssets: 1000 }));
    expect(!outcome.computed && outcome.missingFields).toHaveLength(7);
  });

  it.each([0, -1])("is not computable when total assets is %i", (totalAssets) => {
    const outcome = computeAltmanPrime(makeRecord({ ...grey, totalAssets }));
    expect(outcome).toMatchObject({ computed: false, missingFields: [] });
  });

  it.each([0, -1])("is not computable when total liabilities is %i", (totalLiabilities) => {
    const outcome = computeAltmanPrime(makeRecord({ ...grey, totalLiabilities }));
    expect(outcome).toMatchObject({ computed: false, missingFields: [] });
  });

  it("never produces Infinity or NaN", () => {
    for (const bad of [{ totalAssets: 0 }, { totalLiabilities: 0 }]) {
      const outcome = computeAltmanPrime(makeRecord({ ...grey, ...bad }));
      expect(outcome.computed).toBe(false);
    }
  });

  it("does not change the record", () => {
    const record = makeRecord(grey);
    const snapshot = JSON.stringify(record);
    computeAltmanPrime(record);
    expect(JSON.stringify(record)).toBe(snapshot);
  });
});

describe("altmanZone: edges", () => {
  it("below 1.23 is distress, 1.23 and 2.9 are grey, above 2.9 is safe", () => {
    expect(altmanZone(1.2299999)).toBe("distress");
    expect(altmanZone(1.23)).toBe("grey");
    expect(altmanZone(2.9)).toBe("grey");
    expect(altmanZone(2.9000001)).toBe("safe");
  });

  it("handles negative scores and large scores", () => {
    expect(altmanZone(-5)).toBe("distress");
    expect(altmanZone(0)).toBe("distress");
    expect(altmanZone(50)).toBe("safe");
  });
});

describe("evaluateAltmanPrime", () => {
  it("passes at exactly the minimum and fails just below it", () => {
    const score = zScoreOf({});
    expect(evaluateAltmanPrime(makeRecord(grey), score).status).toBe("pass");
    expect(evaluateAltmanPrime(makeRecord(grey), score + 1e-9).status).toBe("fail");
  });

  it("the default minimum is the distress cutoff", () => {
    const signal = evaluateAltmanPrime(makeRecord(grey));
    expect(signal.rule).toContain(String(ALTMAN_PRIME_DISTRESS_BELOW));
  });

  it("reports the score as the value, the zone in the reason, and its name and fields", () => {
    const signal = evaluateAltmanPrime(makeRecord(grey));
    expect(signal.name).toBe("altman_z_prime");
    expect(signal.value).toBeCloseTo(1.9266, 4);
    expect(signal.reason).toContain("1.93");
    expect(signal.reason).toContain("grey");
    expect(signal.fieldsUsed).toEqual(ALTMAN_PRIME_FIELDS);
  });

  it("explains a missing input, with no value and no caveats", () => {
    const signal = evaluateAltmanPrime(makeRecord({ ...grey, ebit: null }));
    expect(signal.status).toBe("not_computable");
    expect(signal.value).toBeNull();
    expect(signal.reason).toContain("ebit");
    expect(signal.caveats).toBeUndefined();
  });

  it("gives no caveats for a clean record", () => {
    expect(evaluateAltmanPrime(makeRecord(grey)).caveats).toEqual([]);
  });

  it("zero retained earnings is not 'negative'", () => {
    const signal = evaluateAltmanPrime(makeRecord({ ...grey, retainedEarnings: 0 }));
    expect(signal.caveats).toEqual([]);
  });

  it("lists both caveats when both apply, and a record whose liabilities were reported has no derived caveat", () => {
    const record = makeRecord({ ...grey, retainedEarnings: -10 });
    record.provenance.totalLiabilities = {
      tags: ["Liabilities"],
      filed: "2026-02-01",
      firstFiled: "2026-02-01",
      accn: "test",
      derived: false,
    };
    expect(evaluateAltmanPrime(record).caveats).toHaveLength(1);
    record.provenance.totalLiabilities.derived = true;
    expect(evaluateAltmanPrime(record).caveats).toHaveLength(2);
  });

  it("caveats never change the status", () => {
    const record = makeRecord({ ...grey, retainedEarnings: -10 });
    const withCaveat = evaluateAltmanPrime(record, 0);
    expect(withCaveat.caveats?.length).toBeGreaterThan(0);
    expect(withCaveat.status).toBe("pass");
  });
});
