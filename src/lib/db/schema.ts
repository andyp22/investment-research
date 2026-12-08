import {
  bigint,
  bigserial,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Dates use { mode: "string" } so they stay "YYYY-MM-DD" strings end to end
 * (no timezone surprises), matching what src/lib/sec produces.
 */

/** Which scoring models apply. Banks, insurers, and REITs must not go through the industrial models. */
export const scoringRoute = pgEnum("scoring_route", [
  "unclassified",
  "industrial",
  "financial",
  "real_estate",
  "excluded",
]);

/* ------------------------------------------------------------------ */
/* Universe                                                            */
/* ------------------------------------------------------------------ */

export const companies = pgTable(
  "companies",
  {
    id: serial("id").primaryKey(),
    /** SEC Central Index Key. The stable identity: tickers change, CIKs do not. */
    cik: integer("cik").notNull(),
    ticker: text("ticker").notNull(),
    name: text("name"),
    sic: text("sic"),
    sicDescription: text("sic_description"),
    /** GICS sector and sub-industry from the constituents CSV. Current classification, not point-in-time. */
    gicsSector: text("gics_sector"),
    gicsSubIndustry: text("gics_sub_industry"),
    exchange: text("exchange"),
    scoringRoute: scoringRoute("scoring_route")
      .notNull()
      .default("unclassified"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("companies_cik_uq").on(table.cik),
    index("companies_ticker_idx").on(table.ticker),
  ],
);

/** Index membership, so the S&P 500 scan can later widen to the whole market without a redesign. */
export const universeMembers = pgTable(
  "universe_members",
  {
    id: serial("id").primaryKey(),
    universe: text("universe").notNull(), // e.g. "sp500", "us-all"
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    addedOn: date("added_on", { mode: "string" }),
    removedOn: date("removed_on", { mode: "string" }),
  },
  (table) => [uniqueIndex("universe_members_uq").on(table.universe, table.companyId)],
);

/* ------------------------------------------------------------------ */
/* SEC fundamentals (versioned)                                        */
/* ------------------------------------------------------------------ */

/**
 * One row per (company, XBRL tag, fiscal period, FILING). Only annual 10-K values for
 * the tags we use are stored (see src/lib/sec/concepts.ts), so this stays small.
 *
 * Keeping a row for every filing, instead of only the latest value, is what makes
 * point-in-time queries possible: "what did we know on date X" is
 * `filed_date <= X`, taking the latest filing per (tag, period). It also keeps the
 * original (pre-split, pre-restatement) numbers alongside the restated ones.
 *
 * Derived fields (gross profit, total debt) are NOT stored; they're computed from these
 * rows at read time, so changing the mapping never requires a re-download.
 */
export const secFacts = pgTable(
  "sec_facts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(), // us-gaap tag name
    unit: text("unit").notNull(), // "USD" | "shares"
    periodStart: date("period_start", { mode: "string" }), // null for balance-sheet (instant) values
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    value: doublePrecision("value").notNull(),
    accn: text("accn").notNull(), // accession number of the filing
    form: text("form").notNull(), // 10-K, 10-K/A, ...
    filedDate: date("filed_date", { mode: "string" }).notNull(),
    fy: integer("fy"),
    fp: text("fp"),
  },
  (table) => [
    uniqueIndex("sec_facts_uq").on(
      table.companyId,
      table.tag,
      table.unit,
      table.periodEnd,
      table.accn,
    ),
    index("sec_facts_asof_idx").on(table.companyId, table.periodEnd, table.filedDate),
  ],
);

/** Tracks incremental refreshes so we only refetch a company when a new filing may exist. */
export const secFetchState = pgTable("sec_fetch_state", {
  companyId: integer("company_id")
    .primaryKey()
    .references(() => companies.id, { onDelete: "cascade" }),
  lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }).notNull(),
  latestFiledDate: date("latest_filed_date", { mode: "string" }),
  lastStatus: integer("last_status"),
});

/* ------------------------------------------------------------------ */
/* Market data                                                         */
/* ------------------------------------------------------------------ */

/**
 * Store the raw close as traded. `adjClose` from free feeds is rewritten whenever a later
 * split or dividend happens, so for backtests compute adjustments yourself from
 * `corporate_actions`.
 */
export const priceDaily = pgTable(
  "price_daily",
  {
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    open: doublePrecision("open"),
    high: doublePrecision("high"),
    low: doublePrecision("low"),
    close: doublePrecision("close").notNull(),
    adjClose: doublePrecision("adj_close"),
    volume: bigint("volume", { mode: "number" }),
    source: text("source").notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.date] })],
);

/** Splits and dividends. Needed to put share counts and prices on a common basis. */
export const corporateActions = pgTable(
  "corporate_actions",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    exDate: date("ex_date", { mode: "string" }).notNull(),
    kind: text("kind").notNull(), // "split" | "dividend" | "review"
    /** Split ratio: 4-for-1 is numerator 4, denominator 1. */
    splitNumerator: doublePrecision("split_numerator"),
    splitDenominator: doublePrecision("split_denominator"),
    /** Cash dividend per share. For kind 'review', the vendor factor or the cash amount, see note. */
    amount: doublePrecision("amount"),
    source: text("source").notNull(),
    /** Why a "review" row was quarantined, or where a share distribution came from. */
    note: text("note"),
  },
  (table) => [
    uniqueIndex("corporate_actions_uq").on(table.companyId, table.exDate, table.kind),
  ],
);

