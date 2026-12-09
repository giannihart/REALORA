/** Shared Compliance Flags Agent types (safe for client imports). */

export const COMPLIANCE_AGENT_PROMPT_VERSION = "compliance-flags-v1";

export type DismissCategory = "false_positive" | "not_applicable" | "accepted_risk";

export type ComplianceSeverity = "low" | "medium" | "high" | "critical";

/**
 * Payload stored on agent_proposals.kind = 'compliance_flag'.
 * finding / severity / evidence / ruleId are rules-engine verbatim;
 * explanation + remediation are model-drafted (or deterministic fallback).
 */
export type ComplianceFlagProposalPayload = {
  ruleId: string;
  severity: ComplianceSeverity;
  finding: string;
  evidence: string[];
  explanation: string;
  remediation: string;
};
