/**
 * Pure checks for the price-source spike. No network, no DB, no file access.
 * Shapes follow Tiingo's end-of-day endpoint (CSV): raw `close`, `adjClose`,
 * `divCash` (non-zero on the ex-date) and `splitFactor` (not 1 on the ex-date).
 */

export interface PriceRow {
  /** YYYY-MM-DD (for splits and dividends this is the ex-date). */
  date: string;
  close: number;
  adjClose: number;
  divCash: number;
  splitFactor: number;
}

export type Status = "PASS" | "WARN" | "FAIL" | "INFO";

export interface Finding {
  status: Status;
  check: string;
  ticker: string;
  detail: string;
}

export interface ExpectedSplit {
  date: string;
  factor: number;
}

export interface KnownClose {
  ticker: string;
  date: string;
  close: number;
}

const finding = (
  status: Status,
  check: string,
  ticker: string,
  detail: string,
): Finding => ({ status, check, ticker, detail });

const DAY = 86_400_000;
const daysBetween = (a: string, b: string): number =>
  (Date.parse(a) - Date.parse(b)) / DAY;
const isSplit = (r: PriceRow): boolean => Math.abs(r.splitFactor - 1) > 1e-9;
/** Tiingo derives factors from rounded price ratios (AAPL 2014 comes back as 7.000007), so compare relatively. */
const sameFactor = (a: number, b: number): boolean =>
  Math.abs(a - b) <= 1e-4 * Math.abs(b);

/** Parse Tiingo's CSV by header name. Throws on an unexpected header (e.g. an error message body). */
export function parseTiingoCsv(text: string): PriceRow[] {
  const lines = text.trim().split(/\r?\n/);
  const header = (lines[0] ?? "").split(",").map((h) => h.trim());
  const idx = new Map<string, number>(
    header.map((h, i) => [h, i] as [string, number]),
  );
  for (const need of ["date", "close", "adjClose", "divCash", "splitFactor"]) {
    if (!idx.has(need)) {
      throw new Error(
        `Unexpected response (no "${need}" column): ${text.slice(0, 160)}`,
      );
    }
  }
  const cell = (cells: string[], name: string): string =>
    cells[idx.get(name)!] ?? "";
  const rows: PriceRow[] = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const c = line.split(",");
    const row: PriceRow = {
      date: cell(c, "date").slice(0, 10),
      close: Number(cell(c, "close")),
      adjClose: Number(cell(c, "adjClose")),
      divCash: Number(cell(c, "divCash")),
      splitFactor: Number(cell(c, "splitFactor")),
    };
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
      ![row.close, row.adjClose, row.divCash, row.splitFactor].every(
        Number.isFinite,
      )
    ) {
      throw new Error(`Unparseable row: ${line.slice(0, 160)}`);
    }
    rows.push(row);
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Every expected split is present with the right date and factor; anything else is listed for review. */
export function checkSplits(
  ticker: string,
  rows: PriceRow[],
  expected: ExpectedSplit[],
): Finding[] {
  const out: Finding[] = [];
  const actual = rows.filter(isSplit);
  const matched = new Set<string>();
  for (const e of expected) {
    const same = actual.find((a) => a.date === e.date);
    if (same) {
      matched.add(same.date);
      if (sameFactor(same.splitFactor, e.factor)) {
        out.push(
          finding(
            "PASS",
            "split",
            ticker,
            `${e.date} x${e.factor} as expected`,
          ),
        );
      } else if (sameFactor(same.splitFactor, 1 / e.factor)) {
        out.push(
          finding(
            "WARN",
            "split",
            ticker,
            `${e.date} reported as ${same.splitFactor}, the inverse of ${e.factor}; the convention differs`,
          ),
        );
      } else {
        out.push(
          finding(
            "FAIL",
            "split",
            ticker,
            `${e.date}: expected factor ${e.factor}, got ${same.splitFactor}`,
          ),
        );
      }
      continue;
    }
    const near = actual.find(
      (a) => !matched.has(a.date) && Math.abs(daysBetween(a.date, e.date)) <= 5,
    );
    if (near) {
      matched.add(near.date);
      out.push(
        finding(
          "WARN",
          "split",
          ticker,
          `expected ${e.date}, found ${near.date} (factor ${near.splitFactor})`,
        ),
      );
    } else {
      out.push(
        finding(
          "FAIL",
          "split",
          ticker,
          `expected split ${e.date} x${e.factor} is missing`,
        ),
      );
    }
  }
  for (const a of actual) {
    if (!matched.has(a.date)) {
      out.push(
        finding(
          "INFO",
          "split",
          ticker,
          `unlisted split or distribution ${a.date} factor ${a.splitFactor}; verify manually`,
        ),
      );
    }
  }
  return out;
}