/**
 * One row per symbol per calendar month. Counts every symbol fetched, including removed members.
 * Counting rule (owner-reported 2026-12-02, unchecked at the vendor):
 *   ok or empty 200 response -> counts toward the 500-symbol cap.
 *   404, 429, 401            -> do not count.
 * `countsTowardCap` turns true on the first counting fetch and never turns back.
 */
export const priceFetchState = pgTable(
  "price_fetch_state",
  {
    id: serial("id").primaryKey(),
    symbol: text("symbol").notNull(),
    /** Kept when a company leaves the index. Null if the symbol never had a company row. */
    companyId: integer("company_id").references(() => companies.id, {
      onDelete: "set null",
    }),
    /** Calendar month in UTC, "YYYY-MM". */
    fetchMonth: text("fetch_month").notNull(),
    countsTowardCap: boolean("counts_toward_cap").notNull().default(false),
    /** Kept so the guard can also test a rolling 30-day window if Tiingo turns out to use one. */
    firstCountedAt: timestamp("first_counted_at", { withTimezone: true }),
    lastAttemptAt: timestamp("last_attempt_at", {
      withTimezone: true,
    }).notNull(),
    /** "ok" | "empty" | "not_found" | "rate_limited" | "auth_error" | "error" */
    lastOutcome: text("last_outcome").notNull(),
    lastHttpStatus: integer("last_http_status"),
    rowsStored: integer("rows_stored"),
    newestBarDate: date("newest_bar_date", { mode: "string" }),
  },
  (table) => [
    uniqueIndex("price_fetch_state_symbol_month_uq").on(
      table.symbol,
      table.fetchMonth,
    ),
  ],
);

/** When each day's bar first appeared at Tiingo. Answers "when is the day's bar ready". */
export const priceBarFirstSeen = pgTable(
  "price_bar_first_seen",
  {
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    barDate: date("bar_date", { mode: "string" }).notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.companyId, table.barDate] })],
);

/** A stored raw close that a later pull changed. The price-source decision reopens if old dates appear here. */
export const priceRevisions = pgTable(
  "price_revisions",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    barDate: date("bar_date", { mode: "string" }).notNull(),
    previousClose: doublePrecision("previous_close").notNull(),
    newClose: doublePrecision("new_close").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("price_revisions_company_idx").on(table.companyId)],
);

export const priceRequestLog = pgTable(
  "price_request_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    symbol: text("symbol").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
    httpStatus: integer("http_status").notNull(),
  },
  (table) => [index("price_request_log_requested_idx").on(table.requestedAt)],
);

/* ------------------------------------------------------------------ */
/* Analysis results                                                    */
/* ------------------------------------------------------------------ */

/**
 * Dated score snapshots. These are what make an honest forward test possible:
 * record what the system said on each day, then compare to what happened.
 */
export const analysisSnapshots = pgTable(
  "analysis_snapshots",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    asOfDate: date("as_of_date", { mode: "string" }).notNull(),
    /** Bump when scoring logic or weights change, so old snapshots stay interpretable. */
    methodologyVersion: text("methodology_version").notNull(),
    qualityScore: doublePrecision("quality_score"),
    valuationScore: doublePrecision("valuation_score"),
    momentumScore: doublePrecision("momentum_score"),
    riskScore: doublePrecision("risk_score"),
    overallScore: doublePrecision("overall_score"),
    price: doublePrecision("price"),
    fairValueBear: doublePrecision("fair_value_bear"),
    fairValueBase: doublePrecision("fair_value_base"),
    fairValueBull: doublePrecision("fair_value_bull"),
    /** Full inputs and component outputs, for audit. */
    detail: jsonb("detail"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("analysis_snapshots_uq").on(
      table.companyId,
      table.asOfDate,
      table.methodologyVersion,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Portfolio                                                           */
/* ------------------------------------------------------------------ */

/** A position with its exit rules decided up front. Brokerage sync (SnapTrade) fills `externalId` later. */
export const positions = pgTable(
  "positions",
  {
    id: serial("id").primaryKey(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    source: text("source").notNull().default("manual"), // "manual" | "snaptrade"
    externalId: text("external_id"),
    openedOn: date("opened_on", { mode: "string" }).notNull(),
    entryPrice: doublePrecision("entry_price").notNull(),
    shares: doublePrecision("shares").notNull(),
    targetPrice: doublePrecision("target_price"),
    stopPrice: doublePrecision("stop_price"),
    /** If nothing has happened by this date, reassess. */
    timeStopOn: date("time_stop_on", { mode: "string" }),
    thesis: text("thesis"),
    closedOn: date("closed_on", { mode: "string" }),
    exitPrice: doublePrecision("exit_price"),
    exitReason: text("exit_reason"),
    isOpen: boolean("is_open").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("positions_company_idx").on(table.companyId),
    index("positions_open_idx").on(table.isOpen),
  ],
);
