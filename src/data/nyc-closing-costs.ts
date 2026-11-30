/**
 * Planning tables for New York City closing costs (buyer + seller).
 * Not a quote. Attorneys and lenders provide exact figures.
 */

export const CLOSING_COSTS_FOOTNOTE =
  "Planning estimates. Your attorney and lender provide exact figures before you commit.";

export const SELLER_CLOSING_COSTS_FOOTNOTE =
  "Planning estimates. Your attorney provides exact transfer-tax and fee figures before you commit.";

/** NYS/NYC mansion tax brackets (purchase price). */
export const MANSION_TAX_BRACKETS: { min: number; max: number | null; ratePct: number }[] = [
  { min: 0, max: 999_999.99, ratePct: 0 },
  { min: 1_000_000, max: 1_999_999.99, ratePct: 1 },
  { min: 2_000_000, max: 2_999_999.99, ratePct: 1.25 },
  { min: 3_000_000, max: 4_999_999.99, ratePct: 1.5 },
  { min: 5_000_000, max: 9_999_999.99, ratePct: 2.25 },
  { min: 10_000_000, max: 14_999_999.99, ratePct: 2.5 },
  { min: 15_000_000, max: 19_999_999.99, ratePct: 2.75 },
  { min: 20_000_000, max: 24_999_999.99, ratePct: 3 },
  { min: 25_000_000, max: null, ratePct: 3.9 },
];

/** NYC mortgage recording tax on the loan (residential 1–3 family / condo / co-op typical). */
export const NYC_MORTGAGE_RECORDING_TAX = {
  under500kPct: 1.8,
  atOrAbove500kPct: 1.925,
  threshold: 500_000,
} as const;

/** Title + lender fee planning amounts (orientation only). */
export const TITLE_LENDER_FEES = {
  sample: true as const,
  lenderFees: 2_500,
  attorney: 3_500,
  titleBase: 1_200,
  titlePerMillion: 4_000,
} as const;

export function mansionTaxRate(price: number): number {
  const bracket = [...MANSION_TAX_BRACKETS].reverse().find((b) => price >= b.min);
  return bracket?.ratePct ?? 0;
}

export function mansionTax(price: number): number {
  return price * (mansionTaxRate(price) / 100);
}

export function mortgageRecordingTax(loanAmount: number): number {
  if (loanAmount <= 0) return 0;
  const pct =
    loanAmount < NYC_MORTGAGE_RECORDING_TAX.threshold
      ? NYC_MORTGAGE_RECORDING_TAX.under500kPct
      : NYC_MORTGAGE_RECORDING_TAX.atOrAbove500kPct;
  return loanAmount * (pct / 100);
}

export function titleAndLenderFees(price: number): {
  title: number;
  lenderFees: number;
  attorney: number;
} {
  const millions = Math.max(0, price) / 1_000_000;
  return {
    title: Math.round(TITLE_LENDER_FEES.titleBase + millions * TITLE_LENDER_FEES.titlePerMillion),
    lenderFees: TITLE_LENDER_FEES.lenderFees,
    attorney: TITLE_LENDER_FEES.attorney,
  };
}

export interface ClosingCostLine {
  id: string;
  label: string;
  /** `null` renders as an em dash placeholder (row still shown). */
  amount: number | null;
}

export function estimateBuyerClosingCosts(price: number, loanAmount: number): {
  lines: ClosingCostLine[];
  total: number;
} {
  const mansion = mansionTax(price);
  const recording = mortgageRecordingTax(loanAmount);
  const fees = titleAndLenderFees(price);
  const lines: ClosingCostLine[] = [
    {
      id: "mansion",
      label: `Mansion tax (${mansionTaxRate(price)}%)`,
      amount: Math.round(mansion),
    },
    {
      id: "recording",
      label:
        loanAmount >= NYC_MORTGAGE_RECORDING_TAX.threshold
          ? "NYC mortgage recording tax (~1.925%)"
          : "NYC mortgage recording tax (~1.8%)",
      amount: Math.round(recording),
    },
    { id: "title", label: "Title estimate", amount: fees.title },
    { id: "lender", label: "Lender fees estimate", amount: fees.lenderFees },
    { id: "attorney", label: "Buyer attorney estimate", amount: fees.attorney },
  ];
  return {
    lines,
    total: lines.reduce((sum, line) => sum + (line.amount ?? 0), 0),
  };
}