/**
 * At each split date the RAW close must jump by the split ratio while adjClose stays smooth.
 * This proves `close` is as-traded (what the schema wants) and the adjusted series is consistent.
 */
export function checkRawVsAdjusted(
  ticker: string,
  rows: PriceRow[],
): Finding[] {
  const out: Finding[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cur = rows[i]!;
    const prev = rows[i - 1]!;
    if (!isSplit(cur)) continue;
    const s = cur.splitFactor;
    const raw = cur.close / prev.close;
    const adj = cur.adjClose / prev.adjClose;
    let status: Status = "PASS";
    const notes: string[] = [];
    if (Math.abs(raw * s - 1) < 0.25) {
      notes.push(`raw close x${raw.toFixed(3)}`);
    } else if (Math.abs(raw / s - 1) < 0.25) {
      status = "WARN";
      notes.push(
        `raw close x${raw.toFixed(3)} matches the factor only when inverted`,
      );
    } else {
      status = "FAIL";
      notes.push(
        `raw close x${raw.toFixed(3)} does not reflect factor ${s}; close may already be adjusted`,
      );
    }
    if (Math.abs(adj - 1) < 0.4) {
      notes.push(`adjClose x${adj.toFixed(3)} (smooth)`);
    } else {
      status = "FAIL";
      notes.push(`adjClose jumps x${adj.toFixed(3)}`);
    }
    out.push(
      finding(
        status,
        "raw-vs-adjusted",
        ticker,
        `${cur.date}: ${notes.join("; ")}`,
      ),
    );
  }
  return out;
}

/** A cash dividend worth this share of the prior close or more is almost certainly a share distribution booked as cash. */
const LARGE_DIVIDEND_SHARE = 0.2;
const isLargeDividend = (cur: PriceRow, prev: PriceRow): boolean =>
  cur.divCash > 0 &&
  prev.close > 0 &&
  cur.divCash / prev.close >= LARGE_DIVIDEND_SHARE;

/**
 * Large one-day raw moves with no recorded split: either a missed split or a real crash. Needs a human look.
 * Moves explained by a large dividend are left to checkLargeDividends so they are not reported twice.
 */
export function checkMissedSplits(ticker: string, rows: PriceRow[]): Finding[] {
  const hits: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cur = rows[i]!;
    const prev = rows[i - 1]!;
    if (isSplit(cur) || prev.close <= 0 || isLargeDividend(cur, prev)) continue;
    const ratio = cur.close / prev.close;
    if (ratio <= 0.55 || ratio >= 1.8)
      hits.push(`${cur.date} x${ratio.toFixed(2)}`);
  }
  if (hits.length === 0) {
    return [
      finding(
        "PASS",
        "missed-splits",
        ticker,
        "no unexplained one-day raw moves beyond -45% / +80%",
      ),
    ];
  }
  return [
    finding(
      "WARN",
      "missed-splits",
      ticker,
      `${hits.length} large move(s) with no split recorded: ${hits.slice(0, 5).join(", ")}`,
    ),
  ];
}

/**
 * Dividends of 20% or more of the share price. GOOGL 2014-04-03 is booked as a $567.97 cash dividend with
 * splitFactor 1: adjClose treats it correctly as a 2-for-1 equivalent, but corporate actions built from
 * divCash and splitFactor would show a 50% dividend and miss the doubling in share count.
 */
export function checkLargeDividends(
  ticker: string,
  rows: PriceRow[],
): Finding[] {
  const hits: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cur = rows[i]!;
    const prev = rows[i - 1]!;
    if (!isLargeDividend(cur, prev)) continue;
    hits.push(
      `${cur.date} $${cur.divCash.toFixed(2)} = ${((100 * cur.divCash) / prev.close).toFixed(0)}% of the prior close (raw close x${(cur.close / prev.close).toFixed(2)})`,
    );
  }
  if (hits.length === 0) {
    return [
      finding(
        "PASS",
        "large-dividends",
        ticker,
        "no dividend of 20% or more of the share price",
      ),
    ];
  }
  return [
    finding(
      "WARN",
      "large-dividends",
      ticker,
      `${hits.length} dividend(s) that look like a share distribution booked as cash: ${hits.slice(0, 3).join("; ")}. Treat as a split-like event, not a dividend`,
    ),
  ];
}

/** Trading days (taken from a reference series such as SPY) that this ticker lacks between its first and last date. */
export function checkCalendarGaps(
  ticker: string,
  rows: PriceRow[],
  calendar: string[],
): Finding[] {
  if (rows.length === 0) return [finding("FAIL", "gaps", ticker, "no rows")];
  const have = new Set(rows.map((r) => r.date));
  const first = rows[0]!.date;
  const last = rows[rows.length - 1]!.date;
  const missing = calendar.filter(
    (d) => d >= first && d <= last && !have.has(d),
  );
  if (missing.length === 0)
    return [
      finding("PASS", "gaps", ticker, "no missing trading days versus SPY"),
    ];
  const status: Status = missing.length <= 3 ? "WARN" : "FAIL";
  return [
    finding(
      status,
      "gaps",
      ticker,
      `${missing.length} trading day(s) missing versus SPY: ${missing.slice(0, 5).join(", ")}`,
    ),
  ];
}

