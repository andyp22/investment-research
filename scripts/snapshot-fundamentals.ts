/**
 * Build the fundamentals snapshots for a universe and as-of date: previews the ranking by default and
 * writes to `analysis_snapshots` only with --write.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/snapshot-fundamentals.ts [YYYY-MM-DD] [--universe=sp500] [--strict] [--write]
 * Default as-of date: today (UTC). Needs `companies.gics_sector` (`pnpm run db:push`, `pnpm run ingest universe`)
 * and `pnpm run ingest facts --all`.
 *
 * Without --write nothing is written. With --write, every current universe member gets a row (companies that
 * are not scored get null scores and the reason in `detail`). Re-running the same date and methodology
 * version OVERWRITES that day's rows: bump FUNDAMENTALS_METHODOLOGY_VERSION in src/lib/scoring/ranking.ts
 * when a rule, weight or threshold changes.
 *
 * A past as-of date uses TODAY's GICS sectors and universe membership, so its snapshot is optimistic.
 */
import { pool } from "../src/lib/db";
import { getRecordsAsOf } from "../src/lib/sec/asof-db";
import {
  compareForDisplay,
  FUNDAMENTALS_METHODOLOGY_VERSION,
  IMPROVEMENT_METHOD,
} from "../src/lib/scoring/ranking";
import {
  binLabel,
  countBy,
  legacyOverall,
  parseSnapshotArgs,
  resolution,
} from "../src/lib/scoring/snapshot-report";
import {
  buildFundamentalsSnapshots,
  saveSnapshots,
  type SnapshotEntry,
} from "../src/lib/scoring/snapshot-db";

function summaryRow(entry: SnapshotEntry) {
  const result = entry.result;
  return {
    rank: entry.rank ?? "-",
    ticker: entry.ticker,
    sector: entry.sector ?? "-",
    overall:
      entry.score.overallScore === null
        ? "-"
        : Number(entry.score.overallScore.toFixed(1)),
    quality:
      entry.score.qualityScore === null
        ? "-"
        : Number(entry.score.qualityScore.toFixed(1)),
    improvement:
      entry.score.improvementScore === null
        ? "-"
        : Number(entry.score.improvementScore.toFixed(1)),
    trendPercentiles: Object.values(entry.score.trendPercentiles)
      .map((value) => (value === null ? "-" : String(Math.round(value))))
      .join("/"),
    piotroski: result.scored
      ? `${result.piotroski.score.passedCount}/${result.piotroski.score.computableCount}`
      : "-",
    unchecked: result.scored ? result.uncheckedGates.join(",") || "-" : "-",
    warnings: result.scored ? result.carriedWarnings.join(",") || "-" : "-",
  };
}