/** NYC RPTT for typical 1–3 family / condo / co-op residential (seller-paid). */
export const NYC_RPTT = {
  underOrEqual500kPct: 1,
  above500kPct: 1.425,
  threshold: 500_000,
} as const;

/** NYS real estate transfer tax (seller-paid, residential planning rate). */
export const NYS_TRANSFER_TAX_PCT = 0.4;

/** Seller attorney planning amount (orientation only). */
export const SELLER_ATTORNEY_FEE = 3_500;

export function nycRpttRate(price: number): number {
  return price > NYC_RPTT.threshold
    ? NYC_RPTT.above500kPct
    : NYC_RPTT.underOrEqual500kPct;
}

export function nycRptt(price: number): number {
  if (price <= 0) return 0;
  return price * (nycRpttRate(price) / 100);
}

export function nysTransferTax(price: number): number {
  if (price <= 0) return 0;
  return price * (NYS_TRANSFER_TAX_PCT / 100);
}

export function estimateSellerClosingCosts(price: number): {
  lines: ClosingCostLine[];
  total: number;
} {
  const rpttRate = nycRpttRate(price);
  const lines: ClosingCostLine[] = [
    {
      id: "rptt",
      label: `NYC transfer tax (RPTT ~${rpttRate}%)`,
      amount: Math.round(nycRptt(price)),
    },
    {
      id: "nys-transfer",
      label: `NYS transfer tax (~${NYS_TRANSFER_TAX_PCT}%)`,
      amount: Math.round(nysTransferTax(price)),
    },
    {
      id: "attorney",
      label: "Seller attorney estimate",
      amount: SELLER_ATTORNEY_FEE,
    },
  ];
  return {
    lines,
    total: lines.reduce((sum, line) => sum + (line.amount ?? 0), 0),
  };
}

/** Brokerage line items for the seller net-sheet comparison. */
export const TRADITIONAL_LISTING_PCT = 0.03;
export const TRADITIONAL_BUYER_AGENT_PCT = 0.025;
export const REALORA_FEE_PCT = 0.01;
export const REALORA_BUYER_AGENT_PCT = 0.01;

export function estimateBrokerageFees(
  price: number,
  plusOneBuyerAgent: boolean,
): {
  traditional: { lines: ClosingCostLine[]; total: number };
  realora: { lines: ClosingCostLine[]; total: number };
} {
  const traditionalLines: ClosingCostLine[] = [
    {
      id: "trad-listing",
      label: "Listing agent ~3%",
      amount: Math.round(price * TRADITIONAL_LISTING_PCT),
    },
    {
      id: "trad-buyer",
      label: "Buyer's agent ~2.5%",
      amount: Math.round(price * TRADITIONAL_BUYER_AGENT_PCT),
    },
  ];
  const realoraLines: ClosingCostLine[] = [
    {
      id: "realora",
      label: "Realora 1%",
      amount: Math.round(price * REALORA_FEE_PCT),
    },
    {
      id: "realora-buyer",
      label: plusOneBuyerAgent ? "Buyer's agent +1%" : "—",
      amount: plusOneBuyerAgent
        ? Math.round(price * REALORA_BUYER_AGENT_PCT)
        : null,
    },
  ];
  return {
    traditional: {
      lines: traditionalLines,
      total: traditionalLines.reduce((sum, line) => sum + (line.amount ?? 0), 0),
    },
    realora: {
      lines: realoraLines,
      total: realoraLines.reduce((sum, line) => sum + (line.amount ?? 0), 0),
    },
  };
}
