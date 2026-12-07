export type ScoringRoute =
  | "unclassified"
  | "industrial"
  | "financial"
  | "real_estate"
  | "excluded";

export interface ClassifyInput {
  /** Four-digit SIC code from SEC submissions. */
  sic?: string | null;
  /** GICS sector name (e.g. from the S&P 500 list). When present it decides alone; SIC is ignored. */
  gicsSector?: string | null;
}

/**
 * Decide which scoring models a company should go through.
 *
 * Banks, insurers, and REITs report differently (no gross profit or current assets, debt is
 * mostly deposits or property financing), so industrial models such as Altman Z are misleading
 * for them. This is a coarse router, not a verdict. Without a GICS sector, the SIC code errs
 * toward keeping them out of the industrial scan.
 */
export function classify({ sic, gicsSector }: ClassifyInput): ScoringRoute {
  const sector = gicsSector?.trim().toLowerCase();
  if (sector === "financials") return "financial";
  if (sector === "real estate") return "real_estate";
  // Owner 2026-12-06: GICS beats SIC. Health insurers (SIC 6324, GICS Health Care) are industrial.
  if (sector) return "industrial";

  if (!sic) return "unclassified";
  const code = Number.parseInt(sic, 10);
  if (!Number.isFinite(code)) return "unclassified";

  if (code === 6770) return "excluded"; // blank-check shells
  if (code === 6798 || (code >= 6500 && code < 6600)) return "real_estate";
  if (code >= 6000 && code < 7000) return "financial";
  return "industrial";
}
