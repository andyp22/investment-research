import { describe, expect, it } from "vitest";
import {
  checkCalendarGaps,
  checkLargeDividends,
  checkMissedSplits,
  checkRawVsAdjusted,
  checkSplits,
  compareSnapshots,
  parseTiingoCsv,
  projectBandwidth,
  type PriceRow,
} from "./price-spike-checks";

const row = (
  date: string,
  close: number,
  overrides: Partial<PriceRow> = {},
): PriceRow => ({
  date,
  close,
  adjClose: close,
  divCash: 0,
  splitFactor: 1,
  ...overrides,
});

/** A 4-for-1 split on 2020-08-31: raw close drops ~75%, adjusted series stays smooth. */
const splitSeries = (): PriceRow[] => [
  row("2020-08-27", 500, { adjClose: 125 }),
  row("2020-08-28", 499.23, { adjClose: 124.81 }),
  row("2020-08-31", 129.04, { adjClose: 129.04, splitFactor: 4 }),
  row("2020-09-01", 134.18, { adjClose: 134.18 }),
];

const statuses = (findings: { status: string }[]) => findings.map((finding) => finding.status);

describe("parseTiingoCsv", () => {
  it("reads columns by name and normalizes ISO timestamps", () => {
    const csv = [
      "date,close,high,low,open,volume,adjClose,adjHigh,adjLow,adjOpen,adjVolume,divCash,splitFactor",
      "2020-08-31T00:00:00.000Z,129.04,131,126,127,225,129.04,131,126,127,225,0.0,4.0",
      "2020-08-28,499.23,505,498,504,46,124.81,126,124,126,184,0.0,1.0",
    ].join("\n");
    const rows = parseTiingoCsv(csv);
    expect(rows.map((row) => row.date)).toEqual(["2020-08-28", "2020-08-31"]);
    expect(rows[1]!.splitFactor).toBe(4);
  });

  it("throws on an error body instead of a CSV", () => {
    expect(() =>
      parseTiingoCsv("Error: You have run over your hourly request allocation"),
    ).toThrow();
  });
});

describe("checkSplits", () => {
  it("passes an expected split with the right date and factor", () => {
    const findings = checkSplits("AAPL", splitSeries(), [
      { date: "2020-08-31", factor: 4 },
    ]);
    expect(statuses(findings)).toEqual(["PASS"]);
  });

  it("tolerates Tiingo's rounded factor (7.000007 for a 7-for-1)", () => {
    const rows = [
      row("2014-06-06", 645),
      row("2014-06-09", 93, { splitFactor: 7.000007000007001 }),
    ];
    const findings = checkSplits("AAPL", rows, [{ date: "2014-06-09", factor: 7 }]);
    expect(statuses(findings)).toEqual(["PASS"]);
  });

  it("fails when an expected split is missing", () => {
    const rows = splitSeries().map((row) => ({ ...row, splitFactor: 1 }));
    const findings = checkSplits("AAPL", rows, [{ date: "2020-08-31", factor: 4 }]);
    expect(statuses(findings)).toEqual(["FAIL"]);
  });

  it("warns when the factor uses the inverse convention", () => {
    const rows = splitSeries().map((row) =>
      row.splitFactor === 4 ? { ...row, splitFactor: 0.25 } : row,
    );
    const findings = checkSplits("AAPL", rows, [{ date: "2020-08-31", factor: 4 }]);
    expect(statuses(findings)).toEqual(["WARN"]);
  });

  it("lists unexpected splits as INFO and tolerates a date off by a few days", () => {
    const findings = checkSplits("AAPL", splitSeries(), [
      { date: "2020-08-29", factor: 4 },
    ]);
    expect(statuses(findings)).toEqual(["WARN"]);
    const noExpectedFindings = checkSplits("AAPL", splitSeries(), []);
    expect(statuses(noExpectedFindings)).toEqual(["INFO"]);
  });
});

