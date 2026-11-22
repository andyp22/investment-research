import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { companies } from "../src/lib/db/schema";
import { db, pool } from "../src/lib/db";
import {
  ingestCompanyFacts,
  listUniverseCompanies,
} from "../src/lib/ingest/facts";
import { parseUniverseCsv } from "../src/lib/ingest/sp500-csv";
import { ingestUniverse } from "../src/lib/ingest/universe";
import { SecClient, normalizeTicker } from "../src/lib/sec";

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
    const r = await ingestUniverse(db, client, entries);
    console.log(
      `\nLoaded ${r.loaded} companies; marked ${r.removed} as removed.`,
    );
    if (r.duplicateShareClasses.length)
      console.log(
        `Extra share classes (same company): ${r.duplicateShareClasses.join(", ")}`,
      );
    if (r.unresolved.length)
      console.log(`Tickers not found in SEC list: ${r.unresolved.join(", ")}`);
    for (const f of r.failed) console.log(`FAILED ${f.ticker}: ${f.error}`);
    return;
  }

  if (cmd === "facts") {
    const force = args.includes("--force");
    const maxAgeArg = args.find((a) => a.startsWith("--max-age-days="));
    const maxAgeDays = maxAgeArg ? Number(maxAgeArg.split("=")[1]) : 7;
    const tickers = args
      .filter((a) => !a.startsWith("--"))
      .map(normalizeTicker);

    let targets;
    if (args.includes("--all")) {
      const all = await listUniverseCompanies(db);
      const cutoff = Date.now() - maxAgeDays * 86_400_000;
      targets = all.filter(
        (c) => force || !c.lastFetchedAt || c.lastFetchedAt.getTime() < cutoff,
      );
      console.log(
        `${targets.length} of ${all.length} companies need a refresh`,
      );
    } else if (tickers.length > 0) {
      targets = [];
      for (const t of tickers) {
        const [c] = await db
          .select({
            id: companies.id,
            cik: companies.cik,
            ticker: companies.ticker,
          })
          .from(companies)
          .where(eq(companies.ticker, t));
        if (c) targets.push(c);
        else
          console.log(
            `${t}: not in companies table (run the universe step first)`,
          );
      }
    } else {
      console.log(USAGE);
      return;
    }

    let ok = 0;
    const failed: string[] = [];
    for (const [n, c] of targets.entries()) {
      try {
        const r = await ingestCompanyFacts(db, client, c);
        ok++;
        console.log(
          `[${n + 1}/${targets.length}] ${c.ticker}: ${r.rows} rows, latest filing ${r.latestFiled ?? "-"}`,
        );
      } catch (e) {
        failed.push(c.ticker);
        console.log(
          `[${n + 1}/${targets.length}] ${c.ticker}: FAILED ${e instanceof Error ? e.message : e}`,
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
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
