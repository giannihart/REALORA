/** Shared Intake Agent types (safe for client imports). */

export const INTAKE_AGENT_PROMPT_VERSION = "intake-agent-v2";

export type IntakeFactSource = "intake_record" | "acris";

export type IntakeProvenanceFact = {
  claim: string;
  source: IntakeFactSource;
  field: string;
  value: string | number | boolean | null;
};

export type IntakeMissingItem = {
  field: string;
  label: string;
  why: string;
};

export type IntakeDiscrepancy = {
  field: string;
  intakeValue: string;
  acrisValue: string;
};

export type IntakeFlowStage =
  | "address_captured"
  | "awaiting_agreement"
  | "agreement_signed_awaiting_countersign"
  | "agreement_executed"
  | "media_scheduled"
  | "ready_for_portal_prep";

/**
 * Payload for agent_proposals.kind = 'intake_summary'.
 * Narrative is model-drafted; every factual claim carries provenance.
 */
export type IntakeSummaryProposalPayload = {
  shape: "intake_summary";
  narrative: string;
  stage: IntakeFlowStage;
  facts: IntakeProvenanceFact[];
  missing: IntakeMissingItem[];
  discrepancies: IntakeDiscrepancy[];
};
