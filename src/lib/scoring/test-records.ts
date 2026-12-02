import {
  NUMERIC_FIELDS,
  type AnnualRecord,
  type NumericField,
} from "../sec/types";

/** Test helper: a record with every numeric field null, then overrides applied. */
export function makeRecord(
  overrides: Partial<Record<NumericField, number | null>> = {},
  usable = true,
  periodEnd = "2025-12-31",
): AnnualRecord {
  const values = {} as Record<NumericField, number | null>;
  for (const field of NUMERIC_FIELDS) values[field] = null;
  return {
    ...values,
    ...overrides,
    periodEnd,
    year: Number(periodEnd.slice(0, 4)),
    provenance: {},
    issues: usable
      ? []
      : [{ level: "error", code: "MISSING_TOTAL_ASSETS", message: "test" }],
    usable,
  };
}
