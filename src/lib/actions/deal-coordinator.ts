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
  DEAL_COORDINATOR_PROMPT_VERSION,
  composeDealCoordinatorProposals,
  proposalToJson,
  type CommsDraftProposalPayload,
  type ProposalKind,
  type ProposalPayload,
  type TaskProposalPayload,
} from "@/lib/services/deal-coordinator";

function requireStaff(actor: Awaited<ReturnType<typeof requireActor>>) {
  if (!isStaff(actor)) {
    throw new DealActionError("forbidden", "Staff only.");
  }
}

function asPayload(value: Json | null | undefined): ProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as unknown as ProposalPayload;
  }
  throw new DealActionError("validation", "Invalid proposal payload.");
}

export type AgentProposalRow = Tables<"agent_proposals">;

function isCoordinatorRow(row: Pick<AgentProposalRow, "kind" | "prompt_version">) {
  return row.prompt_version === DEAL_COORDINATOR_PROMPT_VERSION;
}

/**
 * Dismiss open coordinator proposals whose snapshot no longer matches current
 * deal facts (e.g. "Chase seller intake checklist" left standing after live).
 */
async function supersedeStaleCoordinatorProposals(
  actor: Awaited<ReturnType<typeof requireActor>>,
  dealId: string,
  snapshotHash: string,
) {
  const { data: stale } = await actor.admin
    .from("agent_proposals")
    .select("id, kind, prompt_version, snapshot_hash, payload")
    .eq("deal_id", dealId)
    .eq("status", "proposed")
    .eq("prompt_version", DEAL_COORDINATOR_PROMPT_VERSION)
    .neq("snapshot_hash", snapshotHash);

  const now = new Date().toISOString();
  for (const row of stale ?? []) {
    if (!isCoordinatorRow(row)) continue;
    const { error } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "dismissed",
        dismiss_reason: "superseded by updated deal snapshot",
        decided_by: actor.userId,
        decided_at: now,
      })
      .eq("id", row.id);
    if (error) continue;
    await insertEvent(actor.admin, dealId, actor.userId, "agent.proposal_dismissed", {
      proposal_id: row.id,
      kind: row.kind,
      reason: "superseded by updated deal snapshot",
      notify: false,
    });
  }
}

export async function listDealProposalsAction(
  dealId: string,
): Promise<ActionResult<AgentProposalRow[]>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    const { data, error } = await actor.admin
      .from("agent_proposals")
      .select("*")
      .eq("deal_id", dealId)
      .order("created_at", { ascending: false });
    if (error) throw new DealActionError("validation", error.message);
    return { ok: true, data: data ?? [] };
  } catch (error) {
    return wrapError(error);
  }
}

