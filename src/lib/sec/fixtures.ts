import type { CompanyFacts, SecConcept, SecFact } from "./types";

/** Synthetic data shaped like SEC company facts. Numbers are illustrative, not real filings. */

const startFor = (end: string, days: number) =>
  new Date(Date.parse(end) - days * 86_400_000).toISOString().slice(0, 10);

/** Duration fact (income statement / cash flow). Defaults to a ~1 year period filed in a 10-K. */
export function dur(
  end: string,
  val: number,
  filed: string,
  overrides: { days?: number; form?: string } = {},
): SecFact {
  return {
    start: startFor(end, overrides.days ?? 364),
    end,
    val,
    accn: `acc-${filed}-${val}`,
    form: overrides.form ?? "10-K",
    filed,
  };
}

/** Instant fact (balance sheet). */
export function inst(
  end: string,
  val: number,
  filed: string,
  form = "10-K",
): SecFact {
  return { end, val, accn: `acc-${filed}-${val}`, form, filed };
}

export const usd = (...facts: SecFact[]): SecConcept => ({
  units: { USD: facts },
});
export const shares = (...facts: SecFact[]): SecConcept => ({
  units: { shares: facts },
});

export function makeFacts(usGaap: Record<string, SecConcept>): CompanyFacts {
  return { cik: 1, entityName: "Fixture Corp", facts: { "us-gaap": usGaap } };
}

const FY18 = "2018-09-29";
const FY19 = "2019-09-28";
const FY20 = "2020-09-26";

/** Three fiscal years with every trap we hit in the real data. */
export function appleLikeFacts(): CompanyFacts {
  return makeFacts({
    // FY2018 uses an old revenue tag; FY2019+ use the newer one (tag switch).
    SalesRevenueNet: usd(dur(FY18, 265_595e6, "2018-11-05")),
    RevenueFromContractWithCustomerExcludingAssessedTax: usd(
      dur(FY19, 260_174e6, "2019-10-31"),
      // Restated in the following year's 10-K (comparative column).
      dur(FY19, 260_000e6, "2020-10-30"),
      dur(FY20, 274_515e6, "2020-10-30"),
    ),
    NetIncomeLoss: usd(
      dur(FY18, 59_531e6, "2018-11-05"),
      // Quarterly value filed in a 10-Q: must be ignored.
      dur("2018-12-29", 19_965e6, "2019-01-30", { days: 91, form: "10-Q" }),
      // Even inside a 10-K, a ~quarter-long period must be ignored.
      dur("2018-12-29", 19_965e6, "2019-10-31", { days: 91 }),
      dur(FY19, 55_256e6, "2019-10-31"),
      dur(FY20, 57_411e6, "2020-10-30"),
    ),
    // GrossProfit is only tagged from FY2019; FY2018 must be derived from cost of sales.
    GrossProfit: usd(
      dur(FY19, 98_392e6, "2019-10-31"),
      dur(FY20, 104_956e6, "2020-10-30"),
    ),
    CostOfGoodsAndServicesSold: usd(dur(FY18, 163_756e6, "2018-11-05")),
    OperatingIncomeLoss: usd(
      dur(FY18, 70_898e6, "2018-11-05"),
      dur(FY19, 63_930e6, "2019-10-31"),
      dur(FY20, 66_288e6, "2020-10-30"),
    ),
    Assets: usd(
      inst(FY18, 365_725e6, "2018-11-05"),
      inst("2018-12-29", 340_000e6, "2019-01-30", "10-Q"), // quarter-end balance sheet: ignored
      inst(FY19, 338_516e6, "2019-10-31"),
      inst(FY20, 323_888e6, "2020-10-30"),
    ),
    // Debt pieces: FY2018 and FY2019 use current portion + commercial paper; FY2020 uses a DebtCurrent total.
    LongTermDebtNoncurrent: usd(
      inst(FY18, 93_735e6, "2018-11-05"),
      inst(FY19, 91_807e6, "2019-10-31"),
      inst(FY20, 98_667e6, "2020-10-30"),
    ),
    LongTermDebtCurrent: usd(
      inst(FY18, 8_784e6, "2018-11-05"),
      inst(FY19, 10_260e6, "2019-10-31"),
    ),
    CommercialPaper: usd(
      inst(FY18, 11_977e6, "2018-11-05"),
      inst(FY19, 5_980e6, "2019-10-31"),
    ),
    DebtCurrent: usd(inst(FY20, 13_769e6, "2020-10-30")),
    CommonStockSharesOutstanding: shares(
      inst(FY18, 4_754_986_000, "2018-11-05"),
    ),
  });
}

export { FY18, FY19, FY20 };
