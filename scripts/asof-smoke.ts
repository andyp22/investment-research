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

const M = (v: number | null) => (v === null ? "null" : (v / 1e6).toFixed(0));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const tagPolicy = args.includes("--strict") ? "strict" : "fallback";
  const given = args.filter((a) => !a.startsWith("--"));
  const dates = given.filter((a) => DATE.test(a));
  const tickers = given
    .filter((a) => !DATE.test(a))
    .map((t) => t.toUpperCase());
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
        records.map((r) => ({
          periodEnd: r.periodEnd,
          rev$M: M(r.revenue),
          ni$M: M(r.netIncome),
          assets$M: M(r.totalAssets),
          cash$M: M(r.cash),
          cashTag: r.provenance.cash?.tags[0]?.slice(0, 24) ?? "-",
          shares_M:
            r.sharesOutstanding === null
              ? "null"
              : (r.sharesOutstanding / 1e6).toFixed(0),
          usableFrom: latestFirstFiled(r, [
            "revenue",
            "netIncome",
            "totalAssets",
          ]),
          usable: r.usable,
          issues: r.issues.map((i) => i.code).join(","),
        })),
      );
      // Look-ahead check: nothing in the output may come from a filing after asOf.
      for (const r of records)
        for (const [field, p] of Object.entries(r.provenance))
          if (p && (p.filed > asOf || p.firstFiled > asOf))
            console.log(
              `LEAK: ${r.periodEnd} ${field} filed ${p.filed} / first ${p.firstFiled} > ${asOf}`,
            );
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
