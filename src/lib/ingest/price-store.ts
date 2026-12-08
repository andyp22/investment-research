import { eq, gt, gte, and, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema";
import {
  companies,
  corporateActions,
  priceBarFirstSeen,
  priceDaily,
  priceFetchState,
  priceRequestLog,
  priceRevisions,
} from "../db/schema";
import type { StoredBar, SyncPlan } from "./price-sync";
import type { FetchClassification } from "./symbol-budget";

/**
 * Every DB read and write for price ingestion. Not unit tested: check it with a real run
 * (scripts/price-sync.ts --run --only=SPY,AAPL), then read the tables.
 */

type Db = NodePgDatabase<typeof schema>;

const BAR_CHUNK = 500;
const SOURCE = "tiingo";

/** SPY is not a company, but `price_daily` needs a company row. We store it as an excluded company. */
export interface BenchmarkCompany {
  cik: number;
  ticker: string;
  name: string;
}

export async function ensureBenchmarkCompany(
  db: Db,
  benchmark: BenchmarkCompany,
): Promise<number> {
  await db
    .insert(companies)
    .values({
      cik: benchmark.cik,
      ticker: benchmark.ticker,
      name: benchmark.name,
      scoringRoute: "excluded",
    })
    .onConflictDoNothing({ target: companies.cik });
  const [row] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.cik, benchmark.cik))
    .limit(1);
  if (!row)
    throw new Error(`Benchmark company ${benchmark.ticker} was not stored`);
  return row.id;
}

/** Read-only lookup, for a dry run that must not write. */
export async function findCompanyIdByCik(
  db: Db,
  cik: number,
): Promise<number | null> {
  const [row] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.cik, cik))
    .limit(1);
  return row?.id ?? null;
}

/** Request times (epoch ms) after `sinceMs`. The throttle needs the last 24 hours. */
export async function loadRecentRequestTimes(
  db: Db,
  sinceMs: number,
): Promise<number[]> {
  const rows = await db
    .select({ requestedAt: priceRequestLog.requestedAt })
    .from(priceRequestLog)
    .where(gt(priceRequestLog.requestedAt, new Date(sinceMs)));
  return rows.map((row) => row.requestedAt.getTime());
}

export async function logRequest(
  db: Db,
  entry: { symbol: string; requestedAt: Date; httpStatus: number },
): Promise<void> {
  await db.insert(priceRequestLog).values(entry);
}

export interface StoredFetchState {
  symbol: string;
  fetchMonth: string;
  countsTowardCap: boolean;
  lastAttemptAt: Date;
  lastOutcome: string;
}

export async function loadFetchStateEntries(
  db: Db,
  fetchMonth: string,
): Promise<StoredFetchState[]> {
  return db
    .select({
      symbol: priceFetchState.symbol,
      fetchMonth: priceFetchState.fetchMonth,
      countsTowardCap: priceFetchState.countsTowardCap,
      lastAttemptAt: priceFetchState.lastAttemptAt,
      lastOutcome: priceFetchState.lastOutcome,
    })
    .from(priceFetchState)
    .where(eq(priceFetchState.fetchMonth, fetchMonth));
}

export interface FetchAttempt {
  symbol: string;
  companyId: number | null;
  fetchMonth: string;
  classification: FetchClassification;
  httpStatus: number;
  rowsStored: number | null;
  newestBarDate: string | null;
  attemptedAt: Date;
}

/**
 * One row per symbol per month. `counts_toward_cap` turns true once and never turns back.
 * `first_counted_at`, `rows_stored` and `newest_bar_date` keep the last known value on a later failure.
 */
export async function recordFetchAttempt(
  db: Db,
  attempt: FetchAttempt,
): Promise<void> {
  const counts = attempt.classification.countsTowardCap;
  await db
    .insert(priceFetchState)
    .values({
      symbol: attempt.symbol,
      companyId: attempt.companyId,
      fetchMonth: attempt.fetchMonth,
      countsTowardCap: counts,
      firstCountedAt: counts ? attempt.attemptedAt : null,
      lastAttemptAt: attempt.attemptedAt,
      lastOutcome: attempt.classification.outcome,
      lastHttpStatus: attempt.httpStatus,
      rowsStored: attempt.rowsStored,
      newestBarDate: attempt.newestBarDate,
    })
    .onConflictDoUpdate({
      target: [priceFetchState.symbol, priceFetchState.fetchMonth],
      set: {
        countsTowardCap: sql`${priceFetchState.countsTowardCap} OR excluded.counts_toward_cap`,
        firstCountedAt: sql`COALESCE(${priceFetchState.firstCountedAt}, excluded.first_counted_at)`,
        lastAttemptAt: sql`excluded.last_attempt_at`,
        lastOutcome: sql`excluded.last_outcome`,
        lastHttpStatus: sql`excluded.last_http_status`,
        rowsStored: sql`COALESCE(excluded.rows_stored, ${priceFetchState.rowsStored})`,
        newestBarDate: sql`COALESCE(excluded.newest_bar_date, ${priceFetchState.newestBarDate})`,
      },
    });
}

