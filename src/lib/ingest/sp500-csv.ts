import { normalizeTicker } from "../sec/client";

export interface UniverseEntry {
  ticker: string;
  name: string | null;
  gicsSector: string | null;
  gicsSubIndustry: string | null;
  dateAdded: string | null;
  cik: number | null;
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const endRow = () => {
    row.push(field);
    field = "";
    if (row.some((cell) => cell !== "")) rows.push(row);
    row = [];
  };

  for (let position = 0; position < text.length; position++) {
    const character = text[position]!;
    if (inQuotes) {
      if (character === '"') {
        if (text[position + 1] === '"') {
          field += '"';
          position++;
        } else inQuotes = false;
      } else field += character;
    } else if (character === '"') inQuotes = true;
    else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[position + 1] === "\n") position++;
      endRow();
    } else field += character;
  }
  if (field !== "" || row.length > 0) endRow();
  return rows;
}

/** Lowercase, with underscores and hyphens read as spaces: "GICS Sector", "gics_sector" and "GICS-Sector" all match. */
const normalizeHeaderName = (name: string): string =>
  name.trim().toLowerCase().replace(/[_-]+/g, " ");

const find = (header: string[], ...names: string[]) =>
  header.findIndex((headerName) =>
    names.includes(normalizeHeaderName(headerName)),
  );

/**
 * Parse an S&P 500 constituents CSV (e.g. the datahub/Wikipedia export).
 * Needs a "Symbol" (or "Ticker") column; Security/Name, GICS Sector, Date added, and CIK are optional.
 */
export function parseUniverseCsv(text: string): UniverseEntry[] {
  const rows = parseCsv(text);
  const header = rows[0];
  if (!header) return [];

  const iTicker = find(header, "symbol", "ticker");
  if (iTicker < 0) throw new Error('CSV needs a "Symbol" or "Ticker" column');
  const iName = find(header, "security", "name", "company");
  const iSector = find(header, "gics sector", "sector");
  const iSubIndustry = find(header, "gics sub industry", "sub industry");
  const iAdded = find(header, "date added", "date first added", "dateadded");
  const iCik = find(header, "cik");

  const cell = (cells: string[], position: number): string | null => {
    if (position < 0) return null;
    const trimmed = cells[position]?.trim();
    return trimmed ? trimmed : null;
  };

  const out: UniverseEntry[] = [];
  for (const row of rows.slice(1)) {
    const raw = cell(row, iTicker);
    if (!raw) continue;
    const added = cell(row, iAdded);
    const cikRaw = cell(row, iCik);
    const cik = cikRaw ? Number.parseInt(cikRaw, 10) : NaN;
    out.push({
      ticker: normalizeTicker(raw),
      name: cell(row, iName),
      gicsSector: cell(row, iSector),
      gicsSubIndustry: cell(row, iSubIndustry),
      dateAdded: added && /^\d{4}-\d{2}-\d{2}$/.test(added) ? added : null,
      cik: Number.isFinite(cik) ? cik : null,
    });
  }
  return out;
}
