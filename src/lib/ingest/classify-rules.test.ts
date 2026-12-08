import { describe, expect, it } from "vitest";
import { classify } from "./classify";

describe("classify: SIC boundaries", () => {
  it.each([
    ["5999", "industrial"],
    ["6000", "financial"],
    ["6499", "financial"],
    ["6500", "real_estate"],
    ["6599", "real_estate"],
    ["6600", "financial"],
    ["6769", "financial"],
    ["6770", "excluded"],
    ["6771", "financial"],
    ["6797", "financial"],
    ["6798", "real_estate"],
    ["6799", "financial"],
    ["7000", "industrial"],
    ["0100", "industrial"],
    ["3571", "industrial"],
  ])("SIC %s routes to %s", (sic, route) => {
    expect(classify({ sic })).toBe(route);
  });

  it("is unclassified with no SIC and no sector", () => {
    expect(classify({})).toBe("unclassified");
    expect(classify({ sic: null, gicsSector: null })).toBe("unclassified");
    expect(classify({ sic: "", gicsSector: "  " })).toBe("unclassified");
  });

  it("is unclassified for a SIC that is not a number", () => {
    expect(classify({ sic: "abc" })).toBe("unclassified");
  });
});

describe("classify: the GICS sector", () => {
  it.each([
    ["Financials", "financial"],
    ["financials", "financial"],
    ["  FINANCIALS  ", "financial"],
    ["Real Estate", "real_estate"],
    [" real estate ", "real_estate"],
  ])("sector %j routes to %s", (gicsSector, route) => {
    expect(classify({ gicsSector })).toBe(route);
  });

  it("beats the SIC code for those two sectors", () => {
    expect(classify({ gicsSector: "Financials", sic: "3571" })).toBe("financial");
    expect(classify({ gicsSector: "Real Estate", sic: "3571" })).toBe("real_estate");
    expect(classify({ gicsSector: "Financials", sic: "6770" })).toBe("financial");
  });

  it("is industrial for any other sector when there is no SIC", () => {
    expect(classify({ gicsSector: "Utilities" })).toBe("industrial");
    expect(classify({ gicsSector: "Utilities", sic: "" })).toBe("industrial");
  });

  it("does not match a sector by part of its name", () => {
    expect(classify({ gicsSector: "Financial Services" })).toBe("industrial");
  });

  it.each([
    ["Health Care", "6324"],
    ["Energy", "6792"],
    ["Industrials", "6798"],
    ["Industrials", "6770"],
  ])("beats a SIC 6xxx code: %s with SIC %s is industrial (issue 38)", (gicsSector, sic) => {
    expect(classify({ gicsSector, sic })).toBe("industrial");
  });

  it("is industrial even when the SIC is not a number", () => {
    expect(classify({ gicsSector: "Energy", sic: "abc" })).toBe("industrial");
  });
});