async function main(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const { asOf, universe, tagPolicy, write } = parseSnapshotArgs(
    process.argv.slice(2),
    today,
  );

  console.log(
    `Fundamentals snapshot, methodology ${FUNDAMENTALS_METHODOLOGY_VERSION}, as-of ${asOf}, universe ${universe}, ${tagPolicy} tags (${write ? "WRITING" : "dry run"}).`,
  );
  if (asOf < today) {
    console.log(
      "NOTE: a past as-of date uses today's GICS sectors and universe membership; this snapshot is optimistic.",
    );
  }
  const built = await buildFundamentalsSnapshots({ asOf, universe, tagPolicy });

  console.log("\nParameters:");
  console.log(JSON.stringify(built.parameters, null, 2));
  console.log(`Improvement: ${IMPROVEMENT_METHOD}.`);

  const scoredEntries = built.entries.filter((entry) => entry.result.scored);
  console.log(
    `\n${built.entries.length} companies: ${scoredEntries.length} scored, ${built.entries.length - scoredEntries.length} not scored, ${built.candidateCount} candidates.`,
  );
  console.log("\nNot scored, by reason:");
  console.table(
    countBy(
      built.entries.flatMap((entry) =>
        entry.result.scored ? [] : [entry.result.reason],
      ),
    ),
  );
  console.log(
    "Scored but not candidates, by reason (a company can have several):",
  );
  console.table(
    countBy(
      scoredEntries.flatMap((entry) =>
        entry.score.candidate
          ? []
          : entry.score.notCandidateReasons.map(
              (reason) => reason.split(":")[0]!,
            ),
      ),
    ),
  );
  console.log("Failed gates among scored companies:");
  console.table(
    countBy(
      scoredEntries.flatMap((entry) =>
        entry.result.scored ? entry.result.failedGates : [],
      ),
    ),
  );

  const candidates = built.entries.filter((entry) => entry.score.candidate);
  console.log("\nCandidates by overall score (bins of 10):");
  console.table(
    countBy(
      candidates.map((entry) => binLabel(entry.score.overallScore!)),
    ),
  );
  // How many trend percentiles each company has: what a higher minimumImprovementComputable would affect.
  const percentileCount = (entry: SnapshotEntry): number =>
    Object.values(entry.score.trendPercentiles).filter(
      (value) => value !== null,
    ).length;
  console.log("\nTrend percentiles available per company:");
  console.table(
    [4, 3, 2, 1, 0].map((available) => ({
      trendPercentiles: available,
      scoredCompanies: scoredEntries.filter(
        (entry) => percentileCount(entry) === available,
      ).length,
      candidates: candidates.filter(
        (entry) => percentileCount(entry) === available,
      ).length,
    })),
  );
  const minimumPercentiles = built.parameters.ranking.minImprovementComputable;
  const atTheMinimum = candidates.filter(
    (entry) => percentileCount(entry) === minimumPercentiles,
  );
  console.log(
    `Candidates with exactly ${minimumPercentiles} (the minimum; they would stop being candidates if it rose by one): ${atTheMinimum.length}: ${
      atTheMinimum.map((entry) => entry.ticker).join(", ") || "none"
    }`,
  );

  // fundamentals-1 (binary trends, no leverage-gate rule) against this version on the same companies.
  const legacyScores = built.entries.flatMap((entry) => {
    const value = legacyOverall(entry, built.parameters.ranking);
    return value === null ? [] : [value];
  });
  const currentScores = candidates.map((entry) => entry.score.overallScore!);
  console.log(
    "\nResolution of the ranking, fundamentals-1 against this version:",
  );
  console.table([
    resolution("fundamentals-1 (binary trends)", legacyScores),
    resolution(
      `${FUNDAMENTALS_METHODOLOGY_VERSION} (sector percentile trends)`,
      currentScores,
    ),
  ]);
  const droppedByLeverageRule = built.entries.filter(
    (entry) =>
      legacyOverall(entry, built.parameters.ranking) !== null &&
      !entry.score.candidate &&
      entry.score.notCandidateReasons.some((reason) =>
        reason.startsWith("NO_LEVERAGE_GATE_CHECKED"),
      ),
  );
  console.log(
    `Dropped by the leverage-gate rule (both interest_coverage and debt_to_assets unchecked): ${droppedByLeverageRule.length}: ${
      droppedByLeverageRule.map((entry) => entry.ticker).join(", ") || "none"
    }`,
  );

  if (droppedByLeverageRule.length > 0) {
    // Is a missing debt tag "no debt" or "debt not tagged"? Show the balance sheet of each dropped company.
    const positionByTicker = new Map(
      built.entries.map((entry, position) => [entry.ticker, position]),
    );
    const inMillions = (value: number | null): number | string =>
      value === null ? "-" : Number((value / 1e6).toFixed(0));
    const facts = [];
    for (const entry of droppedByLeverageRule) {
      const companyId =
        built.rows[positionByTicker.get(entry.ticker)!]!.companyId;
      const records = await getRecordsAsOf(companyId, {
        asOf,
        numYears: 10,
        tagPolicy,
      });
      const newest = records[records.length - 1];
      if (!newest) continue;
      facts.push({
        ticker: entry.ticker,
        sector: entry.sector ?? "-",
        periodEnd: newest.periodEnd,
        assets$M: inMillions(newest.totalAssets),
        liabilities$M: inMillions(newest.totalLiabilities),
        liabilitiesToAssets:
          newest.totalAssets &&
          newest.totalAssets > 0 &&
          newest.totalLiabilities !== null
            ? Number((newest.totalLiabilities / newest.totalAssets).toFixed(2))
            : "-",
        cash$M: inMillions(newest.cash),
        ebit$M: inMillions(newest.ebit),
        interestExpense$M: inMillions(newest.interestExpense),
        totalDebt$M: inMillions(newest.totalDebt),
      });
    }
    console.log(
      "\nCompanies dropped by the leverage-gate rule: newest balance sheet (all have no tagged debt):",
    );
    console.table(facts);
  }

  const asRankEntry = (entry: SnapshotEntry) => ({
    key: entry.ticker,
    overallScore: entry.score.overallScore,
    qualityScore: entry.score.qualityScore,
    uncheckedGateCount: entry.result.scored
      ? entry.result.uncheckedGates.length
      : null,
    piotroskiComputable: entry.result.scored
      ? entry.result.piotroski.score.computableCount
      : null,
  });
  const ordered = [...candidates].sort((first, second) =>
    compareForDisplay(asRankEntry(first), asRankEntry(second)),
  );
  console.log("\nTop 25 candidates:");
  console.table(ordered.slice(0, 25).map(summaryRow));
  console.log("Bottom 10 candidates:");
  console.table(ordered.slice(-10).map(summaryRow));
  const sectorCounts = countBy(
    candidates.map((entry) => entry.sector ?? "(unknown)"),
  );
  console.log("Candidates by sector:");
  console.table(sectorCounts);

  if (write) {
    const saved = await saveSnapshots(built.rows);
    console.log(
      `\nWrote ${saved} rows to analysis_snapshots (upsert on company, as-of date, methodology version).`,
    );
  } else {
    console.log("\nDry run: nothing written. Add --write to save these rows.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
