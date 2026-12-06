import { describe, expect, it } from "vitest";
import { parsePriceSyncArgs } from "./price-sync-args";

describe("parsePriceSyncArgs", () => {
  it("defaults to a dry run of the whole sp500 universe", () => {
    expect(parsePriceSyncArgs([])).toEqual({
      universe: "sp500",
      execute: false,
      onlySymbols: undefined,
      maxRequests: undefined,
      forceAll: false,
      allowMonthStart: false,
    });
  });

  it("reads every option", () => {
    expect(
      parsePriceSyncArgs(["--run", "--only=SPY,aapl", "--max=5", "--universe=us-all", "--force", "--allow-month-start"]),
    ).toEqual({
      universe: "us-all",
      execute: true,
      onlySymbols: ["SPY", "AAPL"],
      maxRequests: 5,
      forceAll: true,
      allowMonthStart: true,
    });
  });

  it("trims symbols, upper-cases them and drops empty entries", () => {
    expect(parsePriceSyncArgs(["--only= spy , ,brk-b,"]).onlySymbols).toEqual(["SPY", "BRK-B"]);
  });

  it("refuses an --only with no symbol in it", () => {
    expect(() => parsePriceSyncArgs(["--only="])).toThrow(/--only/);
    expect(() => parsePriceSyncArgs(["--only=, ,"])).toThrow(/--only/);
  });

  it("accepts --max=0", () => {
    expect(parsePriceSyncArgs(["--max=0"]).maxRequests).toBe(0);
  });

  // A typo must never become "no limit" on a job that spends Tiingo budget.
  it.each(["ten", "", "-1", "1.5", "Infinity", "NaN", "5x"])("refuses --max=%j", (text) => {
    expect(() => parsePriceSyncArgs([`--max=${text}`])).toThrow(/--max/);
  });

  it("says --skip-hours is gone and what to use instead", () => {
    expect(() => parsePriceSyncArgs(["--skip-hours=20"])).toThrow(/--skip-hours[\s\S]*removed[\s\S]*--force/);
    expect(() => parsePriceSyncArgs(["--skip-hours"])).toThrow(/removed/);
  });

  it("refuses an option it does not know, naming it, so a typo does not run as a dry run", () => {
    expect(() => parsePriceSyncArgs(["--rn"])).toThrow(/--rn/);
    expect(() => parsePriceSyncArgs(["--only", "SPY"])).toThrow(/--only/);
  });

  it("refuses a stray word", () => {
    expect(() => parsePriceSyncArgs(["SPY"])).toThrow(/SPY/);
  });

  it("refuses an empty --universe", () => {
    expect(() => parsePriceSyncArgs(["--universe="])).toThrow(/--universe/);
  });
});
