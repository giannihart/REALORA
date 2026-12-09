"use server";

import {
  insertEvent,
  insertTaskRows,
  isStaff,
  requireActor,
  requireDealId,
} from "@/lib/actions/actor";
import { DealActionError, wrapError, type ActionResult } from "@/lib/actions/errors";
import type { Json, Tables } from "@/lib/database.types";
import {
  COMPLIANCE_AGENT_PROMPT_VERSION,
  composeComplianceFlags,
  compliancePayloadToJson,
  computeComplianceRulePrecision,
  type ComplianceFlagProposalPayload,
  type DismissCategory,
} from "@/lib/services/compliance-agent";

function requireStaff(actor: Awaited<ReturnType<typeof requireActor>>) {
  if (!isStaff(actor)) {
    throw new DealActionError("forbidden", "Staff only.");
  }
}

function asCompliancePayload(value: Json | null | undefined): ComplianceFlagProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const p = value as unknown as ComplianceFlagProposalPayload;
    if (typeof p.ruleId === "string" && typeof p.finding === "string") return p;
  }
  throw new DealActionError("validation", "Invalid compliance flag payload.");
}

export type AgentProposalRow = Tables<"agent_proposals">;

export async function generateComplianceFlagsAction(
  dealId: string,
): Promise<ActionResult<{ proposals: AgentProposalRow[]; reusedExisting: boolean }>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);

    const composed = await composeComplianceFlags(actor.admin, dealId);
    if (composed.reusedExisting) {
      return {
        ok: true,
        data: { proposals: composed.existing, reusedExisting: true },
      };
    }

    const inserted: AgentProposalRow[] = [];
    for (const payload of composed.proposals) {
      const { data, error } = await actor.admin
        .from("agent_proposals")
        .insert({
          deal_id: dealId,
          kind: "compliance_flag",
          status: "proposed",
          payload: compliancePayloadToJson(payload),
          snapshot_hash: composed.snapshotHash,
          model_id: composed.modelId,
          prompt_version: COMPLIANCE_AGENT_PROMPT_VERSION,
          input_hash: composed.inputHash,
          created_by: actor.userId,
        })
        .select("*")
        .single();
      if (error || !data) {
        throw new DealActionError(
          "validation",
          error?.message ?? "Could not store compliance flag.",
        );
      }
      await insertEvent(actor.admin, dealId, actor.userId, "agent.proposal_created", {
        proposal_id: data.id,
        kind: data.kind,
        rule_id: payload.ruleId,
        snapshot_hash: data.snapshot_hash,
        prompt_version: data.prompt_version,
        notify: false,
      });
      inserted.push(data);
    }

    return { ok: true, data: { proposals: inserted, reusedExisting: false } };
  } catch (error) {
    return wrapError(error);
  }
}

