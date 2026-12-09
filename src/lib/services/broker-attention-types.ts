/** Deterministic broker attention queue — code-owned, not model. */

export const BROKER_ATTENTION_RULES_VERSION = "broker-attention-v1";

/**
 * Ordering rules (broker-attention-v1), applied in this exact sequence.
 * Within each tier, older records come first unless noted.
 *
 * 1. Open compliance_flag proposals whose ruleId is
 *    verification_integrity.v1 OR platform_holds_funds.v1
 *    — created_at ASC (oldest first).
 * 2. All other open compliance_flag proposals, ordered by severity
 *    critical > high > medium > low, then created_at ASC within severity.
 * 3. Approvals with status pending or changes_requested — created_at ASC.
 * 4. Stalled deals (last non-agent event age ≥ STALL_DAYS; exclude
 *    post_close / fell_through) — days-since-last-event DESC (most stalled
 *    first). Events with type starting with "agent." are ignored for stall
 *    aging (shadow proposals are not deal progress). Deals with no qualifying
 *    events use infinite stall age (appear first in tier 4).
 *
 * Omitted when no record exists: the digest never estimates missing signals.
 */

export const INTEGRITY_RULE_IDS = [
  "verification_integrity.v1",
  "platform_holds_funds.v1",
] as const;

export type AttentionCategory =
  | "integrity_flag"
  | "compliance_flag"
  | "pending_approval"
  | "stalled_deal";

export type AttentionItem = {
  id: string;
  category: AttentionCategory;
  dealId: string;
  address: string;
  /** Stable sort key used by the rules (lower = earlier in queue). */
  sortKey: string;
  tier: 1 | 2 | 3 | 4;
  title: string;
  awaits: string;
  facts: {
    ruleId?: string;
    severity?: string;
    approvalId?: string;
    approvalKind?: string;
    approvalStatus?: string;
    dealState?: string;
    createdAt?: string;
    lastEventAt?: string | null;
    ageDays?: number;
    stallDays?: number;
    stallThresholdDays?: number;
    finding?: string;
  };
};
