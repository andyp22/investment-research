import {
  classifyCorporateActions,
  findUnexplainedMoves,
  type ClassifiedAction,
  type UnexplainedMove,
} from "./corporate-actions";
import type { TiingoBar } from "./tiingo-csv";

/**
 * Plan what one fetch changes. Pure: no DB, no network.
 *
 * Each run re-pulls an overlap window of recent bars. That window gives revision monitoring
 * and catches actions missed by a late run. Raw closes are not split-adjusted at Tiingo
 * (confirmed by the spike), so any change to a stored raw close is a real revision.
 *
 * Stored `adj_close` on old rows goes stale after a later split or dividend. Nothing may
 * rely on it. Compute adjustments from `corporate_actions` and the raw close.
 */

/** Calendar days re-pulled before the newest stored bar. 14 days cover at least 5 trading days. */
export const REPULL_OVERLAP_DAYS = 14;

/** Any raw close difference above this counts as a revision. */
export const REVISION_TOLERANCE = 1e-6;

export interface FetchWindow {
  startDate: string;
  isBackfill: boolean;
}

export function planFetchWindow(
  newestStoredDate: string | null,
  backfillStartDate: string,
  overlapDays: number = REPULL_OVERLAP_DAYS,
): FetchWindow {
  if (newestStoredDate === null) {
    return { startDate: backfillStartDate, isBackfill: true };
  }
  const startMs =
    Date.parse(`${newestStoredDate}T00:00:00Z`) - overlapDays * 86_400_000;
  return {
    startDate: new Date(startMs).toISOString().slice(0, 10),
    isBackfill: false,
  };
}

export interface StoredBar {
  date: string;
  close: number;
}

export interface BarRevision {
  date: string;
  previousClose: number;
  newClose: number;
}

export interface SyncPlan {
  /** Every fetched bar. Upsert them all. This also refreshes adjClose inside the window. */
  barsToUpsert: TiingoBar[];
  /** Dates with no stored bar. Record the first-seen time for each. */
  newBarDates: string[];
  revisions: BarRevision[];
  actions: ClassifiedAction[];
  /** One-day moves of -45% or +80% with no recorded split. Log them for review. */
  unexplainedMoves: UnexplainedMove[];
  newestBarDate: string | null;
}

export interface PlanInput {
  /** Sorted oldest first (parseTiingoDailyCsv does this). */
  fetchedBars: readonly TiingoBar[];
  storedBars: readonly StoredBar[];
  isBackfill: boolean;
}

export function planPriceSync(input: PlanInput): SyncPlan {
  const { fetchedBars, storedBars, isBackfill } = input;
  const storedCloseByDate = new Map(
    storedBars.map((storedBar) => [storedBar.date, storedBar.close]),
  );

  const newBarDates: string[] = [];
  const revisions: BarRevision[] = [];
  for (const bar of fetchedBars) {
    const storedClose = storedCloseByDate.get(bar.date);
    if (storedClose === undefined) {
      newBarDates.push(bar.date);
    } else if (Math.abs(bar.close - storedClose) > REVISION_TOLERANCE) {
      revisions.push({
        date: bar.date,
        previousClose: storedClose,
        newClose: bar.close,
      });
    }
  }

  // The first bar of an incremental window has no prior bar here. Its actions are already stored.
  const firstFetchedDate = fetchedBars[0]?.date;
  const allActions = classifyCorporateActions(fetchedBars);
  const actions =
    isBackfill || firstFetchedDate === undefined
      ? allActions
      : allActions.filter((action) => action.exDate > firstFetchedDate);

  const explainedDates = new Set(
    actions
      .filter((action) => action.kind !== "dividend")
      .map((action) => action.exDate),
  );

  return {
    barsToUpsert: [...fetchedBars],
    newBarDates,
    revisions,
    actions,
    unexplainedMoves: findUnexplainedMoves(fetchedBars, explainedDates),
    newestBarDate: fetchedBars[fetchedBars.length - 1]?.date ?? null,
  };
}
