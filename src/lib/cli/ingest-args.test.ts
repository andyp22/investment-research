import { describe, expect, it } from "vitest";
import { parseFactsArgs, selectStaleCompanies } from "./ingest-args";

describe("parseFactsArgs", () => {
  it("has defaults: no --all, no force, 7 days, no tickers", () => {
    expect(parseFactsArgs([])).toEqual({ all: false, force: false, maxAgeDays: 7, tickers: [] });
  });

  it("reads --all, --force and --max-age-days", () => {
    expect(parseFactsArgs(["--all", "--force", "--max-age-days=3"])).toEqual({
      all: true,
      force: true,
      maxAgeDays: 3,
      tickers: [],
    });
  });

  it("normalises tickers: trim, upper case, dot to dash", () => {
    expect(parseFactsArgs(["aapl", " brk.b "]).tickers).toEqual(["AAPL", "BRK-B"]);
  });

  it("lists a ticker once however often it is given", () => {
    expect(parseFactsArgs(["AAPL", "aapl", "MSFT", "AAPL"]).tickers).toEqual(["AAPL", "MSFT"]);
  });

  it.each([["0", 0], ["0.5", 0.5], ["30", 30]])("accepts --max-age-days=%s", (text, expected) => {
    expect(parseFactsArgs([`--max-age-days=${text}`]).maxAgeDays).toBe(expected);
  });

  // Number("abc") is NaN and no date is older than NaN, so a typo would quietly refresh nobody.
  it.each(["abc", "", "-1", "Infinity", "NaN", "7days"])(
    "refuses --max-age-days=%j instead of refreshing nothing or everything",
    (text) => {
      expect(() => parseFactsArgs(["--all", `--max-age-days=${text}`])).toThrow(/max-age-days/);
    },
  );

  it("refuses an option it does not know, naming it", () => {
    expect(() => parseFactsArgs(["--all", "--frce"])).toThrow(/--frce/);
    expect(() => parseFactsArgs(["--max-age-days", "3"])).toThrow(/--max-age-days/);
  });

  it("refuses --all together with tickers: one would be ignored", () => {
    expect(() => parseFactsArgs(["--all", "AAPL"])).toThrow(/--all.*ticker|ticker.*--all/i);
  });
});

describe("selectStaleCompanies", () => {
  const NOW = Date.parse("2026-12-06T12:00:00Z");
  const DAY = 86_400_000;
  const company = (ticker: string, ageDays: number | null) => ({
    ticker,
    lastFetchedAt: ageDays === null ? null : new Date(NOW - ageDays * DAY),
  });
  const tickers = (list: { ticker: string }[]) => list.map((entry) => entry.ticker);

  it("keeps a company never fetched, and one fetched longer ago than the limit", () => {
    const list = [company("NEVER", null), company("OLD", 8), company("NEW", 6)];
    expect(tickers(selectStaleCompanies(list, { force: false, maxAgeDays: 7, now: NOW }))).toEqual(["NEVER", "OLD"]);
  });

  it("leaves out a company fetched exactly at the limit: it is not older", () => {
    const list = [company("EDGE", 7), company("JUST", 7.001)];
    expect(tickers(selectStaleCompanies(list, { force: false, maxAgeDays: 7, now: NOW }))).toEqual(["JUST"]);
  });

  it("keeps everything when forced", () => {
    const list = [company("NEVER", null), company("OLD", 8), company("NEW", 0)];
    expect(selectStaleCompanies(list, { force: true, maxAgeDays: 7, now: NOW })).toHaveLength(3);
  });

  it("with a limit of 0, keeps everything fetched before now", () => {
    const list = [company("A", 0.001), company("B", 0)];
    expect(tickers(selectStaleCompanies(list, { force: false, maxAgeDays: 0, now: NOW }))).toEqual(["A"]);
  });

  it("keeps the order it was given, and does not change the list", () => {
    const list = [company("C", 9), company("A", 9), company("B", 9)];
    const copy = [...list];
    expect(tickers(selectStaleCompanies(list, { force: false, maxAgeDays: 7, now: NOW }))).toEqual(["C", "A", "B"]);
    expect(list).toEqual(copy);
  });

  it("is empty for an empty list", () => {
    expect(selectStaleCompanies([], { force: false, maxAgeDays: 7, now: NOW })).toEqual([]);
  });
});
