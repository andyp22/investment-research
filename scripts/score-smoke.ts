/**
 * Print fundamentals signals for a few tickers and an as-of date, and cross-check our Piotroski signals
 * against fin-ratios' piotroskiFScore. Read-only.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/score-smoke.ts [TICKER...] [YYYY-MM-DD] [--strict]
 * Defaults: AAPL COST HD KO VRT, as-of today.
 *
 * The library comparison feeds it our total debt as long-term debt and the same share count in both years,
 * so its no_dilution is meaningless and ignored. Any other mismatch is a difference in formula or
 * input choice to investigate, not proof that either side is wrong.
 */
import { eq } from "drizzle-orm";
import { piotroskiFScore } from "fin-ratios";
import { db, pool, schema } from "../src/lib/db";
import { latestFirstFiled } from "../src/lib/sec/asof";
import { getRecordsAsOf } from "../src/lib/sec/asof-db";
import { evaluateAltmanPrime } from "../src/lib/scoring/altman";
import { checkEligibility } from "../src/lib/scoring/eligibility";
import {
  evaluatePiotroski,
  scorePiotroski,
} from "../src/lib/scoring/piotroski";
import { evaluateSafetyGates } from "../src/lib/scoring/safety-gates";
import type { ScoreSignal } from "../src/lib/scoring/types";
import type { AnnualRecord } from "../src/lib/sec/types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function printSignals(title: string, signals: ScoreSignal[]): void {
  console.log(`\n${title}`);
  console.table(
    signals.map((signal) => ({
      signal: signal.name,
      status: signal.status,
      value: signal.value === null ? "-" : Number(signal.value.toFixed(4)),
      reason: signal.reason.slice(0, 90),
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

  for (const ticker of useTickers) {
    const [company] = await db
      .select({ id: schema.companies.id, route: schema.companies.scoringRoute })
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
      `\n=== ${ticker} as of ${asOf} (${tagPolicy}, route ${company.route}) ===`,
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

    const gateSignals = evaluateSafetyGates(newest);
    const altmanSignal = evaluateAltmanPrime(newest);
    const piotroskiSignals = evaluatePiotroski(newest, prior);
    printSignals("Safety gates", [...gateSignals, altmanSignal]);
    printSignals("Piotroski", piotroskiSignals);
    const score = scorePiotroski(piotroskiSignals);
    console.log(
      `  Piotroski: ${score.passedCount} of ${score.computableCount} computable tests passed`,
    );
    if (prior) compareWithLibrary(newest, prior, piotroskiSignals);

    const everySignal = [...gateSignals, altmanSignal, ...piotroskiSignals];
    const fieldsUsed = [
      ...new Set(everySignal.flatMap((signal) => signal.fieldsUsed)),
    ];
    const firstPublic = latestFirstFiled(newest, fieldsUsed);
    console.log(`  Inputs first public on: ${firstPublic ?? "unknown"}`);
    if (firstPublic && firstPublic > asOf)
      console.log(`  LEAK: inputs first public ${firstPublic} > ${asOf}`);
    const carried = newest.issues.filter((issue) =>
      ["TAG_SWITCH", "TAG_GAP", "LIABILITIES_DERIVED", "SHARES_JUMP"].includes(
        issue.code,
      ),
    );
    if (carried.length > 0)
      console.log(
        `  Carried warnings: ${[...new Set(carried.map((issue) => issue.code))].join(", ")}`,
      );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
