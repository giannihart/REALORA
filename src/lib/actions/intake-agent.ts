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
  INTAKE_AGENT_PROMPT_VERSION,
  composeIntakeProposals,
  intakePayloadToJson,
  type IntakeSummaryProposalPayload,
} from "@/lib/services/intake-agent";
import type {
  CommsDraftProposalPayload,
  TaskProposalPayload,
} from "@/lib/services/deal-coordinator-types";

function requireStaff(actor: Awaited<ReturnType<typeof requireActor>>) {
  if (!isStaff(actor)) {
    throw new DealActionError("forbidden", "Staff only.");
  }
}

export type AgentProposalRow = Tables<"agent_proposals">;

function isIntakeAgentRow(row: Pick<AgentProposalRow, "kind" | "prompt_version">) {
  return (
    row.kind === "intake_summary" || row.prompt_version === INTAKE_AGENT_PROMPT_VERSION
  );
}

function asIntakeSummary(value: Json | null | undefined): IntakeSummaryProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as unknown as IntakeSummaryProposalPayload;
    if (
      payload.shape === "intake_summary" &&
      typeof payload.narrative === "string" &&
      Array.isArray(payload.facts)
    ) {
      return payload;
    }
  }
  throw new DealActionError("validation", "Invalid intake summary payload.");
}

function asTask(value: Json | null | undefined): TaskProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as unknown as TaskProposalPayload;
    if (typeof payload.title === "string" && typeof payload.why === "string") return payload;
  }
  throw new DealActionError("validation", "Invalid task payload.");
}

function asComms(value: Json | null | undefined): CommsDraftProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as unknown as CommsDraftProposalPayload;
    if (typeof payload.body === "string") return payload;
  }
  throw new DealActionError("validation", "Invalid comms draft payload.");
}

async function supersedeStaleIntakeProposals(
  actor: Awaited<ReturnType<typeof requireActor>>,
  dealId: string,
  snapshotHash: string,
) {
  const { data: stale } = await actor.admin
    .from("agent_proposals")
    .select("id, kind, prompt_version, snapshot_hash")
    .eq("deal_id", dealId)
    .eq("status", "proposed")
    .eq("prompt_version", INTAKE_AGENT_PROMPT_VERSION)
    .neq("snapshot_hash", snapshotHash);

  const now = new Date().toISOString();
  for (const row of stale ?? []) {
    if (!isIntakeAgentRow(row)) continue;
    const { error } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "dismissed",
        dismiss_reason: "superseded by updated intake snapshot",
        decided_by: actor.userId,
        decided_at: now,
      })
      .eq("id", row.id);
    if (error) continue;
    await insertEvent(actor.admin, dealId, actor.userId, "agent.proposal_dismissed", {
      proposal_id: row.id,
      kind: row.kind,
      reason: "superseded by updated intake snapshot",
      notify: false,
    });
  }
}

export async function generateIntakeTriageAction(
  intakeId: string,
): Promise<ActionResult<{ proposals: AgentProposalRow[]; reusedExisting: boolean }>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);

    const composed = await composeIntakeProposals(actor.admin, intakeId);
    if (composed.reusedExisting) {
      return { ok: true, data: { proposals: composed.existing, reusedExisting: true } };
    }

    await supersedeStaleIntakeProposals(actor, composed.record.dealId, composed.snapshotHash);

    const inserted: AgentProposalRow[] = [];
    for (const proposal of composed.proposals) {
      const { data, error } = await actor.admin
        .from("agent_proposals")
        .insert({
          deal_id: composed.record.dealId,
          kind: proposal.kind,
          status: "proposed",
          payload: intakePayloadToJson(proposal.payload),
          snapshot_hash: composed.snapshotHash,
          model_id: composed.modelId,
          prompt_version: INTAKE_AGENT_PROMPT_VERSION,
          input_hash: composed.inputHash,
          created_by: actor.userId,
        })
        .select("*")
        .single();
      if (error || !data) {
        throw new DealActionError(
          "validation",
          error?.message ?? "Could not store intake proposal. Apply migration 0017 if kind check rejects intake_summary.",
        );
      }
      await insertEvent(actor.admin, composed.record.dealId, actor.userId, "agent.proposal_created", {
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

export async function acceptIntakeProposalAction(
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
    if (!isIntakeAgentRow(proposal)) {
      throw new DealActionError("validation", "Not an intake-agent proposal.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be accepted.");
    }

    if (proposal.kind === "task") {
      const task = asTask(proposal.payload);
      await insertTaskRows(
        actor.admin,
        requireDealId(proposal.deal_id, "Intake task"),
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
    } else if (proposal.kind === "intake_summary") {
      asIntakeSummary(proposal.payload);
      // Ledger only — summary acceptance does not advance sign-up or invent work.
    } else if (proposal.kind === "comms_draft") {
      asComms(proposal.payload);
      // Accept marks ready; AE must click Send (sendAcceptedCommsDraftAction).
    } else {
      throw new DealActionError("validation", "Unsupported intake proposal kind.");
    }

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

export async function editIntakeProposalAction(
  proposalId: string,
  edited: {
    narrative?: string;
    body?: string;
    title?: string;
    why?: string;
  },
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
    if (!isIntakeAgentRow(proposal)) {
      throw new DealActionError("validation", "Not an intake-agent proposal.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed items can be edited.");
    }

    let editedPayload: Json;
    if (proposal.kind === "intake_summary") {
      const original = asIntakeSummary(proposal.payload);
      if (!edited.narrative?.trim()) {
        throw new DealActionError("validation", "Summary narrative is required.");
      }
      editedPayload = intakePayloadToJson({
        ...original,
        narrative: edited.narrative.trim(),
      });
    } else if (proposal.kind === "comms_draft") {
      const original = asComms(proposal.payload);
      if (!edited.body?.trim()) {
        throw new DealActionError("validation", "Draft body is required.");
      }
      editedPayload = intakePayloadToJson({
        ...original,
        body: edited.body.trim(),
      });
    } else if (proposal.kind === "task") {
      const original = asTask(proposal.payload);
      const title = edited.title?.trim() || original.title;
      const why = edited.why?.trim() || original.why;
      if (!title || !why) {
        throw new DealActionError("validation", "Task needs a title and why.");
      }
      const next: TaskProposalPayload = { ...original, title, why };
      await insertTaskRows(
        actor.admin,
        requireDealId(proposal.deal_id, "Intake task"),
        actor.userId,
        [
        {
          title: next.title,
          description: next.why,
          owner_role: next.ownerRole,
          due_date: next.dueContext,
          auto: false,
        },
      ],
      );
      editedPayload = intakePayloadToJson(next);
    } else {
      throw new DealActionError("validation", "Unsupported intake proposal kind.");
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

export async function dismissIntakeProposalAction(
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
    if (!isIntakeAgentRow(proposal)) {
      throw new DealActionError("validation", "Not an intake-agent proposal.");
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