/** Newest stored bar date per company, "YYYY-MM-DD". */
export async function loadNewestBarDates(db: Db): Promise<Map<number, string>> {
  const rows = await db
    .select({
      companyId: priceDaily.companyId,
      newestDate: sql<string>`to_char(max(${priceDaily.date}), 'YYYY-MM-DD')`,
    })
    .from(priceDaily)
    .groupBy(priceDaily.companyId);
  return new Map(rows.map((row) => [row.companyId, row.newestDate]));
}

export async function loadStoredCloses(
  db: Db,
  companyId: number,
  fromDate: string,
): Promise<StoredBar[]> {
  return db
    .select({ date: priceDaily.date, close: priceDaily.close })
    .from(priceDaily)
    .where(
      and(eq(priceDaily.companyId, companyId), gte(priceDaily.date, fromDate)),
    );
}

/**
 * Write one symbol's plan in a single transaction: revisions first (they hold the old
 * closes), then bars, first-seen times and corporate actions. Safe to run again.
 */
export async function savePriceSync(
  db: Db,
  companyId: number,
  plan: SyncPlan,
  now: Date,
): Promise<void> {
  await db.transaction(async (transaction) => {
    if (plan.revisions.length > 0) {
      await transaction.insert(priceRevisions).values(
        plan.revisions.map((revision) => ({
          companyId,
          barDate: revision.date,
          previousClose: revision.previousClose,
          newClose: revision.newClose,
          detectedAt: now,
        })),
      );
    }

    const barRows = plan.barsToUpsert.map((bar) => ({
      companyId,
      date: bar.date,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      adjClose: bar.adjClose,
      volume: bar.volume,
      source: SOURCE,
    }));
    for (let start = 0; start < barRows.length; start += BAR_CHUNK) {
      await transaction
        .insert(priceDaily)
        .values(barRows.slice(start, start + BAR_CHUNK))
        .onConflictDoUpdate({
          target: [priceDaily.companyId, priceDaily.date],
          set: {
            open: sql`excluded.open`,
            high: sql`excluded.high`,
            low: sql`excluded.low`,
            close: sql`excluded.close`,
            adjClose: sql`excluded.adj_close`,
            volume: sql`excluded.volume`,
            source: sql`excluded.source`,
          },
        });
    }

    if (plan.newBarDates.length > 0) {
      await transaction
        .insert(priceBarFirstSeen)
        .values(
          plan.newBarDates.map((barDate) => ({
            companyId,
            barDate,
            firstSeenAt: now,
          })),
        )
        .onConflictDoNothing();
    }

    if (plan.actions.length > 0) {
      const actionRows = plan.actions.map((action) => {
        if (action.kind === "split") {
          return {
            companyId,
            exDate: action.exDate,
            kind: "split",
            splitNumerator: action.numerator,
            splitDenominator: action.denominator,
            amount: null,
            note: null,
            source: SOURCE,
          };
        }
        if (action.kind === "dividend") {
          return {
            companyId,
            exDate: action.exDate,
            kind: "dividend",
            splitNumerator: null,
            splitDenominator: null,
            amount: action.amount,
            note: null,
            source: SOURCE,
          };
        }
        return {
          companyId,
          exDate: action.exDate,
          kind: "review",
          splitNumerator: null,
          splitDenominator: null,
          amount: action.amount,
          note: `${action.reason}: ${action.detail}`,
          source: SOURCE,
        };
      });
      await transaction
        .insert(corporateActions)
        .values(actionRows)
        .onConflictDoUpdate({
          target: [
            corporateActions.companyId,
            corporateActions.exDate,
            corporateActions.kind,
          ],
          set: {
            splitNumerator: sql`excluded.split_numerator`,
            splitDenominator: sql`excluded.split_denominator`,
            amount: sql`excluded.amount`,
            note: sql`excluded.note`,
            source: sql`excluded.source`,
          },
        });
    }
  });
}
