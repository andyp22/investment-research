import { describe, expect, it } from "vitest";
import { altmanZone, computeAltmanPrime, evaluateAltmanPrime } from "./altman";
import { makeRecord } from "./test-records";

/** Hand-computed: X1 0.2, X2 0.3, X3 0.1, X4 1.0, X5 0.8 gives Z' = 1.9266 (grey). */
const greyCompany = {
  totalAssets: 1000,
  currentAssets: 400,
  currentLiabilities: 200,
  retainedEarnings: 300,
  ebit: 100,
  totalEquity: 500,
  totalLiabilities: 500,
  revenue: 800,
};

describe("computeAltmanPrime", () => {
  it("matches the hand-computed grey-zone example", () => {
    const outcome = computeAltmanPrime(makeRecord(greyCompany));
    expect(outcome.computed).toBe(true);
    if (!outcome.computed) return;
    expect(outcome.result.zScore).toBeCloseTo(1.9266, 4);
    expect(outcome.result.zone).toBe("grey");
    expect(outcome.result.components.bookEquityToLiabilities).toBe(1);
  });

  it("matches a hand-computed safe-zone example", () => {
    const outcome = computeAltmanPrime(
      makeRecord({
        totalAssets: 1000,
        currentAssets: 500,
        currentLiabilities: 200,
        retainedEarnings: 600,
        ebit: 200,
        totalEquity: 700,
        totalLiabilities: 300,
        revenue: 1000,
      }),
    );
    expect(outcome.computed && outcome.result.zScore).toBeCloseTo(3.3227, 3);
    expect(outcome.computed && outcome.result.zone).toBe("safe");
  });

  it("matches a hand-computed distress example with negative terms", () => {
    const outcome = computeAltmanPrime(
      makeRecord({
        totalAssets: 1000,
        currentAssets: 100,
        currentLiabilities: 200,
        retainedEarnings: -300,
        ebit: -50,
        totalEquity: 100,
        totalLiabilities: 900,
        revenue: 500,
      }),
    );
    expect(outcome.computed && outcome.result.zScore).toBeCloseTo(0.0645, 3);
    expect(outcome.computed && outcome.result.zone).toBe("distress");
  });

  it("names the missing fields instead of guessing", () => {
    const outcome = computeAltmanPrime(
      makeRecord({ ...greyCompany, ebit: null }),
    );
    expect(outcome).toMatchObject({ computed: false, missingFields: ["ebit"] });
  });

  it("is not computable when total liabilities is zero", () => {
    const outcome = computeAltmanPrime(
      makeRecord({ ...greyCompany, totalLiabilities: 0 }),
    );
    expect(outcome.computed).toBe(false);
  });
});

describe("altmanZone", () => {
  it("uses the published cutoffs", () => {
    expect(altmanZone(1.22)).toBe("distress");
    expect(altmanZone(1.23)).toBe("grey");
    expect(altmanZone(2.9)).toBe("grey");
    expect(altmanZone(2.91)).toBe("safe");
  });
});

describe("evaluateAltmanPrime", () => {
  it("passes the grey zone by default and reports the zone", () => {
    const signal = evaluateAltmanPrime(makeRecord(greyCompany));
    expect(signal.status).toBe("pass");
    expect(signal.reason).toContain("grey");
    expect(signal.caveats).toEqual([]);
  });

  it("can be made stricter, so grey fails", () => {
    const signal = evaluateAltmanPrime(makeRecord(greyCompany), 2.9);
    expect(signal.status).toBe("fail");
  });

  it("fails the distress zone", () => {
    const signal = evaluateAltmanPrime(
      makeRecord({ ...greyCompany, retainedEarnings: -900, ebit: -200 }),
    );
    expect(signal.status).toBe("fail");
  });

  it("is not computable, never a pass, when an input is missing", () => {
    const signal = evaluateAltmanPrime(
      makeRecord({ ...greyCompany, revenue: null }),
    );
    expect(signal.status).toBe("not_computable");
    expect(signal.value).toBeNull();
  });

  it("carries a caveat when liabilities were derived, without changing the status", () => {
    const record = makeRecord(greyCompany);
    record.provenance.totalLiabilities = {
      tags: ["Assets", "StockholdersEquity"],
      filed: "2026-02-01",
      firstFiled: "2026-02-01",
      accn: "test",
      derived: true,
    };
    const signal = evaluateAltmanPrime(record);
    expect(signal.status).toBe("pass");
    expect(signal.caveats?.join(" ")).toContain("derived");
  });

  it("carries a caveat for negative retained earnings", () => {
    const signal = evaluateAltmanPrime(
      makeRecord({ ...greyCompany, retainedEarnings: -50 }),
    );
    expect(signal.caveats?.join(" ")).toContain(
      "Retained earnings is negative",
    );
  });
});
