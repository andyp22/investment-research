import type { NumericField } from "./types";

export type PeriodKind = "duration" | "instant";

export interface Candidate {
  tag: string;
  kind: PeriodKind;
}

const durationTag = (tag: string): Candidate => ({ tag, kind: "duration" });
const instantTag = (tag: string): Candidate => ({ tag, kind: "instant" });

/**
 * For each field, XBRL tags in priority order (us-gaap taxonomy).
 * For every fiscal period we take the first tag that has an annual value for it,
 * so a company that switched tags over the years is still handled.
 *
 * `totalDebt` is composite and `grossProfit` has a derived fallback; see asof.ts.
 */
export const CONCEPTS: Record<
  Exclude<NumericField, "totalDebt">,
  Candidate[]
> = {
  revenue: [
    durationTag("Revenues"),
    durationTag("RevenueFromContractWithCustomerExcludingAssessedTax"),
    durationTag("RevenueFromContractWithCustomerIncludingAssessedTax"),
    durationTag("SalesRevenueNet"),
    durationTag("SalesRevenueGoodsNet"),
    durationTag("SalesRevenueServicesNet"),
    // Utilities that report one total of regulated + unregulated revenue (DTE, XEL).
    durationTag("RegulatedAndUnregulatedOperatingRevenue"),
  ],
  grossProfit: [durationTag("GrossProfit")],
  ebit: [durationTag("OperatingIncomeLoss")],
  ebt: [
    durationTag(
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    ),
    durationTag(
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ),
  ],
  netIncome: [
    durationTag("NetIncomeLoss"),
    durationTag("ProfitLoss"),
    durationTag("NetIncomeLossAvailableToCommonStockholdersBasic"),
  ],
  incomeTaxExpense: [durationTag("IncomeTaxExpenseBenefit")],
  interestExpense: [
    durationTag("InterestExpense"),
    durationTag("InterestExpenseNonoperating"),
    durationTag("InterestExpenseDebt"),
    durationTag("InterestAndDebtExpense"),
  ],
  totalAssets: [instantTag("Assets")],
  totalEquity: [
    instantTag("StockholdersEquity"),
    instantTag("StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
  ],
  totalLiabilities: [instantTag("Liabilities")],
  // Can legitimately be negative (accumulated deficit); no positive-only handling.
  retainedEarnings: [instantTag("RetainedEarningsAccumulatedDeficit")],
  cash: [
    instantTag("CashAndCashEquivalentsAtCarryingValue"),
    instantTag("CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"),
    instantTag("Cash"),
  ],
  currentAssets: [instantTag("AssetsCurrent")],
  currentLiabilities: [instantTag("LiabilitiesCurrent")],
  // Cash outflows are reported as positive numbers in XBRL; we keep them positive.
  capex: [
    durationTag("PaymentsToAcquirePropertyPlantAndEquipment"),
    durationTag("PaymentsToAcquireProductiveAssets"),
    durationTag("PaymentsForCapitalImprovements"),
  ],
  depreciation: [
    durationTag("DepreciationDepletionAndAmortization"),
    durationTag("DepreciationAmortizationAndAccretionNet"),
    durationTag("DepreciationAndAmortization"),
    durationTag("Depreciation"),
  ],
  operatingCashFlow: [
    durationTag("NetCashProvidedByUsedInOperatingActivities"),
    durationTag("NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"),
  ],
  accountsReceivable: [
    instantTag("AccountsReceivableNetCurrent"),
    instantTag("ReceivablesNetCurrent"),
  ],
  dividendsPaid: [
    durationTag("PaymentsOfDividends"),
    durationTag("PaymentsOfDividendsCommonStock"),
  ],
  // Balance-sheet-date share count first; weighted average only as a fallback.
  sharesOutstanding: [
    instantTag("CommonStockSharesOutstanding"),
    durationTag("WeightedAverageNumberOfDilutedSharesOutstanding"),
    durationTag("WeightedAverageNumberOfSharesOutstandingBasic"),
  ],
};

export const GROSS_PROFIT_COST_TAGS: Candidate[] = [
  durationTag("CostOfRevenue"),
  durationTag("CostOfGoodsAndServicesSold"),
  durationTag("CostOfGoodsSold"),
];

export const DEBT = {
  longTermNoncurrent: [
    instantTag("LongTermDebtNoncurrent"),
    instantTag("LongTermDebtAndCapitalLeaseObligations"),
  ],
  /** Total long-term debt INCLUDING current maturities. Used only when no noncurrent figure exists. */
  longTermTotal: [instantTag("LongTermDebt")],
  /**
   * VRSN tags only this (issue 26). For other filers it can be a part of the debt, so it starts a total only
   * when above 0 and no long-term debt tag above has a value anywhere in the record window. It also raises an
   * existing total, as the floor tags below do.
   */
  seniorNotesFallback: [instantTag("SeniorNotes")],
  /**
   * Each of these, and SeniorNotes above, is all or part of the debt, so a total built above is raised to the
   * largest of them (issue 49: PHM tags only its small notes as LongTermDebt, SWKS only its noncurrent part).
   * Never added.
   */
  floor: [
    instantTag("DebtLongtermAndShorttermCombinedAmount"),
    instantTag("NotesPayable"),
  ],
  /** Total current debt (short-term borrowings + current maturities), when reported as one number. */
  currentTotal: [instantTag("DebtCurrent")],
  currentPortion: [instantTag("LongTermDebtCurrent")],
  commercialPaper: [instantTag("CommercialPaper")],
  shortTermBorrowings: [instantTag("ShortTermBorrowings")],
};

export const UNIT_FOR: Partial<Record<NumericField, string>> = {
  sharesOutstanding: "shares",
};
export const DEFAULT_UNIT = "USD";
