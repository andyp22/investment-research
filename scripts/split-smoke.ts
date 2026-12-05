import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { buildRecords } from "../src/lib/sec/asof";
import { loadFactRows, loadSplits } from "../src/lib/sec/asof-db";
import {
  buildShareAdjuster,
  type SplitEvent,
} from "../src/lib/sec/share-adjust";

/**
 * Compare raw and split-adjusted share counts. Read-only.
 * Usage: pnpm tsx --env-file=.env.local scripts/split-smoke.ts AAPL [--as-of=YYYY-MM-DD]
 *        [--split=2020-08-31:4:1]   (repeatable; replaces splits from the DB)
 */

const args = process.argv.slice(2);
const tickers = args.filter((argument) => !argument.startsWith("--"));

function flagValues(name: string): string[] {
  const prefix = `--${name}=`;
  return args
    .filter((argument) => argument.startsWith(prefix))
    .map((argument) => argument.slice(prefix.length));
}

function parseSplitFlag(text: string): SplitEvent {
  const [exDate, numerator, denominator] = text.split(":");
  if (!exDate || !numerator || !denominator) {
    throw new Error(
      `Bad --split value "${text}". Use YYYY-MM-DD:numerator:denominator.`,
    );
  }
  return {
    exDate,
    numerator: Number(numerator),
    denominator: Number(denominator),
  };
}

async function main(): Promise<void> {
  if (tickers.length === 0) {
    console.log("Give at least one ticker.");
    return;
  }
  const asOf = flagValues("as-of")[0] ?? new Date().toISOString().slice(0, 10);
  const splitOverrides = flagValues("split").map(parseSplitFlag);

  for (const ticker of tickers) {
    const [company] = await db
      .select()
      .from(schema.companies)
      .where(eq(schema.companies.ticker, ticker.toUpperCase()))
      .limit(1);
    if (!company) {
      console.log(`${ticker}: not found in companies`);
      continue;
    }
    const factRows = await loadFactRows(company.id);
    const splits =
      splitOverrides.length > 0 ? splitOverrides : await loadSplits(company.id);
    const rawRecords = buildRecords(factRows, { asOf });
    const adjustedRecords = buildRecords(factRows, {
      asOf,
      adjustShares: buildShareAdjuster(splits),
    });

    console.log(`\n${company.ticker} as of ${asOf}; ${splits.length} split(s)`);
    for (const split of splits) {
      console.log(
        `  split ${split.exDate} ${split.numerator}:${split.denominator}`,
      );
    }
    adjustedRecords.forEach((adjustedRecord, recordIndex) => {
      const rawRecord = rawRecords[recordIndex]!;
      const filed =
        adjustedRecord.provenance.sharesOutstanding?.filed ?? "none";
      const hasJump = (record: typeof rawRecord) =>
        record.issues.some((issue) => issue.code === "SHARES_JUMP");
      console.log(
        `  ${adjustedRecord.periodEnd}  filed ${filed}  raw ${rawRecord.sharesOutstanding}  adjusted ${adjustedRecord.sharesOutstanding}  jump raw/adjusted ${hasJump(rawRecord)}/${hasJump(adjustedRecord)}`,
      );
    });
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
