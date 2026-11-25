import type { NumericField } from "./types";

export type PeriodKind = "duration" | "instant";

export interface Candidate {
  tag: string;
  kind: PeriodKind;
}

const d = (tag: string): Candidate => ({ tag, kind: "duration" });
const i = (tag: string): Candidate => ({ tag, kind: "instant" });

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
    d("Revenues"),
    d("RevenueFromContractWithCustomerExcludingAssessedTax"),
    d("RevenueFromContractWithCustomerIncludingAssessedTax"),
    d("SalesRevenueNet"),
    d("SalesRevenueGoodsNet"),
    d("SalesRevenueServicesNet"),
    // Utilities that report one total of regulated + unregulated revenue (DTE, XEL).
    d("RegulatedAndUnregulatedOperatingRevenue"),
  ],
  grossProfit: [d("GrossProfit")],
  ebit: [d("OperatingIncomeLoss")],
  ebt: [
    d(
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    ),
    d(
      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
    ),
  ],
  netIncome: [
    d("NetIncomeLoss"),
    d("ProfitLoss"),
    d("NetIncomeLossAvailableToCommonStockholdersBasic"),
  ],
  incomeTaxExpense: [d("IncomeTaxExpenseBenefit")],
  interestExpense: [
    d("InterestExpense"),
    d("InterestExpenseNonoperating"),
    d("InterestExpenseDebt"),
    d("InterestAndDebtExpense"),
  ],
  totalAssets: [i("Assets")],
  totalEquity: [
    i("StockholdersEquity"),
    i("StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
  ],
  totalLiabilities: [i("Liabilities")],
  // Can legitimately be negative (accumulated deficit); no positive-only handling.
  retainedEarnings: [i("RetainedEarningsAccumulatedDeficit")],
  cash: [
    i("CashAndCashEquivalentsAtCarryingValue"),
    i("CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"),
    i("Cash"),
  ],
  currentAssets: [i("AssetsCurrent")],
  currentLiabilities: [i("LiabilitiesCurrent")],
  // Cash outflows are reported as positive numbers in XBRL; we keep them positive.
  capex: [
    d("PaymentsToAcquirePropertyPlantAndEquipment"),
    d("PaymentsToAcquireProductiveAssets"),
    d("PaymentsForCapitalImprovements"),
  ],
  depreciation: [
    d("DepreciationDepletionAndAmortization"),
    d("DepreciationAmortizationAndAccretionNet"),
    d("DepreciationAndAmortization"),
    d("Depreciation"),
  ],
  operatingCashFlow: [
    d("NetCashProvidedByUsedInOperatingActivities"),
    d("NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"),
  ],
  accountsReceivable: [
    i("AccountsReceivableNetCurrent"),
    i("ReceivablesNetCurrent"),
  ],
  dividendsPaid: [
    d("PaymentsOfDividends"),
    d("PaymentsOfDividendsCommonStock"),
  ],
  // Balance-sheet-date share count first; weighted average only as a fallback.
  sharesOutstanding: [
    i("CommonStockSharesOutstanding"),
    d("WeightedAverageNumberOfDilutedSharesOutstanding"),
    d("WeightedAverageNumberOfSharesOutstandingBasic"),
  ],
};

export const GROSS_PROFIT_COST_TAGS: Candidate[] = [
  d("CostOfRevenue"),
  d("CostOfGoodsAndServicesSold"),
  d("CostOfGoodsSold"),
];

export const DEBT = {
  longTermNoncurrent: [
    i("LongTermDebtNoncurrent"),
    i("LongTermDebtAndCapitalLeaseObligations"),
  ],
  /** Total long-term debt INCLUDING current maturities. Used only when no noncurrent figure exists. */
  longTermTotal: [i("LongTermDebt")],
  /** Total current debt (short-term borrowings + current maturities), when reported as one number. */
  currentTotal: [i("DebtCurrent")],
  currentPortion: [i("LongTermDebtCurrent")],
  commercialPaper: [i("CommercialPaper")],
  shortTermBorrowings: [i("ShortTermBorrowings")],
};

export const UNIT_FOR: Partial<Record<NumericField, string>> = {
  sharesOutstanding: "shares",
};
export const DEFAULT_UNIT = "USD";
