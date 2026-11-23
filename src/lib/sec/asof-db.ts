import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { buildRecords, type AsOfOptions } from "./asof";
import type { FactRow } from "./rows";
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
  return rows.map((r) => ({
    tag: r.tag,
    unit: r.unit,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    value: r.value,
    accn: r.accn,
    form: r.form,
    filedDate: r.filedDate,
    fy: r.fy,
    fp: r.fp,
  }));
}

/** Annual records for one company as they could have been known on `options.asOf`. */
export async function getRecordsAsOf(
  companyId: number,
  options: AsOfOptions,
): Promise<AnnualRecord[]> {
  return buildRecords(await loadFactRows(companyId), options);
}
