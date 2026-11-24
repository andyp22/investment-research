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
  const sharesUnreliable = records.some((r) =>
    r.issues.some((i) => i.code === "SHARES_JUMP"),
  );
  return records
    .filter((r) => r.usable)
    .sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1))
    .map((r) => {
      const out: FinRatiosAnnual = { year: String(r.year) };
      for (const f of NUMERIC_FIELDS) {
        if (f === "sharesOutstanding" && sharesUnreliable) continue;
        const v = r[f];
        if (v !== null) out[f] = v;
      }
      return out;
    });
}
