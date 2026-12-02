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
  (t) => [
    uniqueIndex("companies_cik_uq").on(t.cik),
    index("companies_ticker_idx").on(t.ticker),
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
  (t) => [uniqueIndex("universe_members_uq").on(t.universe, t.companyId)],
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
  (t) => [
    uniqueIndex("sec_facts_uq").on(
      t.companyId,
      t.tag,
      t.unit,
      t.periodEnd,
      t.accn,
    ),
    index("sec_facts_asof_idx").on(t.companyId, t.periodEnd, t.filedDate),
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
  (t) => [primaryKey({ columns: [t.companyId, t.date] })],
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
    kind: text("kind").notNull(), // "split" | "dividend"
    /** Split ratio: 4-for-1 is numerator 4, denominator 1. */
    splitNumerator: doublePrecision("split_numerator"),
    splitDenominator: doublePrecision("split_denominator"),
    /** Cash dividend per share. */
    amount: doublePrecision("amount"),
    source: text("source").notNull(),
  },
  (t) => [
    uniqueIndex("corporate_actions_uq").on(t.companyId, t.exDate, t.kind),
  ],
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
  (t) => [
    uniqueIndex("analysis_snapshots_uq").on(
      t.companyId,
      t.asOfDate,
      t.methodologyVersion,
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
  (t) => [
    index("positions_company_idx").on(t.companyId),
    index("positions_open_idx").on(t.isOpen),
  ],
);
