import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema";
import { selectPriceUniverse } from "./price-universe";
import { loadPriceUniverseCandidates } from "./price-universe-db";
import {
  BENCHMARK_SYMBOL,
  buildFetchQueue,
  daysBetween,
  isCurrent,
  LIKELY_DELISTED_AFTER_DAYS,
  runStopReason,
  type QueueEntry,
  type StopReason,
} from "./price-queue";
import { planFetchWindow, planPriceSync } from "./price-sync";
import {
  ensureBenchmarkCompany,
  findCompanyIdByCik,
  loadFetchStateEntries,
  loadNewestBarDates,
  loadRecentRequestTimes,
  loadStoredCloses,
  logRequest,
  recordFetchAttempt,
  savePriceSync,
} from "./price-store";
import {
  msUntilNextRequest,
  ONE_DAY_MS,
  type ThrottleLimits,
} from "./request-throttle";
import {
  TIINGO_SYMBOL_CAP,
  canFetchSymbol,
  classifyFetchOutcome,
  currentFetchMonth,
  symbolsCountedInMonth,
  type FetchClassification,
  type FetchStateEntry,
} from "./symbol-budget";
import { fetchTiingoDailyCsv } from "./tiingo-client";
import { parseTiingoDailyCsv, type TiingoBar } from "./tiingo-csv";

type Db = NodePgDatabase<typeof schema>;

/** How far back a first backfill goes. Matches the price spike. */
export const BACKFILL_START_DATE = "2010-01-01";

/**
 * SPY has no company row, so we store it as an excluded company.
 * The CIK is from memory. `[unchecked]` It only has to be unique in `companies`.
 */
const BENCHMARK = {
  cik: 884394,
  ticker: BENCHMARK_SYMBOL,
  name: "SPDR S&P 500 ETF Trust",
};

/** Below the vendor limits (50/hour, 1,000/day). One unlogged request after a crash still fits. */
export const JOB_LIMITS: ThrottleLimits = {
  requestsPerHour: 48,
  requestsPerDay: 950,
};

/** A revision on a bar older than this many days reopens the price-source decision (roadmap.md). */
const OLD_REVISION_DAYS = 7;

export interface PriceJobOptions {
  apiKey: string;
  universe: string;
  /** False prints the plan and sends no request. */
  execute: boolean;
  /** Fetch only these symbols (upper case). Still guarded by the budget. */
  onlySymbols?: string[];
  /** Stop after this many requests. */
  maxRequests?: number;
  /** Allow a run in the first 3 hours (UTC) of the 1st of a month. */
  allowMonthStart?: boolean;
  /** Fetch symbols that already have the target bar. Default false. */
  forceAll?: boolean;
  limits?: ThrottleLimits;
  log?: (message: string) => void;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => Date;
}

export interface PriceJobSummary {
  selectedSymbols: number;
  queued: number;
  /** Symbols skipped because they already have the target bar. */
  skippedCurrent: number;
  /** Symbols that fetched fine but stay 5 or more days behind the target. */
  likelyDelisted: string[];
  requested: number;
  saved: number;
  newBars: number;
  revisions: number;
  reviewActions: number;
  unexplainedMoves: number;
  budgetSkipped: string[];
  failedSymbols: string[];
  stopReason: StopReason | null;
}

const toDateString = (date: Date): string => date.toISOString().slice(0, 10);

