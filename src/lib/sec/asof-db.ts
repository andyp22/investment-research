import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { buildRecords, type AsOfOptions } from "./asof";
import type { FactRow } from "./rows";
import { buildShareAdjuster, type SplitEvent } from "./share-adjust";
import type { AnnualRecord } from "./types";

/**
 * The only DB-touching part of as-of extraction. Kept apart from asof.ts so the pure logic
 * can be tested without DATABASE_URL.
 */
export async function loadFactRows(companyId: number): Promise<FactRow[]> {
  const rows = await db
    .select()
    .from(schema.secFacts)
    .where(eq(schema.secFacts.companyId, companyId));
  return rows.map((row) => ({
    tag: row.tag,
    unit: row.unit,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    value: row.value,
    accn: row.accn,
    form: row.form,
    filedDate: row.filedDate,
    fy: row.fy,
    fp: row.fp,
  }));
}

/**
 * Splits for one company from `corporate_actions`. Only kind "split" rows.
 * Includes share distributions booked as cash. Excludes "review" and "dividend" rows.
 */
export async function loadSplits(companyId: number): Promise<SplitEvent[]> {
  const rows = await db
    .select({
      exDate: schema.corporateActions.exDate,
      numerator: schema.corporateActions.splitNumerator,
      denominator: schema.corporateActions.splitDenominator,
    })
    .from(schema.corporateActions)
    .where(
      and(
        eq(schema.corporateActions.companyId, companyId),
        eq(schema.corporateActions.kind, "split"),
      ),
    );
  return rows.flatMap((row) =>
    row.numerator !== null && row.denominator !== null
      ? [
          {
            exDate: row.exDate,
            numerator: row.numerator,
            denominator: row.denominator,
          },
        ]
      : [],
  );
}

/** Annual records for one company as they could have been known on `options.asOf`. */
export async function getRecordsAsOf(
  companyId: number,
  options: AsOfOptions,
): Promise<AnnualRecord[]> {
  return buildRecords(await loadFactRows(companyId), options);
}

/**
 * Same as getRecordsAsOf, but share counts are split-adjusted from `corporate_actions`.
 * Opt-in on purpose: existing scoring callers keep their current behaviour and
 * methodology version.
 */
export async function getRecordsAsOfSplitAdjusted(
  companyId: number,
  options: Omit<AsOfOptions, "adjustShares">,
): Promise<AnnualRecord[]> {
  const [rows, splits] = await Promise.all([
    loadFactRows(companyId),
    loadSplits(companyId),
  ]);
  return buildRecords(rows, {
    ...options,
    adjustShares: buildShareAdjuster(splits),
  });
}
