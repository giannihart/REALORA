/** Shared Offer Analyst Agent types (safe for client imports). */

export const OFFER_ANALYST_PROMPT_VERSION = "offer-analyst-v1";

export type OfferAnalysisShape = "per_offer" | "comparison";

export type OfferAnalysisFacts = {
  offerId: string;
  offerLabel: string;
  priceCents: number;
  netCents: number;
  financing: string;
  verificationBadge: string;
  closeDate: string | null;
  expiresAt: string | null;
  contingencies: string[];
  buyerAgent: string;
  rankingPosition: number;
  highestNetInSet: boolean;
  strongestCertaintyInSet: boolean;
  fastestCloseInSet: boolean;
  slowestCloseInSet: boolean;
};

/**
 * Payload stored on agent_proposals.kind = 'offer_analysis'.
 * Narrative is model-drafted; all facts are code/record-sourced and frozen.
 */
export type OfferAnalysisProposalPayload = {
  shape: OfferAnalysisShape;
  narrative: string;
  facts: OfferAnalysisFacts[];
};
