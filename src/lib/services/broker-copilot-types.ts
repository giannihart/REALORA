/** Shared Broker Copilot types (safe for client imports). */

export const BROKER_COPILOT_PROMPT_VERSION = "broker-copilot-v1";

export type BrokerDigestItemFact = {
  id: string;
  category: string;
  tier: number;
  dealId: string;
  address: string;
  title: string;
  awaits: string;
  facts: Record<string, string | number | boolean | null | undefined>;
};

/**
 * Payload for agent_proposals.kind = 'broker_digest' (deal_id NULL).
 * Narrative is model-drafted; queue order and facts are frozen from records.
 */
export type BrokerDigestProposalPayload = {
  shape: "broker_digest";
  narrative: string;
  attentionVersion: string;
  asOf: string;
  items: BrokerDigestItemFact[];
};

/**
 * Payload for agent_proposals.kind = 'broker_decision_brief'.
 * Checks are reviewer points — never conclusions.
 */
export type BrokerDecisionBriefPayload = {
  shape: "broker_decision_brief";
  approvalId: string;
  approvalKind: string;
  dealId: string;
  address: string;
  narrative: string;
  checks: string[];
  facts: {
    approvalStatus: string;
    approvalCreatedAt: string;
    dealState: string;
    parties: string[];
    agreementStatus: string | null;
    openFlagRuleIds: string[];
    keyDates: string[];
  };
};
