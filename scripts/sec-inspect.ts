/**
 * Inspect live SEC companyfacts for specific tickers. Two modes.
 *
 * 1) Diagnose (default): why does a company end up with 0 rows in sec_facts?
 *      pnpm tsx --env-file=.env.local scripts/sec-inspect.ts XOM HONA VYLR
 *    Prints the stored CIK/name, the HTTP status, the taxonomies in the payload, which forms the
 *    facts come from, and how many rows factsToRows() would keep.
 *
 * 2) Tag search: which tags could supply a missing field? (sec_facts only stores tracked tags,
 *    so this must read the live payload.)
 *      pnpm tsx --env-file=.env.local scripts/sec-inspect.ts APA DTE LHX XEL --tags=Revenue|Sales
 *    Lists us-gaap tags whose name matches the regex and that have ANNUAL 10-K duration values,
 *    newest period first. "tracked" says whether concepts.ts already uses the tag.
 *
 * Read-only. Makes one SEC request per ticker (throttled).
 */
import { inArray } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { isAnnualFact } from "../src/lib/sec/annual";
import { TRACKED_TAGS, factsToRows } from "../src/lib/sec/rows";
import type { CompanyFacts, SecFact } from "../src/lib/sec/types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pad10 = (cik: number) => String(cik).padStart(10, "0");

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const ua = process.env.SEC_USER_AGENT;
  if (!ua) throw new Error("SEC_USER_AGENT is not set");
  const res = await fetch(url, {
    headers: { "User-Agent": ua, Accept: "application/json" },
  });
  if (!res.ok) return { status: res.status, body: null };
  return { status: res.status, body: await res.json() };
}

function countBy<T>(items: T[], key: (item: T) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts.entries()].sort((first, second) => second[1] - first[1]);
}

function diagnose(ticker: string, facts: CompanyFacts): void {
  const taxonomies = Object.entries(facts.facts).map(
    ([name, tags]) => `${name} (${Object.keys(tags).length} tags)`,
  );
  console.log(`  payload entityName: ${facts.entityName}, cik: ${facts.cik}`);
  console.log(`  taxonomies: ${taxonomies.join(", ") || "none"}`);

  const gaap = facts.facts["us-gaap"];
  if (!gaap) {
    console.log(
      "  -> no us-gaap taxonomy: factsToRows() returns [] by design.",
    );
    return;
  }
  const all: SecFact[] = [];
  let annualDuration = 0;
  for (const concept of Object.values(gaap))
    for (const list of Object.values(concept.units))
      for (const fact of list) {
        all.push(fact);
        if (isAnnualFact(fact, "duration")) annualDuration++;
      }
  console.log(`  us-gaap facts: ${all.length}`);
  console.log(
    `  forms: ${countBy(all, (fact) => fact.form)
      .slice(0, 8)
      .map(([form, count]) => `${form}=${count}`)
      .join(", ")}`,
  );
  console.log(`  annual 10-K duration facts (any tag): ${annualDuration}`);
  const rows = factsToRows(facts);
  console.log(`  rows factsToRows() would store: ${rows.length}`);
  console.log(
    `  distinct tracked tags among them: ${new Set(rows.map((row) => row.tag)).size} of ${TRACKED_TAGS.length}`,
  );
}

function tagSearch(facts: CompanyFacts, pattern: RegExp): void {
  const tracked = new Set(TRACKED_TAGS);
  const out: {
    tag: string;
    tracked: boolean;
    unit: string;
    periods: number;
    newestEnd: string;
    newestVal: number;
  }[] = [];
  for (const [tag, concept] of Object.entries(facts.facts["us-gaap"] ?? {})) {
    if (!pattern.test(tag)) continue;
    for (const [unit, list] of Object.entries(concept.units)) {
      const annual = list.filter((fact) => isAnnualFact(fact, "duration"));
      if (annual.length === 0) continue;
      const ends = new Set(annual.map((fact) => fact.end));
      const newestEnd = [...ends].sort().at(-1)!;
      const atNewest = annual
        .filter((fact) => fact.end === newestEnd)
        .sort((first, second) => (first.filed < second.filed ? 1 : -1))[0]!;
      out.push({
        tag,
        tracked: tracked.has(tag),
        unit,
        periods: ends.size,
        newestEnd,
        newestVal: atNewest.val,
      });
    }
  }
  out.sort(
    (first, second) =>
      (first.newestEnd < second.newestEnd ? 1 : first.newestEnd > second.newestEnd ? -1 : 0) ||
      Math.abs(second.newestVal) - Math.abs(first.newestVal),
  );
  if (out.length === 0)
    console.log("  no matching tags with annual 10-K values");
  else console.table(out.slice(0, 25));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const tagArg = args
    .find((argument) => argument.startsWith("--tags="))
    ?.slice("--tags=".length);
  const tickers = args
    .filter((argument) => !argument.startsWith("--"))
    .map((ticker) => ticker.toUpperCase());
  if (tickers.length === 0) throw new Error("Give at least one ticker");
  const pattern = tagArg ? new RegExp(tagArg, "i") : null;

  const companies = await db
    .select()
    .from(schema.companies)
    .where(inArray(schema.companies.ticker, tickers));

  for (const ticker of tickers) {
    console.log(`\n=== ${ticker} ===`);
    const co = companies.find((candidate) => candidate.ticker === ticker);
    if (!co) {
      console.log("  not in companies table");
      continue;
    }
    console.log(
      `  stored: cik ${co.cik}, name ${co.name}, sic ${co.sic}, route ${co.scoringRoute}`,
    );
    const { status, body } = await getJson(
      `https://data.sec.gov/api/xbrl/companyfacts/CIK${pad10(co.cik)}.json`,
    );
    console.log(`  companyfacts HTTP ${status}`);
    if (!body) continue;
    const facts = body as CompanyFacts;
    if (pattern) tagSearch(facts, pattern);
    else diagnose(ticker, facts);
    await sleep(250);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
