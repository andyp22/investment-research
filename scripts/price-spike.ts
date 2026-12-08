/**
 * Price-source spike (session 1b): pull daily prices and splits for a small set of tickers from
 * Tiingo's free tier and check them. Touches no database; writes snapshots to data/price-spike/.
 *
 * Usage:
 *   pnpm tsx --env-file=.env.local scripts/price-spike.ts [TICKER...]
 * Needs TIINGO_API_KEY in .env.local. Defaults to 13 tickers (13 requests, 13 of the 500
 * monthly unique symbols). Run it again a few days later: the second run compares against the
 * first and flags any revised raw closes.
 *
 * The expected splits below are well-known corporate actions (date and ratio). KNOWN_CLOSES come
 * from the script author's memory, not from a data file: if they WARN, confirm against a second
 * source (a Yahoo Finance or broker chart) before blaming the feed.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  checkCalendarGaps,
  checkDividends,
  checkFreshness,
  checkKnownCloses,
  checkLargeDividends,
  checkMissedSplits,
  checkRawVsAdjusted,
  checkSplits,
  compareSnapshots,
  parseTiingoCsv,
  projectBandwidth,
  type ExpectedSplit,
  type Finding,
  type KnownClose,
  type PriceRow,
} from "./price-spike-checks";

const DEFAULT_TICKERS = [
  "AAPL",
  "TSLA",
  "NVDA",
  "AMZN",
  "GOOGL",
  "WMT",
  "AVGO",
  "CMG",
  "JPM",
  "COST",
  "KO",
  "BRK-B",
  "SPY",
];
const START_DATE = "2010-01-01";
const SNAPSHOT_DIR = path.join("data", "price-spike");
const SP500_SYMBOLS = 503; // rough; replace with `wc -l data/sp500_companies.csv` minus the header

const EXPECTED_SPLITS: Record<string, ExpectedSplit[]> = {
  AAPL: [
    { date: "2014-06-09", factor: 7 },
    { date: "2020-08-31", factor: 4 },
  ],
  TSLA: [
    { date: "2020-08-31", factor: 5 },
    { date: "2022-08-25", factor: 3 },
  ],
  NVDA: [
    { date: "2021-07-20", factor: 4 },
    { date: "2024-06-10", factor: 10 },
  ],
  AMZN: [{ date: "2022-06-06", factor: 20 }],
  GOOGL: [{ date: "2022-07-18", factor: 20 }],
  WMT: [{ date: "2024-02-26", factor: 3 }],
  AVGO: [{ date: "2024-07-15", factor: 10 }],
  CMG: [{ date: "2024-06-26", factor: 50 }],
  KO: [{ date: "2012-08-13", factor: 2 }],
  "BRK-B": [{ date: "2010-01-21", factor: 50 }],
};

const KNOWN_CLOSES: KnownClose[] = [
  { ticker: "AAPL", date: "2020-08-28", close: 499.23 },
  { ticker: "AAPL", date: "2020-08-31", close: 129.04 },
];

async function fetchCsv(
  ticker: string,
  key: string,
  today: string,
): Promise<{ text: string; bytes: number }> {
  const url =
    `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(ticker)}/prices` +
    `?startDate=${START_DATE}&endDate=${today}&format=csv`;
  const res = await fetch(url, {
    headers: { Authorization: `Token ${key}` },
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status} ${res.statusText}: ${text.slice(0, 200)}`,
    );
  }
  return { text, bytes: Buffer.byteLength(text) };
}

function printFindings(
  ticker: string,
  rows: PriceRow[] | null,
  findings: Finding[],
): void {
  const count = (status: string) => findings.filter((finding) => finding.status === status).length;
  const span =
    rows && rows.length
      ? `${rows.length} rows ${rows[0]!.date}..${rows[rows.length - 1]!.date}`
      : "no data";
  console.log(
    `\n${ticker.padEnd(6)} ${span} | PASS ${count("PASS")}  WARN ${count("WARN")}  FAIL ${count("FAIL")}  INFO ${count("INFO")}`,
  );
  for (const finding of findings) {
    if (finding.status === "PASS") continue;
    console.log(`  ${finding.status.padEnd(4)} ${finding.check}: ${finding.detail}`);
  }
}

async function main(): Promise<void> {
  const key = process.env.TIINGO_API_KEY;
  if (!key) throw new Error("Set TIINGO_API_KEY in .env.local");
  const today = new Date().toISOString().slice(0, 10);
  const args = process.argv.slice(2).map((argument) => argument.toUpperCase());
  const tickers = args.length ? args : DEFAULT_TICKERS;
  if (!tickers.includes("SPY")) tickers.push("SPY"); // trading calendar for the gap check
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });

  const rowsBy = new Map<string, PriceRow[]>();
  const samples: { rows: number; bytes: number }[] = [];
  const perTicker = new Map<string, Finding[]>();
  const failed = new Map<string, string>();

  for (const ticker of tickers) {
    const findings: Finding[] = [];
    perTicker.set(ticker, findings);
    try {
      const { text, bytes } = await fetchCsv(ticker, key, today);
      const rows = parseTiingoCsv(text);
      rowsBy.set(ticker, rows);
      samples.push({ rows: rows.length, bytes });
      const file = path.join(SNAPSHOT_DIR, `${ticker}.csv`);
      if (fs.existsSync(file)) {
        findings.push(
          ...compareSnapshots(
            ticker,
            parseTiingoCsv(fs.readFileSync(file, "utf8")),
            rows,
          ),
        );
      }
      fs.writeFileSync(file, text);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      failed.set(ticker, msg);
      findings.push({ status: "FAIL", check: "fetch", ticker: ticker, detail: msg });
    }
  }

  const calendar = (rowsBy.get("SPY") ?? []).map((row) => row.date);
  for (const [ticker, rows] of rowsBy) {
    const tickerFindings = perTicker.get(ticker)!;
    tickerFindings.push(...checkSplits(ticker, rows, EXPECTED_SPLITS[ticker] ?? []));
    tickerFindings.push(...checkRawVsAdjusted(ticker, rows));
    tickerFindings.push(...checkMissedSplits(ticker, rows));
    tickerFindings.push(...checkLargeDividends(ticker, rows));
    tickerFindings.push(...checkFreshness(ticker, rows, today));
    tickerFindings.push(...checkDividends(ticker, rows, today));
    tickerFindings.push(...checkKnownCloses(ticker, rows, KNOWN_CLOSES));
    if (ticker !== "SPY" && calendar.length)
      tickerFindings.push(...checkCalendarGaps(ticker, rows, calendar));
  }

  for (const ticker of tickers)
    printFindings(ticker, rowsBy.get(ticker) ?? null, perTicker.get(ticker) ?? []);

  const all = [...perTicker.values()].flat();
  const countStatus = (status: string) => all.filter((finding) => finding.status === status).length;
  console.log(
    `\n=== TOTAL: PASS ${countStatus("PASS")}  WARN ${countStatus("WARN")}  FAIL ${countStatus("FAIL")}  INFO ${countStatus("INFO")} ===`,
  );

  if (samples.length) {
    const projection = projectBandwidth(samples, SP500_SYMBOLS);
    console.log(
      `\nBandwidth: ${projection.bytesPerRow.toFixed(0)} bytes/row (decoded CSV), ~${projection.avgRows.toFixed(0)} rows/ticker since ${START_DATE}.` +
        `\nFull backfill of ${SP500_SYMBOLS} symbols is about ${projection.estimatedMB.toFixed(0)} MB (free cap: 1 GB/month, unverified how Tiingo counts compressed transfers).`,
    );
    console.log(
      `Request pacing: ${SP500_SYMBOLS} requests at 50/hour is about ${(SP500_SYMBOLS / 50).toFixed(1)} hours for one full pass.`,
    );
  }
  if (failed.size)
    console.log(`\nFetch failures: ${[...failed.keys()].join(", ")}`);
  process.exitCode = all.some((finding) => finding.status === "FAIL") ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
