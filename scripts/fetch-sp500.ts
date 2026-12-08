/**
 * Downloads Wikipedia's "List of S&P 500 companies" and writes it to a CSV.
 * It does not touch the database; load the CSV with `pnpm ingest -- universe`.
 *
 * Install:  pnpm add cheerio
 * Run:      pnpm tsx scripts/fetch-sp500.ts [output/path.csv]
 *           (default output: data/sp500_companies.csv)
 *
 * Data caveat: Wikipedia's list is community-maintained and can lag official
 * changes. Use S&P Dow Jones Indices for anything authoritative.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { load, type CheerioAPI } from "cheerio";
import type { Element } from "domhandler";

const URL = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies";
const HEADERS = { "User-Agent": "Mozilla/5.0 (sp500-fetch-script)" };
const DEFAULT_OUT = "data/sp500_companies.csv";

const COLUMNS = [
  "symbol",
  "security",
  "gics_sector",
  "gics_sub_industry",
  "headquarters_location",
  "date_added",
  "cik",
  "founded",
] as const;

type Column = (typeof COLUMNS)[number];
type Company = Record<Column, string>;

// "GICS Sub-Industry" -> "gics_sub_industry"
const normalizeHeader = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const cellText = ($: CheerioAPI, el: Element): string => {
  const clone = $(el).clone();
  clone.find("sup, style").remove(); // drop footnote markers like [1]
  return clone.text().replace(/\s+/g, " ").trim();
};

async function fetchSp500(): Promise<Company[]> {
  const res = await fetch(URL, {
    headers: HEADERS,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${URL}`);
  const $ = load(await res.text());

  // First table = current constituents
  let table = $("table#constituents").first();
  if (!table.length) table = $("table.wikitable").first();
  if (!table.length) throw new Error("Could not find the constituents table");

  const headers: string[] = table
    .find("tr")
    .first()
    .find("th")
    .map((_, th) => normalizeHeader(cellText($, th)))
    .get();

  const missing = COLUMNS.filter((column) => !headers.includes(column));
  if (missing.length) {
    throw new Error(
      `Table is missing expected columns: ${missing.join(", ")}. Found: ${headers.join(", ")}`,
    );
  }

  const rows: Company[] = [];
  table
    .find("tr")
    .slice(1)
    .each((_, tr) => {
      const cells: string[] = $(tr)
        .find("td")
        .map((_, td) => cellText($, td))
        .get();
      if (cells.length !== headers.length) return; // skip malformed/spacer rows

      const rec: Record<string, string> = {};
      headers.forEach((header, position) => {
        rec[header] = cells[position];
      });

      const row = {} as Company;
      for (const column of COLUMNS) row[column] = rec[column];
      rows.push(row);
    });

  if (!rows.length) throw new Error("Parsed zero rows");
  return rows;
}

const csvEscape = (text: string): string =>
  /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;

async function main(): Promise<void> {
  const outPath = process.argv[2] ?? DEFAULT_OUT;

  console.log("Fetching S&P 500 list from Wikipedia...");
  const rows = await fetchSp500();

  const lines = [COLUMNS.join(",")];
  for (const row of rows)
    lines.push(COLUMNS.map((column) => csvEscape(row[column])).join(","));

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, lines.join("\n") + "\n", "utf8");
  console.log(`Wrote ${rows.length} rows to ${outPath}`);
}

main().catch((err: unknown) => {
  console.error("Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
