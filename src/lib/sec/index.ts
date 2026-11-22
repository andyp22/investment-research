import type { SecClient } from "./client";
import { extractAnnualRecords } from "./extract";
import type { ExtractOptions, ExtractionResult } from "./types";

export { SecClient, SecHttpError, normalizeTicker } from "./client";
export {
  extractAnnualRecords,
  toFinRatiosSeries,
  validateRecord,
} from "./extract";
export type { FinRatiosAnnual } from "./extract";
export { NUMERIC_FIELDS } from "./types";
export type {
  AnnualRecord,
  CompanyFacts,
  ExtractOptions,
  ExtractionResult,
  Issue,
  NumericField,
  Provenance,
} from "./types";

/** Fetch a ticker's SEC company facts and extract clean annual records. */
export async function getAnnualRecords(
  client: SecClient,
  ticker: string,
  options?: ExtractOptions,
): Promise<ExtractionResult> {
  const entry = await client.lookupTicker(ticker);
  if (!entry) throw new Error(`Ticker not found in SEC ticker list: ${ticker}`);
  const facts = await client.getCompanyFacts(entry.cik);
  return extractAnnualRecords(facts, options);
}
