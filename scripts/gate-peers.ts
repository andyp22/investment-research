/**
 * How the safety gates fail by peer group, to choose how sector-relative gates should work. Read-only.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/gate-peers.ts [YYYY-MM-DD] [--universe=sp500]
 *     [--sectors=data/sp500_companies.csv] [--relative=0.5] [--min-peers=5] [--bottom=0.25]
 * Default as-of date: today. Run `pnpm run ingest facts --all` first. Needs `companies.gics_sector`
 * (`pnpm run db:push`, then `pnpm run ingest universe`).
 *
 * Population: industrial companies that checkEligibility accepts, newest record, fallback tag policy,
 * the real gate code. The current-ratio gate uses the GICS-sector benchmark (as in scoring).
 * GICS sub-industry comes from the constituents CSV and SIC from the companies table, only to compare
 * peer definitions for the current ratio.
 *
 * Sections:
 *   0. stored route versus classify() with GICS
 *   1. gate failures by GICS sector
 *   2. current ratio against peers under three peer definitions, and the lowest 25
 *   3. interest coverage and Altman Z' against sector peers: absolute rule, relative rules and their
 *      combination ("absolute fail AND in the bottom share of its sector"), with the flagged names
 *   4. which weighted Altman Z' term drags the flagged companies, with a counterfactual (the term replaced
 *      by the median of the companies outside the distress zone)
 *   5. the companies with non-positive equity: equity, retained earnings, assets, profitability, gate status
 * The interest-coverage gate in section 1 now uses the scoring rule: fail only below the absolute floor AND
 * below 0.5 x the sector median. It should equal the "absolute fail AND below 0.5 x sector median" row of
 * section 3.
 */
import { existsSync, readFileSync } from "node:fs";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { classify } from "../src/lib/ingest/classify";
import { parseCsv } from "../src/lib/ingest/sp500-csv";
import {
  ALTMAN_PRIME_COEFFICIENTS,
  ALTMAN_PRIME_DISTRESS_BELOW,
  computeAltmanPrime,
  evaluateAltmanPrime,
} from "../src/lib/scoring/altman";
import { checkEligibility } from "../src/lib/scoring/eligibility";
import {
  benchmarksForSector,
  buildPeerBenchmarks,
  medianOf,
} from "../src/lib/scoring/peers";
import {
  DEFAULT_SAFETY_THRESHOLDS,
  currentRatioOf,
  evaluateSafetyGates,
  interestCoverageOf,
} from "../src/lib/scoring/safety-gates";
import { buildRecords } from "../src/lib/sec/asof";
import { loadFactRows } from "../src/lib/sec/asof-db";
import { normalizeTicker } from "../src/lib/sec/client";
import type { AnnualRecord } from "../src/lib/sec/types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GATE_NAMES = [
  "positive_equity_or_profitable",
  "interest_coverage",
  "debt_to_assets",
  "current_ratio_vs_peers",
  "operating_cash_flow_positive",
  "altman_z_prime",
];

interface CompanyRow {
  ticker: string;
  sic: string | null;
  sector: string | null;
  subIndustry: string | null;
  currentRatio: number | null;
  /** Null when unknown or when interest expense is zero. */
  interestCoverage: number | null;
  altmanZ: number | null;
  /** The five weighted Altman Z' terms (coefficient x component), in ALTMAN_TERMS order; null when not computable. */
  altmanTerms: number[] | null;
  gateStatuses: Record<string, string>;
  /** The newest annual record the gates were evaluated on. */
  record: AnnualRecord;
}

const ALTMAN_TERMS = [
  { label: "X1 working capital / assets", key: "workingCapitalToAssets" },
  { label: "X2 retained earnings / assets", key: "retainedEarningsToAssets" },
  { label: "X3 EBIT / assets", key: "ebitToAssets" },
  { label: "X4 equity / liabilities", key: "bookEquityToLiabilities" },
  { label: "X5 revenue / assets", key: "salesToAssets" },
] as const;

