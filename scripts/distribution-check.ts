/**
 * Check each "share_distribution" split in corporate_actions against SEC share counts. Read-only.
 *
 * Why: the price rule (dividend of 20% or more of the prior close, price ratio near a simple fraction)
 * also fires on spin-offs and big special dividends. Those do not change the share count.
 * A real share distribution (GOOGL 2014) does.
 *
 * Method: take the last reported share count known the day before the ex-date, and the first
 * count for a period after the ex-date. Compare their ratio with the price ratio.
 *   SHARES_CONFIRM    the share ratio is within 25% of the price ratio.
 *   SHARES_UNCHANGED  the share ratio is between 0.8 and 1.25. The event looks like a spin-off or a cash dividend.
 *   UNCLEAR           anything else.
 *   NO_SHARE_DATA     one of the two counts is missing.
 *
 * Caveat: dual-class companies may report one class only (GOOGL), which can hide a real change.
 * Buybacks and issuance blur small changes. Treat the output as evidence, not a verdict.
 *
 * Usage: pnpm tsx --env-file=.env.local scripts/distribution-check.ts
 */
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "../src/lib/db";
import { buildRecords } from "../src/lib/sec/asof";
import { loadFactRows } from "../src/lib/sec/asof-db";

const CONFIRM_TOLERANCE = 0.25;
/** About 18 months, enough to include the next 10-K after the event. */
const LOOK_AHEAD_DAYS = 548;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

async function main(): Promise<void> {
  const candidates = await db
    .select({
      ticker: schema.companies.ticker,
      companyId: schema.corporateActions.companyId,
      exDate: schema.corporateActions.exDate,
      numerator: schema.corporateActions.splitNumerator,
      denominator: schema.corporateActions.splitDenominator,
    })
    .from(schema.corporateActions)
    .innerJoin(
      schema.companies,
      eq(schema.corporateActions.companyId, schema.companies.id),
    )
    .where(
      and(
        eq(schema.corporateActions.kind, "split"),
        eq(schema.corporateActions.note, "share_distribution"),
      ),
    )
    .orderBy(schema.companies.ticker);

  console.log(`${candidates.length} share_distribution split(s)\n`);

  for (const candidate of candidates) {
    const priceRatio =
      (candidate.numerator ?? 1) / (candidate.denominator ?? 1);
    const factRows = await loadFactRows(candidate.companyId);

    const knownBefore = buildRecords(factRows, {
      asOf: addDays(candidate.exDate, -1),
    });
    const before = [...knownBefore]
      .reverse()
      .find((record) => record.sharesOutstanding !== null);

    const knownAfter = buildRecords(factRows, {
      asOf: addDays(candidate.exDate, LOOK_AHEAD_DAYS),
    });
    const after = knownAfter.find(
      (record) =>
        record.periodEnd > candidate.exDate &&
        record.sharesOutstanding !== null,
    );

    let verdict = "NO_SHARE_DATA";
    let sharesRatioText = "n/a";
    if (before && after) {
      const sharesRatio = after.sharesOutstanding! / before.sharesOutstanding!;
      sharesRatioText = sharesRatio.toFixed(2);
      if (Math.abs(sharesRatio / priceRatio - 1) <= CONFIRM_TOLERANCE) {
        verdict = "SHARES_CONFIRM";
      } else if (sharesRatio >= 0.8 && sharesRatio <= 1.25) {
        verdict = "SHARES_UNCHANGED";
      } else {
        verdict = "UNCLEAR";
      }
    }

    console.log(
      `${candidate.ticker.padEnd(6)} ${candidate.exDate}  price ratio ${priceRatio.toFixed(2)}` +
        `  shares ${before?.sharesOutstanding ?? "n/a"} (${before?.periodEnd ?? "n/a"})` +
        ` -> ${after?.sharesOutstanding ?? "n/a"} (${after?.periodEnd ?? "n/a"})` +
        `  share ratio ${sharesRatioText}  ${verdict}`,
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
