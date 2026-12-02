/**
 * Print fundamentals signals for a few tickers and an as-of date, and cross-check our Piotroski signals
 * against fin-ratios' piotroskiFScore. Read-only.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/score-smoke.ts [TICKER...] [YYYY-MM-DD] [--strict]
 * Defaults: AAPL COST HD KO VRT, as-of today.
 * Needs `companies.gics_sector`: run `pnpm run db:push` and `pnpm run ingest universe` first.
 *
 * The current-ratio and interest-coverage gates compare each company with the median of its GICS sector, so
 * the script first builds the sector benchmarks over the whole universe (a minute or so).
 *
 * The library comparison feeds it our total debt as long-term debt and the same share count in both years,
 * so its no_dilution is meaningless and ignored. Any other mismatch is a difference in formula or
 * input choice to investigate, not proof that either side is wrong.
 */
import { eq } from "drizzle-orm";
import { piotroskiFScore } from "fin-ratios";
import { db, pool, schema } from "../src/lib/db";
import { checkEligibility } from "../src/lib/scoring/eligibility";
import { computeFundamentals } from "../src/lib/scoring/fundamentals";
import { benchmarksForSector } from "../src/lib/scoring/peers";
import { loadPeerBenchmarks } from "../src/lib/scoring/peers-db";
import type { ScoreSignal } from "../src/lib/scoring/types";
import { getRecordsAsOf } from "../src/lib/sec/asof-db";
import type { AnnualRecord } from "../src/lib/sec/types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function printSignals(title: string, signals: ScoreSignal[]): void {
  console.log(`\n${title}`);
  console.table(
    signals.map((signal) => ({
      signal: signal.name,
      status: signal.status,
      value: signal.value === null ? "-" : Number(signal.value.toFixed(4)),
      reason: signal.reason.slice(0, 110),
    })),
  );
  for (const signal of signals)
    for (const caveat of signal.caveats ?? [])
      console.log(`  CAVEAT (${signal.name}): ${caveat}`);
}

