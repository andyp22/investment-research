import type { RankingParameters } from "./ranking";
import type { SnapshotEntry } from "./snapshot-build";

/**
 * Argument rules and report maths for `scripts/snapshot-fundamentals.ts`. Pure, so they can be tested.
 */

export interface SnapshotArgs {
  /** "YYYY-MM-DD" */
  asOf: string;
  universe: string;
  tagPolicy: "strict" | "fallback";
  write: boolean;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealDate(text: string): boolean {
  const match = DATE_PATTERN.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * A word that is not a real YYYY-MM-DD date is an error. It used to be ignored, and the run then
 * wrote today's rows over today's snapshot.
 */
export function parseSnapshotArgs(
  args: readonly string[],
  today: string,
): SnapshotArgs {
  let asOf: string | undefined;
  let universe = "sp500";
  let tagPolicy: SnapshotArgs["tagPolicy"] = "fallback";
  let write = false;

  for (const argument of args) {
    if (argument === "--write") write = true;
    else if (argument === "--strict") tagPolicy = "strict";
    else if (argument.startsWith("--universe=")) {
      universe = argument.slice("--universe=".length).trim();
      if (universe === "") throw new Error("--universe needs a name, e.g. --universe=sp500.");
    } else if (argument.startsWith("--")) {
      throw new Error(
        `Unknown option "${argument}". Options: --write, --strict, --universe=NAME.`,
      );
    } else {
      if (!isRealDate(argument)) {
        throw new Error(`"${argument}" is not a date. Use a real date as YYYY-MM-DD.`);
      }
      if (asOf !== undefined) throw new Error("Give at most one date.");
      asOf = argument;
    }
  }
  return { asOf: asOf ?? today, universe, tagPolicy, write };
}

/** Counts of each item, most frequent first. */
export function countBy(items: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item] = (counts[item] ?? 0) + 1;
  return Object.fromEntries(
    Object.entries(counts).sort((first, second) => second[1] - first[1]),
  );
}

/** Bins of 10 for an overall score; 90 and above is one bin, "90-100". */
export function binLabel(overallScore: number): string {
  const bin = Math.min(90, Math.floor(overallScore / 10) * 10);
  const upper = bin === 90 ? 100 : bin + 9;
  return `${String(bin).padStart(2, "0")}-${String(upper).padStart(2, "0")}`;
}

/** How well a set of scores separates companies: scores equal to 6 decimals count as tied. */
export function resolution(label: string, scores: readonly number[]) {
  if (scores.length === 0) {
    return {
      version: label,
      candidates: 0,
      distinctScores: 0,
      topScore: null,
      companiesAtTopScore: 0,
      largestTie: 0,
    };
  }
  const counts = new Map<string, number>();
  for (const value of scores) {
    const key = value.toFixed(6);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const top = Math.max(...scores);
  return {
    version: label,
    candidates: scores.length,
    distinctScores: counts.size,
    topScore: Number(top.toFixed(1)),
    companiesAtTopScore: counts.get(top.toFixed(6)) ?? 0,
    largestTie: Math.max(...counts.values()),
  };
}

/**
 * The fundamentals-1 overall score (binary trend pass share, no leverage-gate rule), only to compare the two
 * versions side by side. Null for a company fundamentals-1 would not have ranked.
 */
export function legacyOverall(
  entry: Pick<SnapshotEntry, "result">,
  parameters: Pick<
    RankingParameters,
    | "maxUncheckedGates"
    | "minPiotroskiComputable"
    | "minImprovementComputable"
    | "qualityWeight"
    | "improvementWeight"
  >,
): number | null {
  const result = entry.result;
  if (!result.scored) return null;
  if (
    result.failedGates.length > 0 ||
    result.uncheckedGates.length > parameters.maxUncheckedGates
  ) {
    return null;
  }
  const { passedCount, computableCount } = result.piotroski.score;
  if (computableCount < parameters.minPiotroskiComputable) return null;
  const computable = result.improvement.filter(
    (signal) => signal.status !== "not_computable",
  );
  if (computable.length < parameters.minImprovementComputable) return null;
  const quality = (100 * passedCount) / computableCount;
  const improvement =
    (100 * computable.filter((signal) => signal.status === "pass").length) /
    computable.length;
  return (
    (parameters.qualityWeight * quality +
      parameters.improvementWeight * improvement) /
    (parameters.qualityWeight + parameters.improvementWeight)
  );
}
