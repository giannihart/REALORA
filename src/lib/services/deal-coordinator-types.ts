/** Shared Deal Coordinator types (safe for client imports). */

export const DEAL_COORDINATOR_PROMPT_VERSION = "deal-coordinator-v1";

export type ProposalKind =
  | "task"
  | "comms_draft"
  | "risk_flag"
  | "compliance_flag"
  | "offer_analysis"
  | "intake_summary"
  | "broker_digest"
  | "broker_decision_brief";

export type TaskProposalPayload = {
  title: string;
  why: string;
  dueContext: string | null;
  ownerRole: string | null;
  evidence: string[];
};

export type CommsDraftProposalPayload = {
  recipientRole: string;
  recipientUserId: string | null;
  recipientName: string | null;
  channel: "portal_message";
  threadKey: string;
  subject: string | null;
  body: string;
  evidence: string[];
};

export type RiskFlagProposalPayload = {
  what: string;
  when: string | null;
  evidence: string[];
};

export type ProposalPayload =
  | TaskProposalPayload
  | CommsDraftProposalPayload
  | RiskFlagProposalPayload;

export type CoordinatorProposal = {
  kind: ProposalKind;
  payload: ProposalPayload;
};