export async function runPriceJob(
  db: Db,
  options: PriceJobOptions,
): Promise<PriceJobSummary> {
  // NaN or Infinity would make every "requested >= maxRequests" test false: no limit at all.
  if (
    options.maxRequests !== undefined &&
    (!Number.isInteger(options.maxRequests) || options.maxRequests < 0)
  ) {
    throw new Error(
      `maxRequests must be a whole number of 0 or more, got ${options.maxRequests}.`,
    );
  }
  const log = options.log ?? console.log;
  const sleep =
    options.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const now = options.now ?? (() => new Date());
  const limits = options.limits ?? JOB_LIMITS;

  const startedAt = now();
  const fetchMonth = currentFetchMonth(startedAt);
  if (
    options.execute &&
    !options.allowMonthStart &&
    startedAt.getUTCDate() === 1 &&
    startedAt.getUTCHours() < 3
  ) {
    throw new Error(
      "Too close to the start of a UTC month. Wait a few hours, or pass --allow-month-start.",
    );
  }

  const summary: PriceJobSummary = {
    selectedSymbols: 0,
    queued: 0,
    skippedCurrent: 0,
    likelyDelisted: [],
    requested: 0,
    saved: 0,
    newBars: 0,
    revisions: 0,
    reviewActions: 0,
    unexplainedMoves: 0,
    budgetSkipped: [],
    failedSymbols: [],
    stopReason: null,
  };

  // 1. Choose symbols. Removed members that count this month shrink the capacity.
  const stateEntries = await loadFetchStateEntries(db, fetchMonth);
  const liveEntries: FetchStateEntry[] = [...stateEntries];
  const countedSymbols = symbolsCountedInMonth(liveEntries, fetchMonth);
  const loaded = await loadPriceUniverseCandidates({
    asOf: toDateString(startedAt),
    universe: options.universe,
    countedSymbols,
  });
  const memberTickers = new Set(
    loaded.candidates.map((candidate) => candidate.ticker.toUpperCase()),
  );
  const removedCounted = [...countedSymbols].filter(
    (symbol) => !memberTickers.has(symbol) && symbol !== BENCHMARK_SYMBOL,
  ).length;
  const selection = selectPriceUniverse(loaded.candidates, {
    maxSymbols: TIINGO_SYMBOL_CAP - removedCounted,
  });
  summary.selectedSymbols = selection.tickers.length;
  log(
    `Month ${fetchMonth}: ${selection.tickers.length} symbols selected, ${selection.dropped.length} dropped, ` +
      `${removedCounted} removed symbol(s) still counted, ${countedSymbols.size} counted so far.`,
  );
  if (selection.budget.overCapacity) {
    log("WARNING: forced and already-counted symbols exceed the capacity.");
  }
  for (const failure of loaded.failures.slice(0, 10)) {
    log(`Candidate load failed: ${failure}`);
  }

  // 2. Build the queue.
  // A dry run writes nothing, so it only looks SPY up.
  const benchmarkCompanyId = options.execute
    ? await ensureBenchmarkCompany(db, BENCHMARK)
    : await findCompanyIdByCik(db, BENCHMARK.cik);
  const companyIdBySymbol = new Map(loaded.companyIdByTicker);
  if (benchmarkCompanyId !== null) {
    companyIdBySymbol.set(BENCHMARK_SYMBOL, benchmarkCompanyId);
  }
  const newestBarDates = await loadNewestBarDates(db);
  const stateBySymbol = new Map(
    stateEntries.map((entry) => [entry.symbol.toUpperCase(), entry]),
  );
  const onlySymbols = options.onlySymbols
    ? new Set(options.onlySymbols.map((symbol) => symbol.toUpperCase()))
    : null;

  const queueEntries: QueueEntry[] = selection.tickers
    .filter((symbol) => onlySymbols === null || onlySymbols.has(symbol))
    .map((symbol) => {
      const companyId = companyIdBySymbol.get(symbol);
      const state = stateBySymbol.get(symbol);
      return {
        symbol,
        newestStoredDate:
          companyId === undefined
            ? null
            : (newestBarDates.get(companyId) ?? null),
        lastAttemptAt: state?.lastAttemptAt ?? null,
        lastOutcome: state?.lastOutcome ?? null,
      };
    });
  // The target date is SPY's newest bar. Before SPY is fetched, SPY's stored bar estimates it.
  const storedBenchmarkId = companyIdBySymbol.get(BENCHMARK_SYMBOL);
  const estimatedTargetDate =
    storedBenchmarkId === undefined
      ? null
      : (newestBarDates.get(storedBenchmarkId) ?? null);
  const fetchQueue = buildFetchQueue(
    queueEntries,
    estimatedTargetDate,
    startedAt,
  );
  const queue = fetchQueue.queue;
  summary.queued = queue.length;
  summary.likelyDelisted = fetchQueue.likelyDelisted;
  const forceAll = options.forceAll ?? false;
  const estimatedToFetch = queue.filter((symbol) => {
    if (forceAll || symbol === BENCHMARK_SYMBOL) return true;
    const companyId = companyIdBySymbol.get(symbol);
    return !isCurrent(
      companyId === undefined ? null : (newestBarDates.get(companyId) ?? null),
      estimatedTargetDate,
    );
  }).length;
  const plannedRequests =
    options.maxRequests === undefined
      ? estimatedToFetch
      : Math.min(estimatedToFetch, options.maxRequests);
  log(
    `Queue: ${queue.length} symbols, about ${estimatedToFetch} to fetch (target date ${estimatedTargetDate ?? "unknown"}, estimated from the stored SPY bar). ` +
      `At ${limits.requestsPerHour}/hour this takes about ${(plannedRequests / limits.requestsPerHour).toFixed(1)} hours.`,
  );
  if (fetchQueue.likelyDelisted.length > 0) {
    log(
      `Likely delisted (fetched fine, ${LIKELY_DELISTED_AFTER_DAYS}+ days behind the target): ${fetchQueue.likelyDelisted.join(", ")}. ` +
        "Each is asked for again once a week.",
    );
  }

  if (!options.execute) {
    log(
      `Dry run. First symbols: ${queue.slice(0, 10).join(", ")}. Pass --run to fetch.`,
    );
    return summary;
  }

  // 3. Fetch, one symbol at a time.
  const requestTimes = await loadRecentRequestTimes(
    db,
    startedAt.getTime() - ONE_DAY_MS,
  );
  let consecutiveErrors = 0;
  // Unknown until SPY is saved in this run. While unknown, the job skips nothing.
  let targetDate: string | null = null;
  if (!forceAll && queue.length > 0 && !queue.includes(BENCHMARK_SYMBOL)) {
    log(
      "SPY is not in this run, so the target date is unknown. No symbol is skipped as current.",
    );
  }

  for (const symbol of queue) {
    const companyId = companyIdBySymbol.get(symbol);
    if (companyId === undefined) {
      log(`${symbol}: no company row, skipped`);
      continue;
    }
    if (
      options.maxRequests !== undefined &&
      summary.requested >= options.maxRequests
    ) {
      break;
    }
    if (
      !forceAll &&
      symbol !== BENCHMARK_SYMBOL &&
      isCurrent(newestBarDates.get(companyId) ?? null, targetDate)
    ) {
      summary.skippedCurrent += 1;
      continue;
    }
    if (!canFetchSymbol(symbol, liveEntries, fetchMonth)) {
      summary.budgetSkipped.push(symbol);
      if (symbol === BENCHMARK_SYMBOL) {
        // No SPY means no target date, so skipping and stale checks would be blind. Stop instead.
        summary.stopReason = "BENCHMARK_OVER_BUDGET";
        log(
          `WARNING: ${BENCHMARK_SYMBOL} does not fit under the ${TIINGO_SYMBOL_CAP}-symbol monthly cap. ` +
            "Stopping the run: without SPY there is no target date. Free a slot or wait for the next month.",
        );
        break;
      }
      continue;
    }

    const waitMs = msUntilNextRequest(requestTimes, now().getTime(), limits);
    if (waitMs > 0) {
      log(`Waiting ${(waitMs / 60_000).toFixed(1)} min for the rate limit.`);
      await sleep(waitMs);
    }

    const window = planFetchWindow(
      newestBarDates.get(companyId) ?? null,
      BACKFILL_START_DATE,
    );
    const requestedAt = now();
    const response = await fetchTiingoDailyCsv({
      symbol,
      startDate: window.startDate,
      endDate: toDateString(requestedAt),
      apiKey: options.apiKey,
    });
    requestTimes.push(requestedAt.getTime());
    summary.requested += 1;
    await logRequest(db, {
      symbol,
      requestedAt,
      httpStatus: response.httpStatus,
    });

    let classification: FetchClassification;
    let fetchedBars: TiingoBar[] = [];
    if (response.httpStatus === 200) {
      try {
        fetchedBars = parseTiingoDailyCsv(response.body);
        classification = classifyFetchOutcome(200, fetchedBars.length);
      } catch (error) {
        log(
          `${symbol}: parse failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        classification = { outcome: "error", countsTowardCap: true };
      }
    } else {
      classification = classifyFetchOutcome(response.httpStatus, 0);
      log(
        `${symbol}: HTTP ${response.httpStatus} (${classification.outcome}) ${response.body.slice(0, 120)}`,
      );
    }

    let newestBarDate: string | null = null;
    if (classification.outcome === "ok") {
      const storedBars = await loadStoredCloses(
        db,
        companyId,
        window.startDate,
      );
      const plan = planPriceSync({
        fetchedBars,
        storedBars,
        isBackfill: window.isBackfill,
      });
      // A backfill finds every bar "new" now. Its first-seen times mean nothing.
      await savePriceSync(
        db,
        companyId,
        { ...plan, newBarDates: window.isBackfill ? [] : plan.newBarDates },
        requestedAt,
      );
      newestBarDate = plan.newestBarDate;
      if (newestBarDate !== null) {
        newestBarDates.set(companyId, newestBarDate);
        if (symbol === BENCHMARK_SYMBOL) {
          targetDate = newestBarDate;
          log(`Target date ${targetDate} (SPY's newest bar).`);
        }
      }
      summary.saved += 1;
      summary.newBars += plan.newBarDates.length;
      summary.revisions += plan.revisions.length;
      const reviewCount = plan.actions.filter(
        (action) => action.kind === "review",
      ).length;
      summary.reviewActions += reviewCount;
      summary.unexplainedMoves += plan.unexplainedMoves.length;

      const notes: string[] = [
        `${fetchedBars.length} bars`,
        `${plan.newBarDates.length} new`,
      ];
      if (plan.revisions.length > 0) {
        const dates = plan.revisions.map((revision) => revision.date);
        notes.push(`REVISED ${dates.slice(0, 3).join(",")}`);
        const oldest = dates.reduce((first, second) =>
          second < first ? second : first,
        );
        if (
          daysBetween(oldest, toDateString(requestedAt)) > OLD_REVISION_DAYS
        ) {
          log(
            `WARNING ${symbol}: raw close revised on ${oldest}, more than ${OLD_REVISION_DAYS} days old. This reopens the price-source decision.`,
          );
        }
      }
      if (reviewCount > 0) notes.push(`${reviewCount} review row(s)`);
      if (plan.unexplainedMoves.length > 0) {
        notes.push(
          `unexplained moves ${plan.unexplainedMoves
            .map((move) => move.date)
            .slice(0, 3)
            .join(",")}`,
        );
      }
      log(`${symbol}: ${notes.join("; ")}`);
    }

    await recordFetchAttempt(db, {
      symbol,
      companyId,
      fetchMonth,
      classification,
      httpStatus: response.httpStatus,
      rowsStored: classification.outcome === "ok" ? fetchedBars.length : null,
      newestBarDate,
      attemptedAt: requestedAt,
    });
    liveEntries.push({
      symbol,
      fetchMonth,
      countsTowardCap: classification.countsTowardCap,
    });

    if (classification.outcome === "error") {
      consecutiveErrors += 1;
      summary.failedSymbols.push(symbol);
    } else if (classification.outcome !== "not_found") {
      consecutiveErrors = 0;
    }
    const stopReason = runStopReason(response.httpStatus, consecutiveErrors);
    if (stopReason) {
      summary.stopReason = stopReason;
      log(`Stopping the run: ${stopReason}.`);
      break;
    }
  }

  log(
    `Done. Requested ${summary.requested}, saved ${summary.saved}, new bars ${summary.newBars}, ` +
      `revisions ${summary.revisions}, review rows ${summary.reviewActions}, ` +
      `unexplained moves ${summary.unexplainedMoves}, skipped as current ${summary.skippedCurrent}, ` +
      `likely delisted ${summary.likelyDelisted.length}, budget-skipped ${summary.budgetSkipped.length}.`,
  );
  return summary;
}
