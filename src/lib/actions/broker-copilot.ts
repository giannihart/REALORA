"use server";

import {
  insertEvent,
  isStaff,
  requireActor,
} from "@/lib/actions/actor";
import { DealActionError, wrapError, type ActionResult } from "@/lib/actions/errors";
import type { Json, Tables } from "@/lib/database.types";
import {
  BROKER_COPILOT_PROMPT_VERSION,
  brokerCopilotPayloadToJson,
  composeBrokerCopilotProposals,
  type BrokerDecisionBriefPayload,
  type BrokerDigestProposalPayload,
} from "@/lib/services/broker-copilot";

function requireStaff(actor: Awaited<ReturnType<typeof requireActor>>) {
  if (!isStaff(actor)) {
    throw new DealActionError("forbidden", "Staff only.");
  }
}

export type AgentProposalRow = Tables<"agent_proposals">;

function isBrokerCopilotRow(row: Pick<AgentProposalRow, "kind" | "prompt_version">) {
  return (
    row.kind === "broker_digest" ||
    row.kind === "broker_decision_brief" ||
    row.prompt_version === BROKER_COPILOT_PROMPT_VERSION
  );
}

function asDigest(value: Json | null | undefined): BrokerDigestProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as unknown as BrokerDigestProposalPayload;
    if (payload.shape === "broker_digest" && typeof payload.narrative === "string") {
      return payload;
    }
  }
  throw new DealActionError("validation", "Invalid broker digest payload.");
}

function asBrief(value: Json | null | undefined): BrokerDecisionBriefPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as unknown as BrokerDecisionBriefPayload;
    if (
      payload.shape === "broker_decision_brief" &&
      typeof payload.narrative === "string" &&
      typeof payload.approvalId === "string"
    ) {
      return payload;
    }
  }
  throw new DealActionError("validation", "Invalid broker decision brief payload.");
}

async function supersedeStale(
  actor: Awaited<ReturnType<typeof requireActor>>,
  snapshotHash: string,
) {
  const { data: stale } = await actor.admin
    .from("agent_proposals")
    .select("id, kind, deal_id, prompt_version, snapshot_hash")
    .eq("status", "proposed")
    .eq("prompt_version", BROKER_COPILOT_PROMPT_VERSION)
    .neq("snapshot_hash", snapshotHash)
    .in("kind", ["broker_digest", "broker_decision_brief"]);

  const now = new Date().toISOString();
  for (const row of stale ?? []) {
    const { error } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "dismissed",
        dismiss_reason: "superseded by updated portfolio snapshot",
        decided_by: actor.userId,
        decided_at: now,
      })
      .eq("id", row.id);
    if (error) continue;
    await insertEvent(
      actor.admin,
      row.deal_id,
      actor.userId,
      "agent.proposal_dismissed",
      {
        proposal_id: row.id,
        kind: row.kind,
        reason: "superseded by updated portfolio snapshot",
        notify: false,
      },
    );
  }
}

export async function listBrokerCopilotProposalsAction(): Promise<
  ActionResult<AgentProposalRow[]>
> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    const { data, error } = await actor.admin
      .from("agent_proposals")
      .select("*")
      .in("kind", ["broker_digest", "broker_decision_brief"])
      .order("created_at", { ascending: false });
    if (error) throw new DealActionError("validation", error.message);
    return { ok: true, data: data ?? [] };
  } catch (error) {
    return wrapError(error);
  }
}

export async function generateBrokerCopilotAction(): Promise<
  ActionResult<{ proposals: AgentProposalRow[]; reusedExisting: boolean }>
> {
  try {
    const actor = await requireActor();
    requireStaff(actor);

    const composed = await composeBrokerCopilotProposals(actor.admin);
    if (composed.reusedExisting) {
      return { ok: true, data: { proposals: composed.existing, reusedExisting: true } };
    }

    await supersedeStale(actor, composed.attention.snapshotHash);

    const inserted: AgentProposalRow[] = [];
    for (const proposal of composed.proposals) {
      const { data, error } = await actor.admin
        .from("agent_proposals")
        .insert({
          deal_id: proposal.dealId,
          kind: proposal.kind,
          status: "proposed",
          payload: brokerCopilotPayloadToJson(proposal.payload),
          snapshot_hash: composed.attention.snapshotHash,
          model_id: composed.modelId,
          prompt_version: BROKER_COPILOT_PROMPT_VERSION,
          input_hash: composed.inputHash,
          created_by: actor.userId,
        })
        .select("*")
        .single();
      if (error || !data) {
        throw new DealActionError(
          "validation",
          error?.message ??
            "Could not store broker copilot proposal. Apply migration 0018 if kind/nullable deal_id is rejected.",
        );
      }
      await insertEvent(actor.admin, proposal.dealId, actor.userId, "agent.proposal_created", {
        proposal_id: data.id,
        kind: data.kind,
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

/**
 * Accept means the brief/digest was useful and is kept on the record.
 * Executes nothing — no approval, flag, or deal state change.
 */
export async function acceptBrokerCopilotProposalAction(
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
    if (!isBrokerCopilotRow(proposal)) {
      throw new DealActionError("validation", "Not a broker-copilot proposal.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be accepted.");
    }
    if (proposal.kind === "broker_digest") asDigest(proposal.payload);
    else asBrief(proposal.payload);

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
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

export async function editBrokerCopilotProposalAction(
  proposalId: string,
  narrative: string,
): Promise<ActionResult<AgentProposalRow>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    if (!narrative.trim()) {
      throw new DealActionError("validation", "Narrative is required.");
    }
    const { data: proposal, error } = await actor.admin
      .from("agent_proposals")
      .select("*")
      .eq("id", proposalId)
      .maybeSingle();
    if (error || !proposal) {
      throw new DealActionError("not_found", error?.message ?? "Proposal not found.");
    }
    if (!isBrokerCopilotRow(proposal)) {
      throw new DealActionError("validation", "Not a broker-copilot proposal.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be edited.");
    }

    let editedPayload: Json;
    if (proposal.kind === "broker_digest") {
      const original = asDigest(proposal.payload);
      editedPayload = brokerCopilotPayloadToJson({
        ...original,
        narrative: narrative.trim(),
      });
    } else {
      const original = asBrief(proposal.payload);
      editedPayload = brokerCopilotPayloadToJson({
        ...original,
        narrative: narrative.trim(),
      });
    }

    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "edited",
        edited_payload: editedPayload,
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
      proposed: proposal.payload,
      edited: editedPayload,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

export async function dismissBrokerCopilotProposalAction(
  proposalId: string,
  reason?: string,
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
    if (!isBrokerCopilotRow(proposal)) {
      throw new DealActionError("validation", "Not a broker-copilot proposal.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be dismissed.");
    }
    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "dismissed",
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
      reason: reason?.trim() || null,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}
