import { normalizeTicker } from "../sec/client";

/**
 * Argument rules for `scripts/ingest.ts facts`. Pure, so the rules can be tested.
 * An option it does not know is an error: a typo such as `--frce` must not run as something else.
 */

export interface FactsArgs {
  all: boolean;
  force: boolean;
  maxAgeDays: number;
  tickers: string[];
}

const DEFAULT_MAX_AGE_DAYS = 7;

function parseMaxAgeDays(text: string): number {
  const value = text.trim() === "" ? Number.NaN : Number(text);
  // No date is older than NaN, so a typo would quietly refresh nobody.
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(
      `--max-age-days needs a number of days, 0 or more (got "${text}").`,
    );
  }
  return value;
}

export function parseFactsArgs(args: readonly string[]): FactsArgs {
  let all = false;
  let force = false;
  let maxAgeDays = DEFAULT_MAX_AGE_DAYS;
  const tickers: string[] = [];

  for (const argument of args) {
    if (argument === "--all") all = true;
    else if (argument === "--force") force = true;
    else if (argument.startsWith("--max-age-days=")) {
      maxAgeDays = parseMaxAgeDays(argument.slice("--max-age-days=".length));
    } else if (argument.startsWith("--")) {
      throw new Error(
        `Unknown option "${argument}". Options: --all, --force, --max-age-days=N (with an equals sign).`,
      );
    } else {
      const ticker = normalizeTicker(argument);
      if (!tickers.includes(ticker)) tickers.push(ticker);
    }
  }

  if (all && tickers.length > 0) {
    throw new Error("Use --all or a list of tickers, not both.");
  }
  return { all, force, maxAgeDays, tickers };
}

const MILLISECONDS_PER_DAY = 86_400_000;

/**
 * The companies whose facts need a refresh: never fetched, or last fetched more than `maxAgeDays` ago.
 * A company fetched exactly `maxAgeDays` ago is not older, so it stays out. `force` keeps everyone.
 */
export function selectStaleCompanies<
  Company extends { lastFetchedAt: Date | null },
>(
  companies: readonly Company[],
  options: { force: boolean; maxAgeDays: number; now: number },
): Company[] {
  const cutoff = options.now - options.maxAgeDays * MILLISECONDS_PER_DAY;
  return companies.filter(
    (company) =>
      options.force ||
      company.lastFetchedAt === null ||
      company.lastFetchedAt.getTime() < cutoff,
  );
}
