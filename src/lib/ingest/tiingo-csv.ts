/**
 * Parse the Tiingo daily prices CSV. Pure: no DB, no network.
 *
 * Columns are found by header name, so column order does not matter.
 * Required: date, close, divCash, splitFactor. All other columns are optional.
 * A bad value in a required column throws. We never store a guessed value.
 */

export interface TiingoBar {
  /** "YYYY-MM-DD". Any time part in the CSV is dropped. */
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  /** Raw close, as traded. */
  close: number;
  volume: number | null;
  /** As given by Tiingo. It changes after later actions. Do not use it for old rows. */
  adjClose: number | null;
  /** Non-zero on the ex-date. */
  divCash: number;
  /** Not 1 on the split ex-date. */
  splitFactor: number;
}

const REQUIRED_COLUMNS = ["date", "close", "divcash", "splitfactor"] as const;

function parseRequiredNumber(
  cell: string | undefined,
  column: string,
  lineNumber: number,
): number {
  const value = Number(cell);
  if (cell === undefined || cell.trim() === "" || !Number.isFinite(value)) {
    throw new Error(
      `Tiingo CSV line ${lineNumber}: column ${column} is not a number: "${cell ?? ""}"`,
    );
  }
  return value;
}

function parseOptionalNumber(cell: string | undefined): number | null {
  if (cell === undefined || cell.trim() === "") return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

/** Returns bars sorted oldest first. Empty text gives an empty list. */
export function parseTiingoDailyCsv(text: string): TiingoBar[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) return [];

  const headerNames = lines[0]!
    .split(",")
    .map((name) => name.trim().toLowerCase());
  for (const requiredColumn of REQUIRED_COLUMNS) {
    if (!headerNames.includes(requiredColumn)) {
      throw new Error(
        `Tiingo CSV is missing the "${requiredColumn}" column. First line: ${lines[0]!.slice(0, 120)}`,
      );
    }
  }

  const dateIndex = headerNames.indexOf("date");
  const closeIndex = headerNames.indexOf("close");
  const divCashIndex = headerNames.indexOf("divcash");
  const splitFactorIndex = headerNames.indexOf("splitfactor");
  const openIndex = headerNames.indexOf("open");
  const highIndex = headerNames.indexOf("high");
  const lowIndex = headerNames.indexOf("low");
  const volumeIndex = headerNames.indexOf("volume");
  const adjCloseIndex = headerNames.indexOf("adjclose");

  const bars: TiingoBar[] = [];
  lines.slice(1).forEach((line, lineOffset) => {
    const lineNumber = lineOffset + 2;
    const cells = line.split(",");
    const date = (cells[dateIndex] ?? "").trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error(
        `Tiingo CSV line ${lineNumber}: bad date "${cells[dateIndex] ?? ""}"`,
      );
    }
    const volume = parseOptionalNumber(cells[volumeIndex]);
    bars.push({
      date,
      open: parseOptionalNumber(cells[openIndex]),
      high: parseOptionalNumber(cells[highIndex]),
      low: parseOptionalNumber(cells[lowIndex]),
      close: parseRequiredNumber(cells[closeIndex], "close", lineNumber),
      volume: volume === null ? null : Math.round(volume),
      adjClose: parseOptionalNumber(cells[adjCloseIndex]),
      divCash: parseRequiredNumber(cells[divCashIndex], "divCash", lineNumber),
      splitFactor: parseRequiredNumber(
        cells[splitFactorIndex],
        "splitFactor",
        lineNumber,
      ),
    });
  });

  return bars.sort((first, second) =>
    first.date < second.date ? -1 : first.date > second.date ? 1 : 0,
  );
}
