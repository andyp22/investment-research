import { AnnualRecord, NUMERIC_FIELDS, NumericField } from "./types";

export type FinRatiosAnnual = { year: string } & Partial<
  Record<NumericField, number>
>;

/**
 * Shape usable records for fin-ratios: oldest first, unusable records dropped,
 * missing values omitted rather than set to null/undefined.
 * Check the result against the installed package's types before passing it to a scorer.
 */
export function toFinRatiosSeries(records: AnnualRecord[]): FinRatiosAnnual[] {
  // A split distorts every record on the other side of it, so one flag poisons the whole series.
  const sharesUnreliable = records.some((record) =>
    record.issues.some((issue) => issue.code === "SHARES_JUMP"),
  );
  return records
    .filter((record) => record.usable)
    .sort((first, second) => (first.periodEnd < second.periodEnd ? -1 : 1))
    .map((record) => {
      const out: FinRatiosAnnual = { year: String(record.year) };
      for (const field of NUMERIC_FIELDS) {
        if (field === "sharesOutstanding" && sharesUnreliable) continue;
        const value = record[field];
        if (value !== null) out[field] = value;
      }
      return out;
    });
}
