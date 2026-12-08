import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { companies } from "../src/lib/db/schema";
import { db, pool } from "../src/lib/db";
import {
  ingestCompanyFacts,
  listUniverseCompanies,
} from "../src/lib/ingest/facts";
import { parseFactsArgs, selectStaleCompanies } from "../src/lib/cli/ingest-args";
import { parseUniverseCsv } from "../src/lib/ingest/sp500-csv";
import { ingestUniverse } from "../src/lib/ingest/universe";
import { SecClient } from "../src/lib/sec";

const USAGE = `Usage:
  npm run ingest -- universe [path/to/sp500.csv]     Load the S&P 500 list (default data/sp500.csv)
  npm run ingest -- facts TICKER [TICKER...]         Fetch SEC facts for specific tickers
  npm run ingest -- facts --all [--max-age-days=7] [--force]

  pnpm ingest universe [path/to/sp500_companies.csv]     Load the S&P 500 list (default data/sp500_companies.csv)
  pnpm ingest facts TICKER [TICKER...]         Fetch SEC facts for specific tickers
  pnpm ingest facts --all [--max-age-days=7] [--force]
`;

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const userAgent = process.env.SEC_USER_AGENT;
  if (!userAgent)
    throw new Error('Set SEC_USER_AGENT, e.g. "Jane Doe jane@example.com"');
  const client = new SecClient({ userAgent });

  if (cmd === "universe") {
    const path = args[0] ?? "data/sp500_companies.csv";
    const entries = parseUniverseCsv(readFileSync(path, "utf8"));
    console.log(`Read ${entries.length} rows from ${path}`);
    const result = await ingestUniverse(db, client, entries);
    console.log(
      `\nLoaded ${result.loaded} companies; marked ${result.removed} as removed.`,
    );
    if (result.duplicateShareClasses.length)
      console.log(
        `Extra share classes (same company): ${result.duplicateShareClasses.join(", ")}`,
      );
    if (result.unresolved.length)
      console.log(`Tickers not found in SEC list: ${result.unresolved.join(", ")}`);
    for (const failure of result.failed) console.log(`FAILED ${failure.ticker}: ${failure.error}`);
    return;
  }

  if (cmd === "facts") {
    const { all: refreshAll, force, maxAgeDays, tickers } = parseFactsArgs(args);

    let targets;
    if (refreshAll) {
      const all = await listUniverseCompanies(db);
      targets = selectStaleCompanies(all, { force, maxAgeDays, now: Date.now() });
      console.log(
        `${targets.length} of ${all.length} companies need a refresh`,
      );
    } else if (tickers.length > 0) {
      targets = [];
      for (const ticker of tickers) {
        const [company] = await db
          .select({
            id: companies.id,
            cik: companies.cik,
            ticker: companies.ticker,
          })
          .from(companies)
          .where(eq(companies.ticker, ticker));
        if (company) targets.push(company);
        else
          console.log(
            `${ticker}: not in companies table (run the universe step first)`,
          );
      }
    } else {
      console.log(USAGE);
      return;
    }

    let ok = 0;
    const failed: string[] = [];
    for (const [position, company] of targets.entries()) {
      try {
        const result = await ingestCompanyFacts(db, client, company);
        ok++;
        console.log(
          `[${position + 1}/${targets.length}] ${company.ticker}: ${result.rows} rows, latest filing ${result.latestFiled ?? "-"}`,
        );
      } catch (error) {
        failed.push(company.ticker);
        console.log(
          `[${position + 1}/${targets.length}] ${company.ticker}: FAILED ${error instanceof Error ? error.message : error}`,
        );
      }
    }
    console.log(
      `\nDone: ${ok} ok, ${failed.length} failed${failed.length ? ` (${failed.join(", ")})` : ""}`,
    );
    return;
  }

  console.log(USAGE);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
