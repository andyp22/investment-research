/**
 * Parse the Tiingo daily prices CSV. Pure: no DB, no network.
 *
 * Columns are found by header name, so column order does not matter.
 * Required: date, close, divCash, splitFactor. All other columns are optional.
 * A bad value in a required column throws. We never store a guessed value.
 * A date that does not exist (2024-02-30) or appears twice also throws: one bar per day, and a
 * repeated date would break the batched upsert later. Line numbers in errors are the line numbers
 * of the text, blank lines included.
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

/** True for a real calendar date written as YYYY-MM-DD. */
function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function parseOptionalNumber(cell: string | undefined): number | null {
  if (cell === undefined || cell.trim() === "") return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

/** Returns bars sorted oldest first. Empty text gives an empty list. */
export function parseTiingoDailyCsv(text: string): TiingoBar[] {
  // Keep each line's position in the text, so an error points at the right line.
  const numberedLines = text
    .split(/\r?\n/)
    .map((line, index) => ({ line, lineNumber: index + 1 }))
    .filter(({ line }) => line.trim() !== "");
  if (numberedLines.length === 0) return [];
  const lines = numberedLines.map(({ line }) => line);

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
  const seenDates = new Set<string>();
  numberedLines.slice(1).forEach(({ line, lineNumber }) => {
    const cells = line.split(",");
    const date = (cells[dateIndex] ?? "").trim().slice(0, 10);
    if (!isRealDate(date)) {
      throw new Error(
        `Tiingo CSV line ${lineNumber}: bad date "${cells[dateIndex] ?? ""}"`,
      );
    }
    if (seenDates.has(date)) {
      throw new Error(`Tiingo CSV line ${lineNumber}: duplicate date ${date}`);
    }
    seenDates.add(date);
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