export async function acceptComplianceFlagAction(
  proposalId: string,
): Promise<ActionResult<AgentProposalRow>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    const { data: proposal, error } = await actor.admin
      .from("agent_proposals")
      .select("*")
      .eq("id", proposalId)
      .maybeSingle();
    if (error || !proposal) {
      throw new DealActionError("not_found", error?.message ?? "Proposal not found.");
    }
    if (proposal.kind !== "compliance_flag") {
      throw new DealActionError("validation", "Not a compliance flag.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed flags can be accepted.");
    }
    const payload = asCompliancePayload(proposal.payload);
    const dealId = requireDealId(proposal.deal_id, "Compliance flag");
    await insertTaskRows(actor.admin, dealId, actor.userId, [
      {
        title: `Compliance: ${payload.ruleId}`,
        description: `${payload.remediation}\n\nFinding: ${payload.finding}\nEvidence: ${payload.evidence.join("; ")}`,
        owner_role: "broker_of_record",
        due_date: null,
        auto: false,
      },
    ]);
    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "accepted",
        decided_by: actor.userId,
        decided_at: now,
      })
      .eq("id", proposalId)
      .select("*")
      .single();
    if (updErr || !updated) {
      throw new DealActionError("validation", updErr?.message ?? "Could not accept.");
    }
    await insertEvent(actor.admin, proposal.deal_id, actor.userId, "agent.proposal_accepted", {
      proposal_id: proposal.id,
      kind: proposal.kind,
      rule_id: payload.ruleId,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

/**
 * Edit applies to explanation (+ optional remediation) text only.
 * Finding, severity, evidence, and ruleId are frozen from the rules engine.
 */
export async function editComplianceFlagAction(
  proposalId: string,
  explanation: string,
  remediation?: string,
): Promise<ActionResult<AgentProposalRow>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    const { data: proposal, error } = await actor.admin
      .from("agent_proposals")
      .select("*")
      .eq("id", proposalId)
      .maybeSingle();
    if (error || !proposal) {
      throw new DealActionError("not_found", error?.message ?? "Proposal not found.");
    }
    if (proposal.kind !== "compliance_flag") {
      throw new DealActionError("validation", "Not a compliance flag.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed flags can be edited.");
    }
    if (!explanation.trim()) {
      throw new DealActionError("validation", "Explanation text is required.");
    }
    const original = asCompliancePayload(proposal.payload);
    const edited: ComplianceFlagProposalPayload = {
      ...original,
      explanation: explanation.trim(),
      remediation:
        remediation !== undefined ? remediation.trim() || original.remediation : original.remediation,
    };
    await insertTaskRows(
      actor.admin,
      requireDealId(proposal.deal_id, "Compliance flag"),
      actor.userId,
      [
      {
        title: `Compliance: ${edited.ruleId}`,
        description: `${edited.remediation}\n\nFinding: ${edited.finding}\nEvidence: ${edited.evidence.join("; ")}`,
        owner_role: "broker_of_record",
        due_date: null,
        auto: false,
      },
    ],
    );
    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "edited",
        edited_payload: compliancePayloadToJson(edited),
        decided_by: actor.userId,
        decided_at: now,
      })
      .eq("id", proposalId)
      .select("*")
      .single();
    if (updErr || !updated) {
      throw new DealActionError("validation", updErr?.message ?? "Could not edit.");
    }
    await insertEvent(actor.admin, proposal.deal_id, actor.userId, "agent.proposal_edited", {
      proposal_id: proposal.id,
      kind: proposal.kind,
      rule_id: edited.ruleId,
      proposed: proposal.payload,
      edited,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

export async function dismissComplianceFlagAction(
  proposalId: string,
  category: DismissCategory,
  reason?: string,
): Promise<ActionResult<AgentProposalRow>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    if (
      category !== "false_positive" &&
      category !== "not_applicable" &&
      category !== "accepted_risk"
    ) {
      throw new DealActionError(
        "validation",
        "Dismiss category required: false_positive | not_applicable | accepted_risk.",
      );
    }
    const { data: proposal, error } = await actor.admin
      .from("agent_proposals")
      .select("*")
      .eq("id", proposalId)
      .maybeSingle();
    if (error || !proposal) {
      throw new DealActionError("not_found", error?.message ?? "Proposal not found.");
    }
    if (proposal.kind !== "compliance_flag") {
      throw new DealActionError("validation", "Not a compliance flag.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed flags can be dismissed.");
    }
    const payload = asCompliancePayload(proposal.payload);
    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "dismissed",
        dismiss_category: category,
        dismiss_reason: reason?.trim() || null,
        decided_by: actor.userId,
        decided_at: now,
      })
      .eq("id", proposalId)
      .select("*")
      .single();
    if (updErr || !updated) {
      throw new DealActionError("validation", updErr?.message ?? "Could not dismiss.");
    }
    await insertEvent(actor.admin, proposal.deal_id, actor.userId, "agent.proposal_dismissed", {
      proposal_id: proposal.id,
      kind: proposal.kind,
      rule_id: payload.ruleId,
      dismiss_category: category,
      reason: reason?.trim() || null,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

export async function complianceRulePrecisionAction(): Promise<
  ActionResult<ReturnType<typeof computeComplianceRulePrecision>>
> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    const { data, error } = await actor.admin
      .from("agent_proposals")
      .select("kind, status, payload, dismiss_category")
      .eq("kind", "compliance_flag");
    if (error) throw new DealActionError("validation", error.message);
    return { ok: true, data: computeComplianceRulePrecision(data ?? []) };
  } catch (error) {
    return wrapError(error);
  }
}