export async function generateDealProposalsAction(
  dealId: string,
): Promise<ActionResult<{ proposals: AgentProposalRow[]; reusedExisting: boolean }>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);

    const composed = await composeDealCoordinatorProposals(actor.admin, dealId);
    // Always clear open proposals whose premises have resolved (snapshot moved),
    // even when this generation inserts nothing new.
    await supersedeStaleCoordinatorProposals(actor, dealId, composed.facts.snapshotHash);

    if (composed.reusedExisting) {
      return {
        ok: true,
        data: { proposals: composed.existing, reusedExisting: true },
      };
    }

    const inserted: AgentProposalRow[] = [];
    for (const proposal of composed.proposals) {
      const { data, error } = await actor.admin
        .from("agent_proposals")
        .insert({
          deal_id: dealId,
          kind: proposal.kind,
          status: "proposed",
          payload: proposalToJson(proposal.payload),
          snapshot_hash: composed.facts.snapshotHash,
          model_id: composed.modelId,
          prompt_version: DEAL_COORDINATOR_PROMPT_VERSION,
          input_hash: composed.inputHash,
          created_by: actor.userId,
        })
        .select("*")
        .single();
      if (error || !data) {
        throw new DealActionError("validation", error?.message ?? "Could not store proposal.");
      }
      await insertEvent(actor.admin, dealId, actor.userId, "agent.proposal_created", {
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

async function applyAcceptanceSideEffects(
  actor: Awaited<ReturnType<typeof requireActor>>,
  proposal: AgentProposalRow,
  effective: ProposalPayload,
) {
  if (proposal.kind === "task") {
    const task = effective as TaskProposalPayload;
    await insertTaskRows(
      actor.admin,
      requireDealId(proposal.deal_id, "Task proposal"),
      actor.userId,
      [
      {
        title: task.title,
        description: task.why,
        owner_role: task.ownerRole,
        due_date: task.dueContext,
        auto: false,
      },
    ],
    );
    return;
  }
  if (proposal.kind === "risk_flag") {
    // Acknowledge only — no deal mutation.
    return;
  }
  // comms_draft: do not send on accept. AE must click Send.
}

export async function acceptDealProposalAction(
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
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be accepted.");
    }
    const payload = asPayload(proposal.payload);
    await applyAcceptanceSideEffects(actor, proposal, payload);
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

export async function editDealProposalAction(
  proposalId: string,
  editedPayload: ProposalPayload,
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
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be edited.");
    }
    if (proposal.kind === "task") {
      const t = editedPayload as TaskProposalPayload;
      if (!t.title?.trim() || !t.why?.trim()) {
        throw new DealActionError("validation", "Task needs a title and why.");
      }
    }
    if (proposal.kind === "comms_draft") {
      const c = editedPayload as CommsDraftProposalPayload;
      if (!c.body?.trim()) {
        throw new DealActionError("validation", "Comms draft needs a body.");
      }
    }
    if (proposal.kind === "risk_flag") {
      const r = editedPayload as { what?: string };
      if (!r.what?.trim()) {
        throw new DealActionError("validation", "Risk flag needs a what.");
      }
    }

    await applyAcceptanceSideEffects(actor, proposal, editedPayload);
    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "edited",
        edited_payload: proposalToJson(editedPayload),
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

export async function dismissDealProposalAction(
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

/**
 * Human-initiated send for an accepted/edited portal comms draft.
 * Generation and accept never send; this AE click is the send.
 */
export async function sendAcceptedCommsDraftAction(
  proposalId: string,
): Promise<ActionResult<{ messageId: string }>> {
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
    if (proposal.kind !== "comms_draft") {
      throw new DealActionError("validation", "Not a comms draft.");
    }
    if (proposal.status !== "accepted" && proposal.status !== "edited") {
      throw new DealActionError("validation", "Accept or edit the draft before sending.");
    }
    const effective =
      proposal.status === "edited" && proposal.edited_payload
        ? asPayload(proposal.edited_payload)
        : asPayload(proposal.payload);
    const draft = effective as CommsDraftProposalPayload;
    if (!draft.body?.trim()) {
      throw new DealActionError("validation", "Draft body is empty.");
    }
    const threadKey = draft.threadKey?.trim() || "seller";
    const dealId = requireDealId(proposal.deal_id, "Comms draft");
    const { data: message, error: msgErr } = await actor.admin
      .from("messages")
      .insert({
        deal_id: dealId,
        thread_key: threadKey,
        sender_id: actor.userId,
        body: draft.body.trim(),
      })
      .select("id")
      .single();
    if (msgErr || !message) {
      throw new DealActionError("validation", msgErr?.message ?? "Could not send.");
    }
    await insertEvent(actor.admin, dealId, actor.userId, "message.sent", {
      thread_key: threadKey,
      proposal_id: proposal.id,
      source: "agent_comms_draft",
    });
    return { ok: true, data: { messageId: message.id } };
  } catch (error) {
    return wrapError(error);
  }
}

export async function proposalAcceptanceRatesAction(): Promise<
  ActionResult<Record<ProposalKind, { proposed: number; accepted: number; edited: number; dismissed: number; acceptanceRate: number | null }>>
> {
  try {
    const actor = await requireActor();
    requireStaff(actor);
    const { data, error } = await actor.admin.from("agent_proposals").select("kind, status");
    if (error) throw new DealActionError("validation", error.message);
    const kinds: ProposalKind[] = [
      "task",
      "comms_draft",
      "risk_flag",
      "compliance_flag",
      "offer_analysis",
      "intake_summary",
      "broker_digest",
      "broker_decision_brief",
    ];
    const stats = Object.fromEntries(
      kinds.map((k) => [
        k,
        { proposed: 0, accepted: 0, edited: 0, dismissed: 0, acceptanceRate: null as number | null },
      ]),
    ) as Record<
      ProposalKind,
      { proposed: number; accepted: number; edited: number; dismissed: number; acceptanceRate: number | null }
    >;
    for (const row of data ?? []) {
      const bucket = stats[row.kind as ProposalKind];
      if (!bucket) continue;
      if (row.status === "proposed") bucket.proposed += 1;
      if (row.status === "accepted") bucket.accepted += 1;
      if (row.status === "edited") bucket.edited += 1;
      if (row.status === "dismissed") bucket.dismissed += 1;
    }
    for (const k of kinds) {
      const b = stats[k];
      const decided = b.accepted + b.edited + b.dismissed;
      b.acceptanceRate =
        decided > 0 ? (b.accepted + b.edited) / decided : null;
    }
    return { ok: true, data: stats };
  } catch (error) {
    return wrapError(error);
  }
}
