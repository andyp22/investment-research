/**
 * Argument rules for `scripts/price-sync.ts`. Pure, so the rules can be tested.
 * The job spends Tiingo budget, so nothing is guessed: an option it does not know, a stray word, or a
 * `--max` that is not a whole number is an error, never a silent default.
 */

export interface PriceSyncArgs {
  universe: string;
  /** False is a dry run. */
  execute: boolean;
  onlySymbols: string[] | undefined;
  maxRequests: number | undefined;
  forceAll: boolean;
  allowMonthStart: boolean;
}

const VALUE_OPTIONS = ["--only", "--max", "--universe"];

export function parsePriceSyncArgs(args: readonly string[]): PriceSyncArgs {
  const result: PriceSyncArgs = {
    universe: "sp500",
    execute: false,
    onlySymbols: undefined,
    maxRequests: undefined,
    forceAll: false,
    allowMonthStart: false,
  };

  for (const argument of args) {
    if (argument.startsWith("--skip-hours")) {
      throw new Error(
        "--skip-hours is removed. The job now skips symbols that already have SPY's newest bar. Use --force to fetch them anyway.",
      );
    }
    if (argument === "--run") result.execute = true;
    else if (argument === "--force") result.forceAll = true;
    else if (argument === "--allow-month-start") result.allowMonthStart = true;
    else if (argument.startsWith("--only=")) {
      const symbols = argument
        .slice("--only=".length)
        .split(",")
        .map((symbol) => symbol.trim().toUpperCase())
        .filter((symbol) => symbol !== "");
      if (symbols.length === 0) {
        throw new Error("--only needs at least one symbol, e.g. --only=SPY,AAPL.");
      }
      result.onlySymbols = symbols;
    } else if (argument.startsWith("--max=")) {
      const text = argument.slice("--max=".length);
      // A typo must never turn into "no limit": NaN makes every limit check false.
      if (!/^\d+$/.test(text)) {
        throw new Error(`--max needs a whole number of 0 or more (got "${text}").`);
      }
      result.maxRequests = Number(text);
    } else if (argument.startsWith("--universe=")) {
      const universe = argument.slice("--universe=".length).trim();
      if (universe === "") throw new Error("--universe needs a name, e.g. --universe=sp500.");
      result.universe = universe;
    } else if (argument.startsWith("--")) {
      const name = argument.split("=")[0]!;
      const hint = VALUE_OPTIONS.includes(name)
        ? ` ${name} needs a value with an equals sign, e.g. ${name}=...`
        : "";
      throw new Error(`Unknown option "${argument}".${hint}`);
    } else {
      throw new Error(`Unexpected argument "${argument}". Options start with --.`);
    }
  }
  return result;
}
