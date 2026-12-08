/**
 * Print which companies would get price data under the automated selection rules
 * (src/lib/ingest/price-universe.ts). Read-only: no writes, no network.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/price-universe.ts [YYYY-MM-DD] [--universe=sp500] [--reserve=5] [--min-records=3]
 * Default as-of date: today. Run `pnpm run ingest facts --all` first.
 *
 * There is no price_fetch_state table yet, so "fetched this month" is empty here: every company
 * counts as new. Records are built with the fallback tag policy.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import {
  selectPriceUniverse,
  type PriceUniverseCandidate,
} from "../src/lib/ingest/price-universe";
import { buildRecords } from "../src/lib/sec/asof";
import { loadFactRows } from "../src/lib/sec/asof-db";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string): string | undefined =>
    args.find((argument) => argument.startsWith(`--${name}=`))?.split("=")[1];
  const asOf =
    args.find((argument) => DATE.test(argument)) ??
    new Date().toISOString().slice(0, 10);
  const universe = option("universe") ?? "sp500";
  const reserve =
    option("reserve") === undefined ? undefined : Number(option("reserve"));
  const minUsableRecords =
    option("min-records") === undefined
      ? undefined
      : Number(option("min-records"));

  const members = await db
    .select({
      id: schema.companies.id,
      ticker: schema.companies.ticker,
      route: schema.companies.scoringRoute,
    })
    .from(schema.universeMembers)
    .innerJoin(
      schema.companies,
      eq(schema.universeMembers.companyId, schema.companies.id),
    )
    .where(
      and(
        eq(schema.universeMembers.universe, universe),
        isNull(schema.universeMembers.removedOn),
      ),
    );
  const openPositions = await db
    .select({ companyId: schema.positions.companyId })
    .from(schema.positions)
    .where(eq(schema.positions.isOpen, true));
  const heldCompanyIds = new Set(
    openPositions.map((position) => position.companyId),
  );

  console.log(
    `As-of ${asOf}, universe ${universe}: ${members.length} current members.`,
  );

  const candidates: PriceUniverseCandidate[] = [];
  const failures: string[] = [];
  for (const member of members) {
    try {
      const rows = await loadFactRows(member.id);
      candidates.push({
        ticker: member.ticker,
        route: member.route,
        records: buildRecords(rows, {
          asOf,
          numYears: 10,
          tagPolicy: "fallback",
        }),
        hasOpenPosition: heldCompanyIds.has(member.id),
      });
    } catch (error) {
      failures.push(
        `${member.ticker}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const result = selectPriceUniverse(candidates, { reserve, minUsableRecords });

  console.log(
    `\nSelected ${result.budget.selected} symbols (SPY included) of capacity ${result.budget.capacity} (cap ${result.budget.maxSymbols}).`,
  );
  if (result.budget.overCapacity)
    console.log("WARNING: forced symbols alone exceed the capacity.");

  const countsByCode = new Map<string, number>();
  for (const dropped of result.dropped) {
    countsByCode.set(dropped.code, (countsByCode.get(dropped.code) ?? 0) + 1);
  }
  console.log(`\nDropped ${result.dropped.length}:`);
  console.table(Object.fromEntries(countsByCode));
  console.table(
    result.dropped.map((dropped) => ({
      ticker: dropped.ticker,
      code: dropped.code,
      detail: dropped.detail,
    })),
  );

  if (result.alerts.length > 0) {
    console.log("\nAlerts (kept, but worth a look):");
    console.table(
      result.alerts.map((alert) => ({
        ticker: alert.ticker,
        code: alert.code,
        detail: alert.detail,
      })),
    );
  }
  if (failures.length > 0) {
    console.log(
      `\nFAILED for ${failures.length} companies (left out of the selection):`,
    );
    for (const failure of failures.slice(0, 20)) console.log("  " + failure);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