export function checkFreshness(
  ticker: string,
  rows: PriceRow[],
  today: string,
): Finding[] {
  const last = rows[rows.length - 1];
  if (!last) return [finding("FAIL", "freshness", ticker, "no rows")];
  const age = daysBetween(today, last.date);
  const status: Status = age <= 4 ? "PASS" : age <= 10 ? "WARN" : "FAIL";
  return [
    finding(
      status,
      "freshness",
      ticker,
      `latest bar ${last.date} (${Math.round(age)} days before ${today})`,
    ),
  ];
}

/** Dividend counts per calendar year, for eyeballing against a known payer's schedule. */
export function checkDividends(
  ticker: string,
  rows: PriceRow[],
  today: string,
): Finding[] {
  const year = Number(today.slice(0, 4));
  const years = [year - 3, year - 2, year - 1];
  const divs = rows.filter((r) => r.divCash > 0);
  const counts = years.map(
    (y) => `${y}:${divs.filter((d) => d.date.startsWith(String(y))).length}`,
  );
  const last = divs[divs.length - 1];
  return [
    finding(
      "INFO",
      "dividends",
      ticker,
      `${counts.join(" ")}${last ? `; last ex-date ${last.date} $${last.divCash}` : "; none"}`,
    ),
  ];
}

/** Raw closes you have verified elsewhere (or that the script author remembers; see the note in price-spike.ts). */
export function checkKnownCloses(
  ticker: string,
  rows: PriceRow[],
  known: KnownClose[],
): Finding[] {
  const out: Finding[] = [];
  for (const k of known.filter((x) => x.ticker === ticker)) {
    const row = rows.find((r) => r.date === k.date);
    if (!row) {
      out.push(finding("WARN", "known-close", ticker, `${k.date}: no row`));
      continue;
    }
    const err = Math.abs(row.close / k.close - 1);
    out.push(
      finding(
        err <= 0.005 ? "PASS" : "WARN",
        "known-close",
        ticker,
        `${k.date}: got ${row.close}, reference ${k.close} (${(err * 100).toFixed(2)}% off)`,
      ),
    );
  }
  return out;
}

/** Compare this download with the previous one: raw closes should never be revised. */
export function compareSnapshots(
  ticker: string,
  oldRows: PriceRow[],
  newRows: PriceRow[],
): Finding[] {
  const out: Finding[] = [];
  const next = new Map(newRows.map((r) => [r.date, r]));
  const changedRaw: string[] = [];
  let changedAdj = 0;
  let missing = 0;
  for (const o of oldRows) {
    const n = next.get(o.date);
    if (!n) {
      missing++;
      continue;
    }
    if (Math.abs(n.close - o.close) > 1e-4)
      changedRaw.push(`${o.date} ${o.close}->${n.close}`);
    if (Math.abs(n.adjClose - o.adjClose) > 1e-4) changedAdj++;
  }
  const overlap = oldRows.length - missing;
  out.push(
    changedRaw.length === 0
      ? finding(
          "PASS",
          "revisions",
          ticker,
          `raw close unchanged on ${overlap} overlapping days`,
        )
      : finding(
          changedRaw.length <= 3 ? "WARN" : "FAIL",
          "revisions",
          ticker,
          `${changedRaw.length} raw close(s) changed since the last download: ${changedRaw.slice(0, 3).join(", ")}`,
        ),
  );
  if (missing > 0)
    out.push(
      finding(
        "WARN",
        "revisions",
        ticker,
        `${missing} date(s) present last time are now gone`,
      ),
    );
  out.push(
    finding(
      "INFO",
      "revisions",
      ticker,
      `adjClose changed on ${changedAdj} day(s) (expected after new dividends or splits); ${newRows.length - overlap} new day(s)`,
    ),
  );
  return out;
}

/** Rough size of a full backfill from what the sample actually downloaded. */
export function projectBandwidth(
  samples: { rows: number; bytes: number }[],
  symbols: number,
): { bytesPerRow: number; avgRows: number; estimatedMB: number } {
  const rows = samples.reduce((s, x) => s + x.rows, 0);
  const bytes = samples.reduce((s, x) => s + x.bytes, 0);
  const bytesPerRow = rows ? bytes / rows : 0;
  const avgRows = samples.length ? rows / samples.length : 0;
  return {
    bytesPerRow,
    avgRows,
    estimatedMB: (bytesPerRow * avgRows * symbols) / 1e6,
  };
}