function weightedAltmanTerms(record: AnnualRecord): number[] | null {
  const outcome = computeAltmanPrime(record);
  if (!outcome.computed) return null;
  return ALTMAN_TERMS.map(
    (term) =>
      ALTMAN_PRIME_COEFFICIENTS[term.key] * outcome.result.components[term.key],
  );
}

interface Gics {
  sector: string;
  subIndustry: string;
}

const normalizeHeaderName = (name: string): string =>
  name.trim().toLowerCase().replace(/[_-]+/g, " ");

/** GICS sector and sub-industry by ticker, reading either "GICS Sector" or "gics_sector" style headers. */
function loadGicsByTicker(csvPath: string): Map<string, Gics> | null {
  if (!existsSync(csvPath)) return null;
  const rows = parseCsv(readFileSync(csvPath, "utf8"));
  const header = (rows[0] ?? []).map(normalizeHeaderName);
  const tickerColumn = header.indexOf("symbol");
  const sectorColumn = header.indexOf("gics sector");
  const subIndustryColumn = header.indexOf("gics sub industry");
  if (tickerColumn < 0 || sectorColumn < 0 || subIndustryColumn < 0)
    return null;
  const byTicker = new Map<string, Gics>();
  for (const row of rows.slice(1)) {
    const ticker = row[tickerColumn]?.trim();
    if (!ticker) continue;
    byTicker.set(normalizeTicker(ticker), {
      sector: row[sectorColumn]?.trim() ?? "",
      subIndustry: row[subIndustryColumn]?.trim() ?? "",
    });
  }
  return byTicker;
}

function groupBy<Item>(
  items: Item[],
  keyOf: (item: Item) => string | null,
): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const members = groups.get(key) ?? [];
    members.push(item);
    groups.set(key, members);
  }
  return groups;
}

const percent = (count: number, total: number): string =>
  total === 0 ? "-" : `${((100 * count) / total).toFixed(1)}%`;

/** Share of the group strictly below this value (0 = lowest). */
const shareBelow = (values: number[], value: number): number =>
  values.filter((other) => other < value).length / values.length;

/** "failed/computable" for one gate over a set of companies. */
function failureCell(rows: CompanyRow[], gateName: string): string {
  const computable = rows.filter((row) => {
    const status = row.gateStatuses[gateName];
    return status === "pass" || status === "fail";
  });
  const failed = computable.filter(
    (row) => row.gateStatuses[gateName] === "fail",
  );
  return `${failed.length}/${computable.length}`;
}

function medianCurrentRatio(rows: CompanyRow[]): number | string {
  const ratios = rows.flatMap((row) =>
    row.currentRatio === null ? [] : [row.currentRatio],
  );
  return ratios.length ? Number(medianOf(ratios).toFixed(2)) : "-";
}

interface PeerDefinition {
  label: string;
  shortName: string;
  groupKey: (row: CompanyRow) => string | null;
}

const PEER_DEFINITIONS: PeerDefinition[] = [
  {
    label: "GICS sector",
    shortName: "sector",
    groupKey: (row) => row.sector || null,
  },
  {
    label: "GICS sub-industry",
    shortName: "subIndustry",
    groupKey: (row) => row.subIndustry || null,
  },
  {
    label: "SIC major group (2 digits)",
    shortName: "sic",
    groupKey: (row) => (row.sic ? row.sic.slice(0, 2) : null),
  },
];

interface MetricDefinition {
  name: string;
  valueOf: (row: CompanyRow) => number | null;
  isAbsoluteFail: (value: number) => boolean;
  absoluteLabel: string;
  /** "Below X times the median" only makes sense for metrics that are positive for healthy companies. */
  usesRatioToMedian: boolean;
}

