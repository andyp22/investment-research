/**
 * Print as-of annual records from the DB (sec_facts) for a few tickers and dates.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/asof-smoke.ts [TICKER...] [YYYY-MM-DD...] [--strict]
 * Defaults: AAPL JPM COST, dates 2019-12-31, 2022-12-31 and today.
 */
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { latestFirstFiled } from "../src/lib/sec/asof";
import { getRecordsAsOf } from "../src/lib/sec/asof-db";

const toMillions = (value: number | null) => (value === null ? "null" : (value / 1e6).toFixed(0));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const tagPolicy = args.includes("--strict") ? "strict" : "fallback";
  const given = args.filter((argument) => !argument.startsWith("--"));
  const dates = given.filter((argument) => DATE.test(argument));
  const tickers = given
    .filter((argument) => !DATE.test(argument))
    .map((ticker) => ticker.toUpperCase());
  const today = new Date().toISOString().slice(0, 10);
  const useDates = dates.length ? dates : ["2019-12-31", "2022-12-31", today];
  const useTickers = tickers.length ? tickers : ["AAPL", "JPM", "COST"];
  const yearsArgument = args.find((argument) =>
    argument.startsWith("--years="),
  );
  const numYears = yearsArgument ? Number(yearsArgument.split("=")[1]) : 6;

  for (const ticker of useTickers) {
    const [co] = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(eq(schema.companies.ticker, ticker))
      .limit(1);
    if (!co) {
      console.log(`\n${ticker}: not in companies table`);
      continue;
    }
    for (const asOf of useDates) {
      const records = await getRecordsAsOf(co.id, {
        asOf,
        numYears: numYears,
        tagPolicy,
      });
      console.log(
        `\n=== ${ticker} as of ${asOf} (${tagPolicy}) : ${records.length} records ===`,
      );
      console.table(
        records.map((record) => ({
          periodEnd: record.periodEnd,
          rev$M: toMillions(record.revenue),
          ni$M: toMillions(record.netIncome),
          assets$M: toMillions(record.totalAssets),
          cash$M: toMillions(record.cash),
          cashTag: record.provenance.cash?.tags[0]?.slice(0, 24) ?? "-",
          shares_M:
            record.sharesOutstanding === null
              ? "null"
              : (record.sharesOutstanding / 1e6).toFixed(0),
          usableFrom: latestFirstFiled(record, [
            "revenue",
            "netIncome",
            "totalAssets",
          ]),
          usable: record.usable,
          issues: record.issues.map((issue) => issue.code).join(","),
        })),
      );
      // Look-ahead check: nothing in the output may come from a filing after asOf.
      for (const record of records)
        for (const [field, provenance] of Object.entries(record.provenance))
          if (provenance && (provenance.filed > asOf || provenance.firstFiled > asOf))
            console.log(
              `LEAK: ${record.periodEnd} ${field} filed ${provenance.filed} / first ${provenance.firstFiled} > ${asOf}`,
            );
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
