/**
 * Universe-wide as-of report: run the as-of extractor over every company in a universe and
 * count issue codes, unusable records and field coverage, under BOTH tag policies.
 * Purpose: settle strict-vs-fallback (TODO 6) and find the small-company / Home Depot gaps (TODO 3).
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/asof-universe-report.ts [YYYY-MM-DD] [--universe=sp500] [--years=10] [--json=path]
 * Default as-of date: today. Run `pnpm run ingest facts --all` first.
 *
 * Reads sec_facts once per company (loadFactRows) and builds records twice (strict, fallback).
 * No writes to the DB.
 */
import { writeFileSync } from "node:fs";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { buildRecords } from "../src/lib/sec/asof";
import { loadFactRows } from "../src/lib/sec/asof-db";
import { NUMERIC_FIELDS, type AnnualRecord } from "../src/lib/sec/types";

type Policy = "strict" | "fallback";
const POLICIES: Policy[] = ["strict", "fallback"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface CodeStat {
  records: number;
  companies: Set<string>;
}

interface Agg {
  companies: number;
  records: number;
  unusableRecords: number;
  latestUnusable: string[]; // tickers whose newest record is unusable
  noRecords: string[]; // tickers with zero records
  codes: Map<string, CodeStat>;
  filled: Record<string, number>; // non-null cells per field
  /** Per ticker: issue codes on the newest record (what a scorer would see today). */
  latestIssues: Record<string, string[]>;
}

const newAgg = (): Agg => ({
  companies: 0,
  records: 0,
  unusableRecords: 0,
  latestUnusable: [],
  noRecords: [],
  codes: new Map(),
  filled: Object.fromEntries(NUMERIC_FIELDS.map((f) => [f, 0])),
  latestIssues: {},
});

function addCompany(agg: Agg, ticker: string, records: AnnualRecord[]): void {
  agg.companies++;
  if (records.length === 0) {
    agg.noRecords.push(ticker);
    return;
  }
  for (const r of records) {
    agg.records++;
    if (!r.usable) agg.unusableRecords++;
    for (const f of NUMERIC_FIELDS) if (r[f] !== null) agg.filled[f]!++;
    // A record can carry the same code several times (one TAG_GAP per field), so count it once.
    for (const code of new Set(r.issues.map((i) => i.code))) {
      let s = agg.codes.get(code);
      if (!s) agg.codes.set(code, (s = { records: 0, companies: new Set() }));
      s.records++;
      s.companies.add(ticker);
    }
  }
  const newest = records[records.length - 1]!;
  agg.latestIssues[ticker] = newest.issues.map((i) => i.code);
  if (!newest.usable) agg.latestUnusable.push(ticker);
}

const pct = (n: number, d: number) =>
  d === 0 ? "-" : `${((100 * n) / d).toFixed(1)}%`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const asOf =
    args.find((a) => DATE.test(a)) ?? new Date().toISOString().slice(0, 10);
  const opt = (name: string) =>
    args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const universe = opt("universe") ?? "sp500";
  const numYears = Number(opt("years") ?? 10);
  const jsonPath = opt("json");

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

  console.log(
    `As-of ${asOf}, universe ${universe}: ${members.length} current members, up to ${numYears} years each.`,
  );

  // Aggregates per policy, overall and for the industrial route only (financials lack gross profit etc. by design).
  const all: Record<Policy, Agg> = { strict: newAgg(), fallback: newAgg() };
  const industrial: Record<Policy, Agg> = {
    strict: newAgg(),
    fallback: newAgg(),
  };
  const byRoute = new Map<string, number>();
  /** Cells that fallback fills but strict leaves null, per field (industrial only). */
  const recovered: Record<string, number> = Object.fromEntries(
    NUMERIC_FIELDS.map((f) => [f, 0]),
  );
  const failures: string[] = [];
  /** Which tag supplied revenue under fallback (industrial), to spot partial tags like SalesRevenueGoodsNet. */
  const revenueTagUse = new Map<string, number>();
  /** Industrial companies with records that have no revenue under fallback: ticker -> period ends. */
  const missingRevenuePeriodsByTicker = new Map<string, string[]>();
  const SUSPECT = new Set([
    "GROSS_PROFIT_EXCEEDS_REVENUE",
    "EBIT_EXCEEDS_REVENUE",
    "NONPOSITIVE_REVENUE",
    "REVENUE_JUMP",
  ]);
  const suspects: {
    ticker: string;
    periodEnd: string;
    code: string;
    revenueTag: string;
  }[] = [];
  /** Records whose revenue and (tagged, not derived) gross profit come from different filings. */
  let bothTagged = 0;
  const mismatches: {
    ticker: string;
    periodEnd: string;
    revenueFiled: string;
    grossProfitFiled: string;
    margin: number;
  }[] = [];
  const perCompany: Record<string, unknown> = {};
  /** Current ratio of each industrial company's newest record (fallback policy); null when it cannot be computed. */
  const newestCurrentRatios: {
    ticker: string;
    periodEnd: string;
    ratio: number | null;
  }[] = [];
  /** Records that tag Liabilities themselves: how far is assets minus equity from the tagged value? */
  const liabilityChecks: {
    ticker: string;
    periodEnd: string;
    taggedLiabilities: number;
    derivedLiabilities: number;
    relativeGap: number;
  }[] = [];

  for (const m of members) {
    byRoute.set(m.route, (byRoute.get(m.route) ?? 0) + 1);
    try {
      const rows = await loadFactRows(m.id);
      const built: Record<Policy, AnnualRecord[]> = {
        strict: buildRecords(rows, { asOf, numYears, tagPolicy: "strict" }),
        fallback: buildRecords(rows, { asOf, numYears, tagPolicy: "fallback" }),
      };
      for (const p of POLICIES) {
        addCompany(all[p], m.ticker, built[p]);
        if (m.route === "industrial")
          addCompany(industrial[p], m.ticker, built[p]);
      }
      if (m.route === "industrial") {
        const newestFallbackRecord = built.fallback[built.fallback.length - 1];
        if (newestFallbackRecord) {
          const { currentAssets, currentLiabilities } = newestFallbackRecord;
          newestCurrentRatios.push({
            ticker: m.ticker,
            periodEnd: newestFallbackRecord.periodEnd,
            ratio:
              currentAssets !== null &&
              currentLiabilities !== null &&
              currentLiabilities > 0
                ? currentAssets / currentLiabilities
                : null,
          });
        }
        for (const r of built.fallback) {
          const tag = r.provenance.revenue?.tags.join("+") ?? "(none)";
          if (r.revenue === null) {
            const periodEnds =
              missingRevenuePeriodsByTicker.get(m.ticker) ?? [];
            periodEnds.push(r.periodEnd);
            missingRevenuePeriodsByTicker.set(m.ticker, periodEnds);
          }
          revenueTagUse.set(tag, (revenueTagUse.get(tag) ?? 0) + 1);
          const liabilitiesProvenance = r.provenance.totalLiabilities;
          if (
            liabilitiesProvenance &&
            !liabilitiesProvenance.derived &&
            r.totalLiabilities !== null &&
            r.totalLiabilities > 0 &&
            r.totalAssets !== null &&
            r.totalEquity !== null
          ) {
            const derivedLiabilities = r.totalAssets - r.totalEquity;
            liabilityChecks.push({
              ticker: m.ticker,
              periodEnd: r.periodEnd,
              taggedLiabilities: r.totalLiabilities,
              derivedLiabilities,
              relativeGap:
                (derivedLiabilities - r.totalLiabilities) / r.totalLiabilities,
            });
          }
          const rv = r.provenance.revenue;
          const gp = r.provenance.grossProfit;
          if (rv && gp && !gp.derived && r.revenue && r.grossProfit !== null) {
            bothTagged++;
            if (rv.accn !== gp.accn)
              mismatches.push({
                ticker: m.ticker,
                periodEnd: r.periodEnd,
                revenueFiled: rv.filed,
                grossProfitFiled: gp.filed,
                margin: Number((r.grossProfit / r.revenue).toFixed(2)),
              });
          }
          for (const i of r.issues)
            if (SUSPECT.has(i.code))
              suspects.push({
                ticker: m.ticker,
                periodEnd: r.periodEnd,
                code: i.code,
                revenueTag: tag,
              });
        }
        // Same periods in both policies (anchors do not depend on policy), so compare by index.
        built.strict.forEach((s, k) => {
          const f = built.fallback[k];
          if (!f || f.periodEnd !== s.periodEnd) return;
          for (const field of NUMERIC_FIELDS)
            if (s[field] === null && f[field] !== null) recovered[field]!++;
        });
      }
      if (jsonPath) {
        perCompany[m.ticker] = {
          route: m.route,
          strictNewest: all.strict.latestIssues[m.ticker] ?? null,
          fallbackNewest: all.fallback.latestIssues[m.ticker] ?? null,
          records: built.strict.length,
        };
      }
    } catch (e) {
      failures.push(
        `${m.ticker}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  console.log("\nCompanies by scoring route:");
  console.table(Object.fromEntries(byRoute));

  for (const [label, agg] of [
    ["ALL ROUTES", all],
    ["INDUSTRIAL ONLY", industrial],
  ] as const) {
    console.log(`\n===== ${label} =====`);
    console.table(
      POLICIES.map((p) => ({
        policy: p,
        companies: agg[p].companies,
        records: agg[p].records,
        unusableRecords: agg[p].unusableRecords,
        unusablePct: pct(agg[p].unusableRecords, agg[p].records),
        newestUnusable: agg[p].latestUnusable.length,
        noRecords: agg[p].noRecords.length,
      })),
    );

    const codes = new Set([
      ...agg.strict.codes.keys(),
      ...agg.fallback.codes.keys(),
    ]);
    console.log("Issue codes (records / companies affected):");
    console.table(
      [...codes]
        .map((code) => {
          const s = agg.strict.codes.get(code);
          const f = agg.fallback.codes.get(code);
          return {
            code,
            strictRecords: s?.records ?? 0,
            strictCompanies: s?.companies.size ?? 0,
            fallbackRecords: f?.records ?? 0,
            fallbackCompanies: f?.companies.size ?? 0,
          };
        })
        .sort((a, b) => b.strictRecords - a.strictRecords),
    );

    console.log("Field coverage (share of records with a value):");
    console.table(
      NUMERIC_FIELDS.map((f) => ({
        field: f,
        strict: pct(agg.strict.filled[f]!, agg.strict.records),
        fallback: pct(agg.fallback.filled[f]!, agg.fallback.records),
      })),
    );
  }

  console.log(
    "\nCells that fallback fills but strict leaves null (industrial only):",
  );
  console.table(
    Object.entries(recovered)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([field, cells]) => ({ field, cells })),
  );

  console.log("\nRevenue tag used per record, fallback, industrial:");
  console.table(
    [...revenueTagUse.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([tag, records]) => ({ tag, records })),
  );
  console.log(
    "\nIndustrial companies with records that have no revenue (fallback):",
  );
  console.table(
    [...missingRevenuePeriodsByTicker.entries()].map(
      ([ticker, periodEnds]) => ({
        ticker,
        records: periodEnds.length,
        periodEnds: periodEnds.join(", "),
      }),
    ),
  );
  console.log(
    "Records with revenue-consistency warnings or errors, fallback, industrial:",
  );
  console.table(suspects.slice(0, 60));

  if (liabilityChecks.length > 0) {
    const sortedGaps = liabilityChecks
      .map((check) => check.relativeGap)
      .sort((first, second) => first - second);
    const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)]!;
    const within = (limit: number) =>
      liabilityChecks.filter((check) => Math.abs(check.relativeGap) <= limit)
        .length;
    console.log(
      `\nDerived liabilities (assets - equity) versus tagged Liabilities, fallback, industrial: ${liabilityChecks.length} records with both. ` +
        `Within 1%: ${pct(within(0.01), liabilityChecks.length)}, within 5%: ${pct(within(0.05), liabilityChecks.length)}, median relative gap ${(100 * medianGap).toFixed(2)}% (positive = derived is larger).`,
    );
    console.table(
      [...liabilityChecks]
        .sort(
          (first, second) =>
            Math.abs(second.relativeGap) - Math.abs(first.relativeGap),
        )
        .slice(0, 20)
        .map((check) => ({
          ticker: check.ticker,
          periodEnd: check.periodEnd,
          tagged$M: (check.taggedLiabilities / 1e6).toFixed(0),
          derived$M: (check.derivedLiabilities / 1e6).toFixed(0),
          gapPct: (100 * check.relativeGap).toFixed(1),
        })),
    );
  }

  if (newestCurrentRatios.length > 0) {
    const computed = newestCurrentRatios.flatMap((entry) =>
      entry.ratio === null ? [] : [{ ...entry, ratio: entry.ratio }],
    );
    const notComputable = newestCurrentRatios.length - computed.length;
    const countBelow = (limit: number) =>
      computed.filter((entry) => entry.ratio < limit).length;
    const countBetween = (lower: number, upper: number) =>
      computed.filter((entry) => entry.ratio >= lower && entry.ratio < upper)
        .length;
    console.log(
      `\nCurrent ratio (current assets / current liabilities) of the newest record, fallback, industrial: ` +
        `${newestCurrentRatios.length} companies with records, ${computed.length} computable, ` +
        `${notComputable} not computable (a value missing, or current liabilities not positive).`,
    );
    console.table([
      ...[1.0, 0.9, 0.8, 0.5].map((limit) => ({
        band: `below ${limit}`,
        companies: countBelow(limit),
        share: pct(countBelow(limit), computed.length),
      })),
      {
        band: "1.0 up to 1.1 (just above the gate)",
        companies: countBetween(1.0, 1.1),
        share: pct(countBetween(1.0, 1.1), computed.length),
      },
    ]);
    console.log("Lowest 25 current ratios:");
    console.table(
      [...computed]
        .sort((first, second) => first.ratio - second.ratio)
        .slice(0, 25)
        .map((entry) => ({
          ticker: entry.ticker,
          periodEnd: entry.periodEnd,
          currentRatio: Number(entry.ratio.toFixed(2)),
        })),
    );
  }

  const odd = mismatches.filter((x) => x.margin > 0.9 || x.margin < 0);
  console.log(
    `\nRevenue and tagged gross profit from DIFFERENT filings: ${mismatches.length} of ${bothTagged} records (fallback, industrial); ${odd.length} of those have an implied gross margin above 90% or below 0:`,
  );
  console.table(odd.sort((x, y) => y.margin - x.margin).slice(0, 40));

  const show = (title: string, list: string[]) =>
    console.log(
      `\n${title} (${list.length}): ${list.slice(0, 40).join(", ")}${list.length > 40 ? ", ..." : ""}`,
    );
  show("Newest record unusable (strict)", all.strict.latestUnusable);
  show("No records at all", all.strict.noRecords);

  if (failures.length) {
    console.log(`\nFAILED for ${failures.length} companies:`);
    for (const f of failures.slice(0, 20)) console.log("  " + f);
  }

  // Look-ahead guard across the whole universe is done in asof-smoke.ts; spot check Home Depot here (TODO 3).
  const hd = all.strict.latestIssues["HD"];
  console.log(
    `\nHome Depot (HD) newest-record issues (strict): ${hd ? hd.join(", ") || "none" : "not in universe"}`,
  );

  if (jsonPath) {
    writeFileSync(
      jsonPath,
      JSON.stringify({ asOf, universe, perCompany }, null, 2),
    );
    console.log(`\nWrote ${jsonPath}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
