/**
 * Fetch Tiingo daily prices and corporate actions into the database.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/price-sync.ts [options]
 *
 * Default is a DRY RUN: it prints the plan and sends no request.
 * Options:
 *   --run                  send requests and write to the DB
 *   --only=SPY,AAPL        fetch only these symbols (still guarded by the budget)
 *   --max=N                stop after N requests
 *   --universe=sp500
 *   --force                fetch symbols that already have SPY's newest bar
 *   --allow-month-start    allow a run in the first 3 hours (UTC) of a month
 *
 * Needs TIINGO_API_KEY and DATABASE_URL in .env.local.
 * A full pass is about 10 hours (48 requests/hour). Start it late in the evening Eastern.
 * Safe to stop and start again. The job fetches SPY first. SPY's newest bar is the target date.
 * Symbols that already have the target bar are skipped.
 */
import { db, pool } from "../src/lib/db";
import { runPriceJob } from "../src/lib/ingest/price-job";

const args = process.argv.slice(2);

function flagValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  return args
    .find((argument) => argument.startsWith(prefix))
    ?.slice(prefix.length);
}

async function main(): Promise<void> {
  const apiKey = process.env.TIINGO_API_KEY;
  if (!apiKey) throw new Error("Set TIINGO_API_KEY in .env.local");

  const onlyText = flagValue("only");
  const maxText = flagValue("max");

  if (args.some((argument) => argument.startsWith("--skip-hours"))) {
    throw new Error(
      "--skip-hours is removed. The job now skips symbols that already have SPY's newest bar. Use --force to fetch them anyway.",
    );
  }

  const summary = await runPriceJob(db, {
    apiKey,
    universe: flagValue("universe") ?? "sp500",
    execute: args.includes("--run"),
    onlySymbols: onlyText
      ? onlyText.split(",").map((symbol) => symbol.trim())
      : undefined,
    maxRequests: maxText === undefined ? undefined : Number(maxText),
    forceAll: args.includes("--force"),
    allowMonthStart: args.includes("--allow-month-start"),
  });

  if (summary.stopReason) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
