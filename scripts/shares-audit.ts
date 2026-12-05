/**
 * Audit split adjustment across every company that has a split in corporate_actions. Read-only.
 *
 * For each company it builds records with and without the share adjuster (as of today) and
 * lists large steps in the share series. A step that remains after adjustment is either a rule
 * failure or a real event or a source data error (merger, IPO conversion, unit scale error).
 *
 * Default: counts SHARES_JUMP warnings (a change of 2x or more).
 * --threshold=1.4: lists every year-over-year step of 1.4x or more (or 1/1.4 or less) instead.
 * Use it to catch errors that SHARES_JUMP cannot see, such as a wrong 3-for-2 adjustment.
 *
 * Usage: pnpm tsx --env-file=.env.local scripts/shares-audit.ts [YYYY-MM-DD] [--threshold=1.4]
 */
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { buildRecords } from "../src/lib/sec/asof";
import { loadFactRows, loadSplits } from "../src/lib/sec/asof-db";
import { buildShareAdjuster } from "../src/lib/sec/share-adjust";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Records = ReturnType<typeof buildRecords>;

function largeSteps(records: Records, threshold: number | undefined): string[] {
  if (threshold === undefined) {
    return records
      .filter((record) =>
        record.issues.some((issue) => issue.code === "SHARES_JUMP"),
      )
      .map((record) => record.periodEnd);
  }
  const steps: string[] = [];
  let previousShares: number | null = null;
  for (const record of records) {
    const shares = record.sharesOutstanding;
    if (shares === null || shares <= 0) continue;
    if (previousShares !== null) {
      const ratio = shares / previousShares;
      if (ratio >= threshold || ratio <= 1 / threshold) {
        steps.push(`${record.periodEnd} x${ratio.toFixed(2)}`);
      }
    }
    previousShares = shares;
  }
  return steps;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const asOf =
    args.find((argument) => DATE.test(argument)) ??
    new Date().toISOString().slice(0, 10);
  const thresholdText = args
    .find((argument) => argument.startsWith("--threshold="))
    ?.split("=")[1];
  const threshold =
    thresholdText === undefined ? undefined : Number(thresholdText);

  const companiesWithSplits = await db
    .selectDistinct({
      companyId: schema.corporateActions.companyId,
      ticker: schema.companies.ticker,
    })
    .from(schema.corporateActions)
    .innerJoin(
      schema.companies,
      eq(schema.corporateActions.companyId, schema.companies.id),
    )
    .where(eq(schema.corporateActions.kind, "split"))
    .orderBy(schema.companies.ticker);

  let withRawSteps = 0;
  let withAdjustedSteps = 0;
  let fixed = 0;
  console.log(
    `As-of ${asOf}; ${companiesWithSplits.length} companies with splits; ` +
      `${threshold === undefined ? "SHARES_JUMP (2x)" : `threshold ${threshold}x`}\n`,
  );

  for (const company of companiesWithSplits) {
    const factRows = await loadFactRows(company.companyId);
    const splits = await loadSplits(company.companyId);
    const rawSteps = largeSteps(buildRecords(factRows, { asOf }), threshold);
    const adjustedSteps = largeSteps(
      buildRecords(factRows, {
        asOf,
        adjustShares: buildShareAdjuster(splits),
      }),
      threshold,
    );
    if (rawSteps.length > 0) withRawSteps += 1;
    if (adjustedSteps.length > 0) withAdjustedSteps += 1;
    if (rawSteps.length > 0 && adjustedSteps.length === 0) fixed += 1;
    if (adjustedSteps.length > 0) {
      console.log(
        `${company.ticker.padEnd(6)} raw ${rawSteps.length}, adjusted ${adjustedSteps.length}: ${adjustedSteps.join(", ")}`,
      );
    }
  }

  console.log(
    `\nRaw series with a step: ${withRawSteps}. Fixed by adjustment: ${fixed}. Still with a step: ${withAdjustedSteps}.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