describe("checkRawVsAdjusted", () => {
  it("passes when raw close jumps and adjusted close is smooth", () => {
    expect(statuses(checkRawVsAdjusted("AAPL", splitSeries()))).toEqual([
      "PASS",
    ]);
  });

  it("fails when `close` is already split-adjusted (no raw jump)", () => {
    const rows = splitSeries().map((row) => ({ ...row, close: row.adjClose }));
    expect(statuses(checkRawVsAdjusted("AAPL", rows))).toEqual(["FAIL"]);
  });

  it("fails when the adjusted series also jumps", () => {
    const rows = splitSeries().map((row) => ({ ...row, adjClose: row.close }));
    expect(statuses(checkRawVsAdjusted("AAPL", rows))).toEqual(["FAIL"]);
  });
});

describe("checkMissedSplits", () => {
  it("warns on a -60% day with no recorded split", () => {
    const rows = [row("2021-01-04", 100), row("2021-01-05", 40)];
    expect(statuses(checkMissedSplits("X", rows))).toEqual(["WARN"]);
  });

  it("ignores the drop on a recorded split day", () => {
    expect(statuses(checkMissedSplits("AAPL", splitSeries()))).toEqual([
      "PASS",
    ]);
  });
});

describe("checkLargeDividends", () => {
  /** GOOGL 2014-04-03 as Tiingo returns it: a $567.97 "dividend", no split, smooth adjClose. */
  const googl = (): PriceRow[] => [
    row("2014-04-02", 1135.1, { adjClose: 28.195 }),
    row("2014-04-03", 571.5, { adjClose: 28.304, divCash: 567.971668498 }),
    row("2014-04-04", 545.25, { adjClose: 27.004 }),
  ];

  it("warns on a dividend that is half the share price", () => {
    const findings = checkLargeDividends("GOOGL", googl());
    expect(statuses(findings)).toEqual(["WARN"]);
    expect(findings[0]!.detail).toContain("2014-04-03");
  });

  it("passes ordinary dividends", () => {
    const rows = [
      row("2021-01-04", 100),
      row("2021-01-05", 99.5, { divCash: 0.5 }),
    ];
    expect(statuses(checkLargeDividends("KO", rows))).toEqual(["PASS"]);
  });

  it("is not double-reported as a missed split", () => {
    expect(statuses(checkMissedSplits("GOOGL", googl()))).toEqual(["PASS"]);
  });
});

describe("checkCalendarGaps", () => {
  const calendar = ["2021-01-04", "2021-01-05", "2021-01-06", "2021-01-07"];
  it("passes with no missing days", () => {
    const rows = calendar.map((date) => row(date, 10));
    expect(statuses(checkCalendarGaps("X", rows, calendar))).toEqual(["PASS"]);
  });
  it("flags a missing trading day", () => {
    const rows = ["2021-01-04", "2021-01-05", "2021-01-07"].map((date) =>
      row(date, 10),
    );
    const findings = checkCalendarGaps("X", rows, calendar);
    expect(statuses(findings)).toEqual(["WARN"]);
    expect(findings[0]!.detail).toContain("2021-01-06");
  });
});

describe("compareSnapshots", () => {
  it("passes when raw closes are unchanged, even if adjClose moved", () => {
    const old = [row("2021-01-04", 100), row("2021-01-05", 101)];
    const next = [
      row("2021-01-04", 100, { adjClose: 99 }),
      row("2021-01-05", 101, { adjClose: 100 }),
      row("2021-01-06", 102),
    ];
    const findings = compareSnapshots("X", old, next);
    expect(findings[0]!.status).toBe("PASS");
    expect(
      findings.some(
        (finding) =>
          finding.status === "INFO" && finding.detail.includes("adjClose changed on 2"),
      ),
    ).toBe(true);
  });

  it("flags a revised raw close", () => {
    const old = [row("2021-01-04", 100)];
    const next = [row("2021-01-04", 90)];
    expect(compareSnapshots("X", old, next)[0]!.status).toBe("WARN");
  });
});

describe("projectBandwidth", () => {
  it("scales measured bytes per row to the full universe", () => {
    const projection = projectBandwidth(
      [
        { rows: 1000, bytes: 200_000 },
        { rows: 3000, bytes: 600_000 },
      ],
      500,
    );
    expect(projection.bytesPerRow).toBe(200);
    expect(projection.avgRows).toBe(2000);
    expect(projection.estimatedMB).toBe(200);
  });
});