/** Run the library's Piotroski on the same two records and report disagreements with our signals. */
function compareWithLibrary(
  current: AnnualRecord,
  prior: AnnualRecord,
  ourSignals: ScoreSignal[],
): void {
  const requiredFields = [
    "netIncome",
    "totalAssets",
    "operatingCashFlow",
    "totalDebt",
    "currentAssets",
    "currentLiabilities",
    "grossProfit",
    "revenue",
  ] as const;
  const missing = requiredFields.filter(
    (field) => current[field] === null || prior[field] === null,
  );
  if (missing.length > 0) {
    console.log(
      `  Library cross-check skipped: missing ${missing.join(", ")}.`,
    );
    return;
  }
  const library = piotroskiFScore({
    current: {
      netIncome: current.netIncome!,
      totalAssets: current.totalAssets!,
      operatingCashFlow: current.operatingCashFlow!,
      longTermDebt: current.totalDebt!,
      currentAssets: current.currentAssets!,
      currentLiabilities: current.currentLiabilities!,
      sharesOutstanding: 1,
      grossProfit: current.grossProfit!,
      revenue: current.revenue!,
    },
    prior: {
      netIncome: prior.netIncome!,
      totalAssets: prior.totalAssets!,
      longTermDebt: prior.totalDebt!,
      currentAssets: prior.currentAssets!,
      currentLiabilities: prior.currentLiabilities!,
      sharesOutstanding: 1,
      grossProfit: prior.grossProfit!,
      revenue: prior.revenue!,
    },
  });
  const librarySignals = library.signals as Record<string, boolean>;
  const disagreements = ourSignals
    .filter(
      (signal) =>
        signal.name !== "no_dilution" && signal.status !== "not_computable",
    )
    .filter(
      (signal) => (signal.status === "pass") !== librarySignals[signal.name],
    )
    .map(
      (signal) =>
        `${signal.name}: ours ${signal.status}, library ${librarySignals[signal.name]}`,
    );
  console.log(
    disagreements.length === 0
      ? "  Library cross-check: all computed signals agree."
      : `  Library cross-check DISAGREES on: ${disagreements.join("; ")}`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const tagPolicy = args.includes("--strict") ? "strict" : "fallback";
  const given = args.filter((argument) => !argument.startsWith("--"));
  const asOf =
    given.find((argument) => DATE_PATTERN.test(argument)) ??
    new Date().toISOString().slice(0, 10);
  const tickers = given
    .filter((argument) => !DATE_PATTERN.test(argument))
    .map((ticker) => ticker.toUpperCase());
  const useTickers = tickers.length
    ? tickers
    : ["AAPL", "COST", "HD", "KO", "VRT"];

  console.log(`Building sector benchmarks for ${asOf}...`);
  const benchmarkTable = await loadPeerBenchmarks({ asOf, tagPolicy });
  console.log("Sector medians (companies with a computable value):");
  console.table(
    [...benchmarkTable.currentRatio.keys()].sort().map((sector) => {
      const currentRatio = benchmarkTable.currentRatio.get(sector)!;
      const coverage = benchmarkTable.interestCoverage.get(sector);
      return {
        sector,
        currentRatioCompanies: currentRatio.count,
        currentRatioMedian: Number(currentRatio.median.toFixed(2)),
        coverageCompanies: coverage?.count ?? 0,
        coverageMedian: coverage ? Number(coverage.median.toFixed(2)) : "-",
      };
    }),
  );

  for (const ticker of useTickers) {
    const [company] = await db
      .select({
        id: schema.companies.id,
        route: schema.companies.scoringRoute,
        sector: schema.companies.gicsSector,
      })
      .from(schema.companies)
      .where(eq(schema.companies.ticker, ticker))
      .limit(1);
    if (!company) {
      console.log(`\n${ticker}: not in companies table`);
      continue;
    }
    const records = await getRecordsAsOf(company.id, {
      asOf,
      numYears: 10,
      tagPolicy,
    });
    const eligibility = checkEligibility(company.route, records);
    console.log(
      `\n=== ${ticker} as of ${asOf} (${tagPolicy}, route ${company.route}, sector ${company.sector ?? "unknown"}) ===`,
    );
    if (!eligibility.eligible) {
      console.log(
        `  Not scored: ${eligibility.reason}. ${eligibility.message}`,
      );
      continue;
    }

    const newest = eligibility.newestRecord;
    const index = eligibility.usableRecords.indexOf(newest);
    const prior = index > 0 ? eligibility.usableRecords[index - 1]! : null;
    console.log(
      `  Newest record ${newest.periodEnd}; prior ${prior?.periodEnd ?? "none"}`,
    );

    const fundamentals = computeFundamentals(company.route, records, {
      peerBenchmarks: benchmarksForSector(benchmarkTable, company.sector),
    });
    if (!fundamentals.scored) continue; // cannot happen: eligibility was checked above

    printSignals("Safety gates", fundamentals.gates);
    printSignals("Informational (not gates)", fundamentals.informational);
    printSignals("Piotroski", fundamentals.piotroski.signals);
    console.log(
      `  Piotroski: ${fundamentals.piotroski.score.passedCount} of ${fundamentals.piotroski.score.computableCount} computable tests passed`,
    );
    if (prior)
      compareWithLibrary(newest, prior, fundamentals.piotroski.signals);
    printSignals("Improvement (3-year trend)", fundamentals.improvement);
    console.log(
      `  Failed gates: ${fundamentals.failedGates.join(", ") || "none"}`,
    );
    console.log(
      `  Gates not checked: ${fundamentals.uncheckedGates.join(", ") || "none"}`,
    );
    const firstPublic = fundamentals.inputsFirstPublicOn;
    console.log(
      `  Inputs first public on (all records used): ${firstPublic ?? "unknown"}`,
    );
    if (firstPublic && firstPublic > asOf)
      console.log(`  LEAK: inputs first public ${firstPublic} > ${asOf}`);
    if (fundamentals.carriedWarnings.length > 0)
      console.log(
        `  Carried warnings: ${fundamentals.carriedWarnings.join(", ")}`,
      );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
