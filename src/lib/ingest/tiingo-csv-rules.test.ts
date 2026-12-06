import { describe, expect, it } from "vitest";
import { parseTiingoDailyCsv } from "./tiingo-csv";

const HEADER = "date,close,divCash,splitFactor";
const FULL_HEADER =
  "date,close,high,low,open,volume,adjClose,adjHigh,adjLow,adjOpen,adjVolume,divCash,splitFactor";

const csv = (...lines: string[]) => lines.join("\n");

describe("parseTiingoDailyCsv: optional columns", () => {
  it("reads every optional column when present", () => {
    const [bar] = parseTiingoDailyCsv(
      csv(FULL_HEADER, "2024-02-09,100.5,101,99,100,1234567,100.4,101,99,100,1,0.25,1"),
    );
    expect(bar).toEqual({
      date: "2024-02-09",
      close: 100.5,
      high: 101,
      low: 99,
      open: 100,
      volume: 1234567,
      adjClose: 100.4,
      divCash: 0.25,
      splitFactor: 1,
    });
  });

  it("gives null for an optional column that is missing from the header", () => {
    const [bar] = parseTiingoDailyCsv(csv(HEADER, "2024-02-09,100,0,1"));
    expect(bar).toMatchObject({
      open: null,
      high: null,
      low: null,
      volume: null,
      adjClose: null,
    });
  });

  it("gives null, not an error, for a blank or non-numeric optional cell", () => {
    const [bar] = parseTiingoDailyCsv(
      csv("date,close,open,volume,adjClose,divCash,splitFactor", "2024-02-09,100,,abc,NaN,0,1"),
    );
    expect(bar).toMatchObject({ open: null, volume: null, adjClose: null, close: 100 });
  });

  it("rounds volume to a whole number", () => {
    const [bar] = parseTiingoDailyCsv(
      csv("date,close,volume,divCash,splitFactor", "2024-02-09,100,1234.6,0,1"),
    );
    expect(bar!.volume).toBe(1235);
  });

  it("keeps zero as a real value, not as missing", () => {
    const [bar] = parseTiingoDailyCsv(
      csv("date,close,volume,divCash,splitFactor", "2024-02-09,100,0,0,1"),
    );
    expect(bar!.volume).toBe(0);
  });

  it("ignores columns it does not know", () => {
    const [bar] = parseTiingoDailyCsv(
      csv("date,close,mystery,divCash,splitFactor", "2024-02-09,100,zzz,0,1"),
    );
    expect(bar).toMatchObject({ close: 100, divCash: 0, splitFactor: 1 });
  });
});

describe("parseTiingoDailyCsv: required cells", () => {
  it.each([
    ["close", "2024-02-09,,0,1"],
    ["divCash", "2024-02-09,100,,1"],
    ["splitFactor", "2024-02-09,100,0,"],
  ])("throws, naming %s and the line, when it is blank", (column, row) => {
    expect(() => parseTiingoDailyCsv(csv(HEADER, row))).toThrow(
      new RegExp(`line 2.*${column}`),
    );
  });

  it.each(["abc", "NaN", "Infinity", "-Infinity"])(
    "throws for a close of %s",
    (value) => {
      expect(() =>
        parseTiingoDailyCsv(csv(HEADER, `2024-02-09,${value},0,1`)),
      ).toThrow(/close/);
    },
  );

  it("throws for a row with fewer cells than the header", () => {
    expect(() => parseTiingoDailyCsv(csv(HEADER, "2024-02-09,100"))).toThrow(
      /line 2.*divCash/,
    );
  });

  it("names the line of the bad row, not just the first one", () => {
    expect(() =>
      parseTiingoDailyCsv(
        csv(HEADER, "2024-02-07,100,0,1", "2024-02-08,101,0,1", "2024-02-09,x,0,1"),
      ),
    ).toThrow(/line 4/);
  });

  it("reports the line number as it appears in the text, even after blank lines", () => {
    // The bad row is on line 4 of the text: header, blank line, good row, bad row.
    expect(() =>
      parseTiingoDailyCsv(csv(HEADER, "", "2024-02-08,101,0,1", "2024-02-09,x,0,1")),
    ).toThrow(/line 4/);
  });
});

describe("parseTiingoDailyCsv: dates", () => {
  it("drops a time part", () => {
    const [bar] = parseTiingoDailyCsv(csv(HEADER, "2024-02-09T00:00:00.000Z,100,0,1"));
    expect(bar!.date).toBe("2024-02-09");
  });

  it.each(["2024-1-5", "01/05/2024", "20240105", "Jan 5", ""])(
    "rejects the date %j",
    (value) => {
      expect(() => parseTiingoDailyCsv(csv(HEADER, `${value},100,0,1`))).toThrow(
        /bad date/,
      );
    },
  );

  it.each(["2024-02-30", "2023-02-29", "2024-13-01", "2024-00-10", "2024-04-31"])(
    "rejects %s, a date that does not exist",
    (value) => {
      expect(() => parseTiingoDailyCsv(csv(HEADER, `${value},100,0,1`))).toThrow(
        /bad date/,
      );
    },
  );

  it("accepts a real leap day", () => {
    const [bar] = parseTiingoDailyCsv(csv(HEADER, "2024-02-29,100,0,1"));
    expect(bar!.date).toBe("2024-02-29");
  });

  it("rejects two rows for the same date: one bar per day", () => {
    expect(() =>
      parseTiingoDailyCsv(csv(HEADER, "2024-02-09,100,0,1", "2024-02-09,101,0,1")),
    ).toThrow(/duplicate|2024-02-09/i);
  });
});

describe("parseTiingoDailyCsv: layout", () => {
  it("accepts Windows line endings and a trailing newline", () => {
    const bars = parseTiingoDailyCsv(`${HEADER}\r\n2024-02-08,100,0,1\r\n2024-02-09,101,0,1\r\n`);
    expect(bars.map((bar) => bar.date)).toEqual(["2024-02-08", "2024-02-09"]);
  });

  it("finds columns whatever their case or spacing in the header", () => {
    const [bar] = parseTiingoDailyCsv(
      csv(" DATE , Close ,DIVCASH,splitfactor", "2024-02-09,100,0.1,2"),
    );
    expect(bar).toMatchObject({ close: 100, divCash: 0.1, splitFactor: 2 });
  });

  it("sorts oldest first whatever the input order", () => {
    const bars = parseTiingoDailyCsv(
      csv(HEADER, "2024-02-09,3,0,1", "2024-02-07,1,0,1", "2024-02-08,2,0,1"),
    );
    expect(bars.map((bar) => bar.close)).toEqual([1, 2, 3]);
  });

  it("names the missing required column and quotes the first line", () => {
    expect(() => parseTiingoDailyCsv("date,close,divCash\n2024-02-09,100,0")).toThrow(
      /splitfactor.*date,close,divCash/i,
    );
  });

  it("returns nothing for whitespace-only text", () => {
    expect(parseTiingoDailyCsv("  \n\n")).toEqual([]);
  });
});
