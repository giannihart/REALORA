"use server";

import {
  insertEvent,
  isStaff,
  requireActor,
  requireDealId,
} from "@/lib/actions/actor";
import { DealActionError, wrapError, type ActionResult } from "@/lib/actions/errors";
import type { Json, Tables } from "@/lib/database.types";
import {
  OFFER_ANALYST_PROMPT_VERSION,
  composeOfferAnalysisProposals,
  offerAnalysisPayloadToJson,
  type OfferAnalysisProposalPayload,
} from "@/lib/services/offer-analyst";

function requireStaff(actor: Awaited<ReturnType<typeof requireActor>>) {
  if (!isStaff(actor)) {
    throw new DealActionError("forbidden", "Staff only.");
  }
}

function asOfferAnalysisPayload(value: Json | null | undefined): OfferAnalysisProposalPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const payload = value as unknown as OfferAnalysisProposalPayload;
    if (
      (payload.shape === "per_offer" || payload.shape === "comparison") &&
      typeof payload.narrative === "string" &&
      Array.isArray(payload.facts)
    ) {
      return payload;
    }
  }
  throw new DealActionError("validation", "Invalid offer analysis payload.");
}

export type AgentProposalRow = Tables<"agent_proposals">;

async function attachApprovedNarrative(
  actor: Awaited<ReturnType<typeof requireActor>>,
  proposal: AgentProposalRow,
  payload: OfferAnalysisProposalPayload,
) {
  const dealId = requireDealId(proposal.deal_id, "Offer analysis");
  if (payload.shape === "per_offer") {
    const target = payload.facts[0];
    if (!target) throw new DealActionError("validation", "Per-offer payload missing target.");
    const { data: offers, error: loadErr } = await actor.admin
      .from("offers")
      .select("id, contingencies")
      .eq("deal_id", dealId);
    if (loadErr) throw new DealActionError("validation", loadErr.message);
    const match = (offers ?? []).find((offer) => {
      const extra =
        offer.contingencies && typeof offer.contingencies === "object" && !Array.isArray(offer.contingencies)
          ? (offer.contingencies as Record<string, unknown>)
          : {};
      return offer.id === target.offerId || extra.slug === target.offerId;
    });
    if (!match) throw new DealActionError("not_found", "Offer analysis target not found.");
    const { error } = await actor.admin
      .from("offers")
      .update({ ai_note: payload.narrative.trim() })
      .eq("id", match.id);
    if (error) throw new DealActionError("validation", error.message);
    return;
  }

  const { error } = await actor.admin
    .from("deals")
    .update({ offer_comparison_ai_note: payload.narrative.trim() })
    .eq("id", dealId);
  if (error) throw new DealActionError("validation", error.message);
}

export async function generateOfferAnalysisAction(
  dealId: string,
): Promise<ActionResult<{ proposals: AgentProposalRow[]; reusedExisting: boolean }>> {
  try {
    const actor = await requireActor();
    requireStaff(actor);

    const composed = await composeOfferAnalysisProposals(actor.admin, dealId);
    if (composed.reusedExisting) {
      return { ok: true, data: { proposals: composed.existing, reusedExisting: true } };
    }

    const inserted: AgentProposalRow[] = [];
    for (const payload of composed.proposals) {
      const { data, error } = await actor.admin
        .from("agent_proposals")
        .insert({
          deal_id: dealId,
          kind: "offer_analysis",
          status: "proposed",
          payload: offerAnalysisPayloadToJson(payload),
          snapshot_hash: composed.snapshotHash,
          model_id: composed.modelId,
          prompt_version: OFFER_ANALYST_PROMPT_VERSION,
          input_hash: composed.inputHash,
          created_by: actor.userId,
        })
        .select("*")
        .single();
      if (error || !data) {
        throw new DealActionError("validation", error?.message ?? "Could not store offer analysis.");
      }
      await insertEvent(actor.admin, dealId, actor.userId, "agent.proposal_created", {
        proposal_id: data.id,
        kind: data.kind,
        shape: payload.shape,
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

export async function acceptOfferAnalysisAction(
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
    if (proposal.kind !== "offer_analysis") {
      throw new DealActionError("validation", "Not an offer analysis.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed analyses can be accepted.");
    }
    const payload = asOfferAnalysisPayload(proposal.payload);
    await attachApprovedNarrative(actor, proposal, payload);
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
      shape: payload.shape,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

export async function editOfferAnalysisAction(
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
    if (proposal.kind !== "offer_analysis") {
      throw new DealActionError("validation", "Not an offer analysis.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed analyses can be edited.");
    }
    const original = asOfferAnalysisPayload(proposal.payload);
    const edited: OfferAnalysisProposalPayload = {
      ...original,
      narrative: narrative.trim(),
    };
    await attachApprovedNarrative(actor, proposal, edited);
    const now = new Date().toISOString();
    const { data: updated, error: updErr } = await actor.admin
      .from("agent_proposals")
      .update({
        status: "edited",
        edited_payload: offerAnalysisPayloadToJson(edited),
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
      shape: edited.shape,
      proposed: proposal.payload,
      edited,
      notify: false,
    });
    return { ok: true, data: updated };
  } catch (error) {
    return wrapError(error);
  }
}

export async function dismissOfferAnalysisAction(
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
    if (proposal.kind !== "offer_analysis") {
      throw new DealActionError("validation", "Not an offer analysis.");
    }
    if (proposal.status !== "proposed") {
      throw new DealActionError("validation", "Only proposed analyses can be dismissed.");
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
