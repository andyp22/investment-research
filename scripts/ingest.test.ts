import { describe, expect, it } from "vitest";
import { classify } from "../src/lib/ingest/classify";
import { parseCsv, parseUniverseCsv } from "../src/lib/ingest/sp500-csv";

describe("classify", () => {
  it("routes banks, insurers and REITs away from industrial models", () => {
    expect(classify({ sic: "6021" })).toBe("financial");
    expect(classify({ sic: "6331" })).toBe("financial");
    expect(classify({ sic: "6798" })).toBe("real_estate");
    expect(classify({ sic: "3571" })).toBe("industrial");
  });
  it("prefers GICS sector when given", () => {
    expect(classify({ sic: "7389", gicsSector: "Financials" })).toBe(
      "financial",
    );
    expect(classify({ sic: "6512", gicsSector: "Real Estate" })).toBe(
      "real_estate",
    );
    expect(
      classify({ sic: "7372", gicsSector: "Information Technology" }),
    ).toBe("industrial");
  });
  it("excludes blank-check shells and handles missing codes", () => {
    expect(classify({ sic: "6770" })).toBe("excluded");
    expect(classify({})).toBe("unclassified");
    expect(classify({ gicsSector: "Energy" })).toBe("industrial");
  });
});

describe("parseCsv", () => {
  it("handles quoted commas, escaped quotes, CRLF and BOM", () => {
    const rows = parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n');
    expect(rows).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
    ]);
  });
});

describe("parseUniverseCsv", () => {
  const csv = [
    "Symbol,Security,GICS Sector,GICS Sub-Industry,Headquarters Location,Date added,CIK,Founded",
    'AAPL,Apple Inc.,Information Technology,Technology Hardware,"Cupertino, California",1982-11-30,0000320193,1977',
    'BRK.B,Berkshire Hathaway,Financials,Multi-Sector Holdings,"Omaha, Nebraska",2010-02-16,0001067983,1839',
    "NEWCO,New Co,Health Care,Biotech,Somewhere,2025-13,,",
    ",,,,,,,",
  ].join("\n");

  const entries = parseUniverseCsv(csv);
  it("parses rows, normalises tickers, and skips blanks", () => {
    expect(entries.map((entry) => entry.ticker)).toEqual(["AAPL", "BRK-B", "NEWCO"]);
    expect(entries[0]!.cik).toBe(320193);
    expect(entries[0]!.gicsSector).toBe("Information Technology");
    expect(entries[0]!.gicsSubIndustry).toBe("Technology Hardware");
    expect(entries[0]!.dateAdded).toBe("1982-11-30");
  });
  it("nulls out malformed dates and missing CIKs", () => {
    expect(entries[2]!.dateAdded).toBeNull();
    expect(entries[2]!.cik).toBeNull();
  });
  it("requires a ticker column", () => {
    expect(() => parseUniverseCsv("Name,Sector\nApple,Tech")).toThrow();
  });
  it("reads the snake_case headers that fetch-sp500.ts writes", () => {
    const snakeCaseCsv = [
      "symbol,security,gics_sector,gics_sub_industry,headquarters_location,date_added,cik,founded",
      'AAPL,Apple Inc.,Information Technology,Technology Hardware,"Cupertino, California",1982-11-30,0000320193,1977',
    ].join("\n");
    const [entry] = parseUniverseCsv(snakeCaseCsv);
    expect(entry!.gicsSector).toBe("Information Technology");
    expect(entry!.gicsSubIndustry).toBe("Technology Hardware");
    expect(entry!.dateAdded).toBe("1982-11-30");
    expect(entry!.cik).toBe(320193);
  });
});