const METRICS: MetricDefinition[] = [
  {
    name: "interest_coverage",
    valueOf: (row) => row.interestCoverage,
    isAbsoluteFail: (value) =>
      value < DEFAULT_SAFETY_THRESHOLDS.minInterestCoverage,
    absoluteLabel: `absolute fail (below ${DEFAULT_SAFETY_THRESHOLDS.minInterestCoverage})`,
    usesRatioToMedian: true,
  },
  {
    name: "altman_z_prime",
    valueOf: (row) => row.altmanZ,
    isAbsoluteFail: (value) => value < ALTMAN_PRIME_DISTRESS_BELOW,
    absoluteLabel: `absolute fail (distress, below ${ALTMAN_PRIME_DISTRESS_BELOW})`,
    usesRatioToMedian: false,
  },
];

interface MetricOutcome {
  row: CompanyRow;
  value: number;
  sectorMedian: number;
  absoluteFail: boolean;
  belowMedianShare: boolean;
  bottomOfSector: boolean;
}

/** Outcomes for companies whose sector has at least `minimumPeers` computable values for the metric. */
function evaluateMetric(
  rows: CompanyRow[],
  metric: MetricDefinition,
  settings: {
    minimumPeers: number;
    relativeLimit: number;
    bottomLimit: number;
  },
): { outcomes: MetricOutcome[]; computable: number } {
  const computable = rows.flatMap((row) => {
    const value = metric.valueOf(row);
    return value === null ? [] : [{ row, value }];
  });
  const outcomes: MetricOutcome[] = [];
  for (const items of groupBy(computable, (item) => item.row.sector).values()) {
    if (items.length < settings.minimumPeers) continue;
    const values = items.map((item) => item.value);
    const sectorMedian = medianOf(values);
    for (const item of items) {
      outcomes.push({
        row: item.row,
        value: item.value,
        sectorMedian,
        absoluteFail: metric.isAbsoluteFail(item.value),
        belowMedianShare:
          metric.usesRatioToMedian &&
          sectorMedian > 0 &&
          item.value < settings.relativeLimit * sectorMedian,
        bottomOfSector: shareBelow(values, item.value) < settings.bottomLimit,
      });
    }
  }
  return { outcomes, computable: computable.length };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string): string | undefined =>
    args.find((argument) => argument.startsWith(`--${name}=`))?.split("=")[1];
  const asOf =
    args.find((argument) => DATE_PATTERN.test(argument)) ??
    new Date().toISOString().slice(0, 10);
  const universe = option("universe") ?? "sp500";
  const sectorsPath = option("sectors") ?? "data/sp500_companies.csv";
  const relativeLimit = Number(option("relative") ?? 0.5);
  const minimumPeers = Number(option("min-peers") ?? 5);
  const bottomLimit = Number(option("bottom") ?? 0.25);

  const gicsByTicker = loadGicsByTicker(sectorsPath);
  const members = await db
    .select({
      id: schema.companies.id,
      ticker: schema.companies.ticker,
      route: schema.companies.scoringRoute,
      sic: schema.companies.sic,
      gicsSector: schema.companies.gicsSector,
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

  // Pass 1: eligible industrial companies and their newest records.
  const candidates: {
    ticker: string;
    sic: string | null;
    sector: string | null;
    subIndustry: string | null;
    record: AnnualRecord;
  }[] = [];
  const ineligible: Record<string, number> = {};
  const failures: string[] = [];
  for (const member of members) {
    if (member.route !== "industrial") continue;
    try {
      const records = buildRecords(await loadFactRows(member.id), {
        asOf,
        numYears: 10,
        tagPolicy: "fallback",
      });
      const eligibility = checkEligibility(member.route, records);
      if (!eligibility.eligible) {
        ineligible[eligibility.reason] =
          (ineligible[eligibility.reason] ?? 0) + 1;
        continue;
      }
      const gics = gicsByTicker?.get(member.ticker);
      candidates.push({
        ticker: member.ticker,
        sic: member.sic,
        sector: member.gicsSector || gics?.sector || null,
        subIndustry: gics?.subIndustry || null,
        record: eligibility.newestRecord,
      });
    } catch (error) {
      failures.push(
        `${member.ticker}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // Pass 2: sector benchmarks, then the real gates with them.
  const benchmarkTable = buildPeerBenchmarks(
    candidates.map((candidate) => ({
      sector: candidate.sector,
      currentRatio: currentRatioOf(candidate.record),
      interestCoverage: interestCoverageOf(candidate.record),
    })),
    minimumPeers,
  );
  const rows: CompanyRow[] = candidates.map((candidate) => {
    const signals = [
      ...evaluateSafetyGates(
        candidate.record,
        DEFAULT_SAFETY_THRESHOLDS,
        benchmarksForSector(benchmarkTable, candidate.sector),
      ),
      evaluateAltmanPrime(candidate.record),
    ];
    const valueOf = (name: string) =>
      signals.find((signal) => signal.name === name)?.value ?? null;
    return {
      ticker: candidate.ticker,
      sic: candidate.sic,
      sector: candidate.sector,
      subIndustry: candidate.subIndustry,
      currentRatio: currentRatioOf(candidate.record),
      interestCoverage: valueOf("interest_coverage"),
      altmanZ: valueOf("altman_z_prime"),
      altmanTerms: weightedAltmanTerms(candidate.record),
      record: candidate.record,
      gateStatuses: Object.fromEntries(
        signals.map((signal) => [signal.name, signal.status]),
      ),
    };
  });

  console.log(
    `As-of ${asOf}, universe ${universe}: ${rows.length} industrial companies eligible for scoring. ` +
      `Not eligible: ${JSON.stringify(ineligible)}. ` +
      `Sector from the database, sub-industry from ${gicsByTicker ? sectorsPath : "(CSV not found: sub-industry skipped)"}.`,
  );

  // 0. Does the stored route agree with classify() when the GICS sector is available?
  const sectorByTicker = new Map(
    members.map((member) => [
      member.ticker,
      member.gicsSector || gicsByTicker?.get(member.ticker)?.sector || null,
    ]),
  );
  const disagreements = members.flatMap((member) => {
    const sector = sectorByTicker.get(member.ticker) ?? null;
    if (sector === null) return [];
    const routeWithGics = classify({ sic: member.sic, gicsSector: sector });
    return routeWithGics === member.route
      ? []
      : [
          {
            ticker: member.ticker,
            storedRoute: member.route,
            routeWithGics,
            gicsSector: sector,
            sic: member.sic ?? "-",
          },
        ];
  });
  console.log(
    `\nStored scoring route versus classify() with the GICS sector: ${disagreements.length} of ${members.length} companies differ.`,
  );
  if (disagreements.length > 0) console.table(disagreements);

  // 1. Gate failures by sector.
  console.log(
    "\nGate failures by GICS sector (failed / computable; current_ratio_vs_peers and interest_coverage use the sector benchmarks; altman_z_prime is informational since 2026-11-28 and shown for reference):",
  );
  const bySector = groupBy(rows, (row) => row.sector ?? "(unknown)");
  console.table([
    ...[...bySector.entries()]
      .sort(([firstName], [secondName]) => (firstName < secondName ? -1 : 1))
      .map(([sector, sectorRows]) => ({
        sector,
        companies: sectorRows.length,
        medianCurrentRatio: medianCurrentRatio(sectorRows),
        ...Object.fromEntries(
          GATE_NAMES.map((gateName) => [
            gateName,
            failureCell(sectorRows, gateName),
          ]),
        ),
      })),
    {
      sector: "ALL",
      companies: rows.length,
      medianCurrentRatio: medianCurrentRatio(rows),
      ...Object.fromEntries(
        GATE_NAMES.map((gateName) => [gateName, failureCell(rows, gateName)]),
      ),
    },
  ]);

  // 2. Current ratio against peers under each peer definition.
  const computableRows = rows.filter(
    (row): row is CompanyRow & { currentRatio: number } =>
      row.currentRatio !== null,
  );
  const peerStats = PEER_DEFINITIONS.map((definition) => {
    const medians = new Map<string, { count: number; median: number }>();
    for (const [key, groupRows] of groupBy(
      computableRows,
      definition.groupKey,
    )) {
      medians.set(key, {
        count: groupRows.length,
        median: medianOf(groupRows.map((row) => row.currentRatio)),
      });
    }
    return { definition, medians };
  });

  console.log(
    `\nCurrent ratio relative to peers (flag: ratio < ${relativeLimit} x group median, groups with at least ${minimumPeers} companies):`,
  );
  console.table(
    peerStats.map(({ definition, medians }) => {
      const covered = computableRows.filter((row) => {
        const key = definition.groupKey(row);
        return key !== null && (medians.get(key)?.count ?? 0) >= minimumPeers;
      });
      const flagged = covered.filter((row) => {
        const stats = medians.get(definition.groupKey(row)!)!;
        return row.currentRatio < relativeLimit * stats.median;
      });
      return {
        peerDefinition: definition.label,
        groups: medians.size,
        groupsWithEnoughPeers: [...medians.values()].filter(
          (stats) => stats.count >= minimumPeers,
        ).length,
        companiesCovered: `${covered.length}/${computableRows.length}`,
        flagged: flagged.length,
        flaggedShareOfCovered: percent(flagged.length, covered.length),
      };
    }),
  );
  console.log(
    `For comparison, absolute cutoffs on the same companies: below 1.0: ${
      computableRows.filter((row) => row.currentRatio < 1).length
    }, below 0.5: ${computableRows.filter((row) => row.currentRatio < 0.5).length} of ${computableRows.length}.`,
  );

  console.log(
    "\nLowest 25 current ratios (peers = group size; rel = ratio / group median; FLAG = below the relative limit; n<min = too few peers):",
  );
  console.table(
    [...computableRows]
      .sort((first, second) => first.currentRatio - second.currentRatio)
      .slice(0, 25)
      .map((row) => {
        const detail: Record<string, string | number> = {
          ticker: row.ticker,
          currentRatio: Number(row.currentRatio.toFixed(2)),
          sector: row.sector ?? "-",
        };
        for (const { definition, medians } of peerStats) {
          const key = definition.groupKey(row);
          const stats = key === null ? undefined : medians.get(key);
          detail[`${definition.shortName}Peers`] = stats?.count ?? 0;
          if (!stats || stats.count < minimumPeers) {
            detail[`${definition.shortName}Rel`] = "n<min";
          } else {
            const relative = row.currentRatio / stats.median;
            detail[`${definition.shortName}Rel`] =
              `${relative.toFixed(2)}${relative < relativeLimit ? " FLAG" : ""}`;
          }
        }
        return detail;
      }),
  );

  // 3. Interest coverage and Altman Z' against sector peers.
  const bottomLabel = `${(bottomLimit * 100).toFixed(0)}%`;
  console.log(
    `\nInterest coverage and Altman Z' against sector peers (sectors with at least ${minimumPeers} computable companies; ` +
      `bottom = the lowest ${bottomLabel} of the sector):`,
  );
  const evaluations = METRICS.map((metric) => ({
    metric,
    ...evaluateMetric(rows, metric, {
      minimumPeers,
      relativeLimit,
      bottomLimit,
    }),
  }));
  const summaryRows: Record<string, string | number>[] = [];
  for (const { metric, outcomes, computable } of evaluations) {
    const covered = outcomes.length;
    const add = (rule: string, flagged: number) =>
      summaryRows.push({
        metric: metric.name,
        rule,
        flagged,
        covered: `${covered}/${computable}`,
        share: percent(flagged, covered),
      });
    add(
      metric.absoluteLabel,
      outcomes.filter((outcome) => outcome.absoluteFail).length,
    );
    if (metric.usesRatioToMedian) {
      add(
        `below ${relativeLimit} x sector median`,
        outcomes.filter((outcome) => outcome.belowMedianShare).length,
      );
    }
    add(
      `bottom ${bottomLabel} of sector (flags about that share by construction)`,
      outcomes.filter((outcome) => outcome.bottomOfSector).length,
    );
    add(
      `absolute fail AND bottom ${bottomLabel} of sector`,
      outcomes.filter(
        (outcome) => outcome.absoluteFail && outcome.bottomOfSector,
      ).length,
    );
    if (metric.usesRatioToMedian) {
      add(
        `absolute fail AND below ${relativeLimit} x sector median`,
        outcomes.filter(
          (outcome) => outcome.absoluteFail && outcome.belowMedianShare,
        ).length,
      );
    }
  }
  console.table(summaryRows);

  console.log(
    `\nBy sector: absolute fails versus (absolute fail AND bottom ${bottomLabel}), flagged/covered:`,
  );
  console.table(
    [...bySector.keys()].sort().map((sector) => {
      const cells: Record<string, string> = { sector };
      for (const { metric, outcomes } of evaluations) {
        const inSector = outcomes.filter(
          (outcome) => (outcome.row.sector ?? "(unknown)") === sector,
        );
        cells[`${metric.name} absolute`] =
          `${inSector.filter((outcome) => outcome.absoluteFail).length}/${inSector.length}`;
        cells[`${metric.name} combined`] =
          `${inSector.filter((outcome) => outcome.absoluteFail && outcome.bottomOfSector).length}/${inSector.length}`;
      }
      return cells;
    }),
  );

  for (const { metric, outcomes } of evaluations) {
    const flagged = outcomes
      .filter((outcome) => outcome.absoluteFail && outcome.bottomOfSector)
      .sort((first, second) => first.value - second.value);
    console.log(
      `\n${metric.name}: ${flagged.length} companies flagged by "absolute fail AND bottom ${bottomLabel}" (lowest 40 shown):`,
    );
    console.table(
      flagged.slice(0, 40).map((outcome) => ({
        ticker: outcome.row.ticker,
        sector: outcome.row.sector ?? "-",
        value: Number(outcome.value.toFixed(2)),
        sectorMedian: Number(outcome.sectorMedian.toFixed(2)),
      })),
    );
  }

  // 4. Which weighted Altman Z' term drives the flagged companies?
  const altmanEvaluation = evaluations.find(
    (entry) => entry.metric.name === "altman_z_prime",
  )!;
  const flaggedAltman = altmanEvaluation.outcomes.flatMap((outcome) =>
    outcome.absoluteFail &&
    outcome.bottomOfSector &&
    outcome.row.altmanTerms !== null
      ? [
          {
            row: outcome.row,
            terms: outcome.row.altmanTerms,
            zScore: outcome.value,
          },
        ]
      : [],
  );
  const healthyRows = rows.filter(
    (row) =>
      row.altmanTerms !== null &&
      row.altmanZ !== null &&
      row.altmanZ >= ALTMAN_PRIME_DISTRESS_BELOW,
  );
  if (flaggedAltman.length > 0 && healthyRows.length > 0) {
    const healthyMedians = ALTMAN_TERMS.map((term, termIndex) =>
      medianOf(healthyRows.map((row) => row.altmanTerms![termIndex]!)),
    );
    console.log(
      `\nAltman Z' terms (weighted = coefficient x component). Flagged = absolute fail AND bottom ${bottomLabel} ` +
        `(${flaggedAltman.length} companies); reference = ${healthyRows.length} companies at or above ${ALTMAN_PRIME_DISTRESS_BELOW}:`,
    );
    console.table(
      ALTMAN_TERMS.map((term, termIndex) => {
        const flaggedTerms = flaggedAltman.map(
          (entry) => entry.terms[termIndex]!,
        );
        return {
          term: term.label,
          referenceMedian: Number(healthyMedians[termIndex]!.toFixed(2)),
          flaggedMedian: Number(medianOf(flaggedTerms).toFixed(2)),
          flaggedNegative: flaggedTerms.filter((value) => value < 0).length,
          // Counterfactual: replace only this term by the reference median; does the company leave the distress zone?
          wouldLeaveDistress: flaggedAltman.filter(
            (entry) =>
              entry.zScore -
                entry.terms[termIndex]! +
                healthyMedians[termIndex]! >=
              ALTMAN_PRIME_DISTRESS_BELOW,
          ).length,
        };
      }),
    );

    const dominantDragOf = (terms: number[]): number => {
      let dominantIndex = 0;
      for (let termIndex = 1; termIndex < terms.length; termIndex++) {
        const shortfall = healthyMedians[termIndex]! - terms[termIndex]!;
        if (
          shortfall >
          healthyMedians[dominantIndex]! - terms[dominantIndex]!
        ) {
          dominantIndex = termIndex;
        }
      }
      return dominantIndex;
    };
    console.log(
      "Largest shortfall against the reference median, by flagged company:",
    );
    console.table(
      ALTMAN_TERMS.map((term, termIndex) => {
        const count = flaggedAltman.filter(
          (entry) => dominantDragOf(entry.terms) === termIndex,
        ).length;
        return {
          term: term.label,
          companies: count,
          share: percent(count, flaggedAltman.length),
        };
      }),
    );

    console.log(
      "The 40 flagged companies with the lowest Z' (weighted terms; DRAG = largest shortfall):",
    );
    console.table(
      [...flaggedAltman]
        .sort((first, second) => first.zScore - second.zScore)
        .slice(0, 40)
        .map((entry) => ({
          ticker: entry.row.ticker,
          sector: entry.row.sector ?? "-",
          zScore: Number(entry.zScore.toFixed(2)),
          ...Object.fromEntries(
            ALTMAN_TERMS.map((term, termIndex) => [
              term.label.slice(0, 2),
              Number(entry.terms[termIndex]!.toFixed(2)),
            ]),
          ),
          drag: ALTMAN_TERMS[dominantDragOf(entry.terms)]!.label.slice(0, 2),
        })),
    );
  }

  // 5. Companies with non-positive equity: what do they look like?
  const inMillions = (value: number | null): number | string =>
    value === null ? "-" : Number((value / 1e6).toFixed(0));
  const isProfitable = (record: AnnualRecord): boolean =>
    record.netIncome !== null &&
    record.netIncome > 0 &&
    record.operatingCashFlow !== null &&
    record.operatingCashFlow > 0;
  const negativeEquityRows = rows
    .filter(
      (row) => row.record.totalEquity !== null && row.record.totalEquity <= 0,
    )
    .sort(
      (first, second) =>
        (first.record.totalEquity ?? 0) - (second.record.totalEquity ?? 0),
    );
  console.log(
    `\nCompanies with non-positive equity: ${negativeEquityRows.length} of ${rows.length}; ` +
      `failing positive_equity_or_profitable: ${
        negativeEquityRows.filter(
          (row) => row.gateStatuses.positive_equity_or_profitable === "fail",
        ).length
      }. ` +
      `Profitable (net income and operating cash flow both positive): ${
        negativeEquityRows.filter((row) => isProfitable(row.record)).length
      }. With negative retained earnings: ${
        negativeEquityRows.filter(
          (row) =>
            row.record.retainedEarnings !== null &&
            row.record.retainedEarnings < 0,
        ).length
      }.`,
  );
  console.table(
    negativeEquityRows.map((row) => {
      const { totalEquity, totalAssets } = row.record;
      return {
        ticker: row.ticker,
        sector: row.sector ?? "-",
        equity$M: inMillions(totalEquity),
        retainedEarnings$M: inMillions(row.record.retainedEarnings),
        assets$M: inMillions(totalAssets),
        equityToAssets:
          totalEquity !== null && totalAssets !== null && totalAssets > 0
            ? Number((totalEquity / totalAssets).toFixed(2))
            : "-",
        netIncome$M: inMillions(row.record.netIncome),
        operatingCashFlow$M: inMillions(row.record.operatingCashFlow),
        profitable: isProfitable(row.record) ? "yes" : "no",
        gate: row.gateStatuses.positive_equity_or_profitable ?? "-",
      };
    }),
  );

  if (failures.length > 0) {
    console.log(`\nFAILED for ${failures.length} companies (left out):`);
    for (const failure of failures.slice(0, 20)) console.log("  " + failure);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
