/**
 * Offer Analyst Agent — narrative drafts only.
 * Code computes nets and rank; the model drafts plain-language trade-offs.
 * Never recommends an offer, never computes a number, never mutates on generate.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Actor } from "@/lib/actions/actor";
import { formatMoney } from "@/lib/format";
import { listingFromRows, offerFromRow, payloadSlug } from "@/lib/data/map";
import type { Json, Tables } from "@/lib/database.types";
import {
  agentRowLabel,
  contingencyChips,
  highestNet,
  offerNet,
  sortOffers,
  strongestCertaintyLabel,
  verificationBadge,
} from "@/lib/offers";
import type { Listing, Offer } from "@/lib/types";
import {
  OFFER_ANALYST_PROMPT_VERSION,
  type OfferAnalysisFacts,
  type OfferAnalysisProposalPayload,
} from "@/lib/services/offer-analyst-types";
import { completeCapability } from "@/lib/services/model-router";

export {
  OFFER_ANALYST_PROMPT_VERSION,
  type OfferAnalysisFacts,
  type OfferAnalysisProposalPayload,
  type OfferAnalysisShape,
} from "@/lib/services/offer-analyst-types";

type Admin = Actor["admin"];

export type OfferAnalysisFactsSet = {
  dealId: string;
  listingId: string;
  listingSlug: string;
  address: string;
  comparisonFacts: OfferAnalysisFacts[];
  offers: Offer[];
  listing: Listing;
};

export type OfferAnalysisGenerateResult = {
  facts: OfferAnalysisFactsSet;
  snapshotHash: string;
  proposals: OfferAnalysisProposalPayload[];
  reusedExisting: boolean;
  modelId: string | null;
  inputHash: string | null;
  existing: Tables<"agent_proposals">[];
};

export function hashOfferSetSnapshot(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function offerLabel(offer: Offer, index: number): string {
  const trimmed = offer.buyerLabel.trim();
  return trimmed || `Offer ${String.fromCharCode(65 + index)}`;
}

export function buildOfferAnalysisFactsSet(
  offers: Offer[],
  listing: Listing,
  dealId: string,
  address: string,
): OfferAnalysisFactsSet {
  const ranked = sortOffers(offers, "rank", listing);
  const strongest = strongestCertaintyLabel(offers);
  const topNet = highestNet(offers, listing);
  const closeDays = ranked
    .map((offer) => {
      const d = offer.closeDate ? new Date(`${offer.closeDate}T12:00:00`).getTime() : null;
      return d && !Number.isNaN(d) ? d : null;
    })
    .filter((v): v is number => v != null);
  const minClose = closeDays.length ? Math.min(...closeDays) : null;
  const maxClose = closeDays.length ? Math.max(...closeDays) : null;

  const comparisonFacts = ranked.map((offer, index) => {
    const net = offerNet(offer, listing).net;
    const closeTime = offer.closeDate ? new Date(`${offer.closeDate}T12:00:00`).getTime() : null;
    return {
      offerId: offer.id,
      offerLabel: offerLabel(offer, index),
      priceCents: Math.round(offer.price * 100),
      netCents: Math.round(net * 100),
      financing: offer.financing,
      verificationBadge: verificationBadge(offer),
      closeDate: offer.closeDate || null,
      expiresAt: offer.expires || null,
      contingencies: contingencyChips(offer),
      buyerAgent: agentRowLabel(offer, listing),
      rankingPosition: index + 1,
      highestNetInSet: topNet != null && net === topNet,
      strongestCertaintyInSet: strongest != null && offer.buyerLabel === strongest,
      fastestCloseInSet: closeTime != null && minClose != null && closeTime === minClose,
      slowestCloseInSet: closeTime != null && maxClose != null && closeTime === maxClose,
    };
  });

  return {
    dealId,
    listingId: listing.id,
    listingSlug: listing.id,
    address,
    comparisonFacts,
    offers,
    listing,
  };
}

function fallbackPerOfferNarrative(fact: OfferAnalysisFacts, setSize: number): string {
  const parts = [
    `${fact.offerLabel} is ${formatMoney(fact.priceCents / 100)} with an estimated net of ${formatMoney(fact.netCents / 100)} as computed by code.`,
    `${fact.financing} financing.`,
    `Certainty is recorded as ${fact.verificationBadge}.`,
  ];
  parts.push(
    fact.contingencies.includes("None")
      ? "No contingencies are open."
      : `Contingencies: ${fact.contingencies.join(" and ")}.`,
  );
  if (fact.closeDate) parts.push(`Close date: ${fact.closeDate}.`);
  if (setSize > 1) {
    const tradeoffs: string[] = [];
    if (fact.highestNetInSet) tradeoffs.push("highest net in the set");
    if (fact.strongestCertaintyInSet) tradeoffs.push("strongest recorded certainty");
    if (fact.fastestCloseInSet) tradeoffs.push("fastest closing timeline");
    if (fact.slowestCloseInSet) tradeoffs.push("longest closing timeline");
    if (tradeoffs.length) parts.push(`Trade-offs: ${tradeoffs.join("; ")}.`);
  }
  return parts.join(" ");
}

function fallbackComparisonNarrative(facts: OfferAnalysisFacts[]): string {
  if (!facts.length) return "";
  return facts
    .map((fact) => {
      const tradeoffs: string[] = [`estimated net ${formatMoney(fact.netCents / 100)}`];
      tradeoffs.push(`${fact.financing} financing`);
      tradeoffs.push(`certainty ${fact.verificationBadge}`);
      if (fact.closeDate) tradeoffs.push(`close ${fact.closeDate}`);
      if (!fact.contingencies.includes("None")) {
        tradeoffs.push(`contingencies ${fact.contingencies.join(" and ")}`);
      }
      return `${fact.offerLabel}: ${tradeoffs.join(", ")}.`;
    })
    .join(" ");
}

async function draftPerOfferNarratives(
  facts: OfferAnalysisFactsSet,
): Promise<{ narratives: Map<string, string>; modelId: string | null; inputHash: string | null }> {
  const narratives = new Map<string, string>();
  if (!facts.comparisonFacts.length) return { narratives, modelId: null, inputHash: null };

  const system = `You draft AE-facing offer narratives only.
Return ONLY JSON: { "drafts": [{ "offerId": string, "narrative": string }] }.
Rules:
- Use only values supplied in FACTS. Do not invent, recompute, round, estimate, or compare using any number not provided.
- Never recommend, steer, or say best, strongest choice, should accept, should take, winner, top pick, preferred, or similar.
- Refer to offers only by offerLabel and terms, never by buyer name or identity.
- Quote price, estimated net, dates, and certainty exactly as given.
- Keep each narrative under 120 words.`;

  const user = `ADDRESS: ${facts.address}
FACTS:
${JSON.stringify(
    facts.comparisonFacts.map((fact) => ({
      offerId: fact.offerId,
      offerLabel: fact.offerLabel,
      price: formatMoney(fact.priceCents / 100),
      estimatedNet: formatMoney(fact.netCents / 100),
      financing: fact.financing,
      certainty: fact.verificationBadge,
      closeDate: fact.closeDate,
      expiresAt: fact.expiresAt,
      contingencies: fact.contingencies,
      buyerAgent: fact.buyerAgent,
      rankingPosition: fact.rankingPosition,
      highestNetInSet: fact.highestNetInSet,
      strongestCertaintyInSet: fact.strongestCertaintyInSet,
      fastestCloseInSet: fact.fastestCloseInSet,
      slowestCloseInSet: fact.slowestCloseInSet,
    })),
    null,
    2,
  )}`;

  try {
    const completed = await completeCapability({
      capability: "draft",
      promptVersion: OFFER_ANALYST_PROMPT_VERSION,
      system,
      user,
      maxTokens: 1800,
      meta: { role: "offer-analyst", dealId: facts.dealId },
    });
    const parsed = parseJsonObject(completed.text);
    if (parsed && Array.isArray(parsed.drafts)) {
      for (const row of parsed.drafts) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        if (typeof r.offerId === "string" && typeof r.narrative === "string" && r.narrative.trim()) {
          narratives.set(r.offerId, r.narrative.trim());
        }
      }
    }
    return {
      narratives,
      modelId: completed.modelId,
      inputHash: completed.inputHash,
    };
  } catch {
    return { narratives, modelId: null, inputHash: null };
  }
}

async function draftComparisonNarrative(
  facts: OfferAnalysisFactsSet,
): Promise<{ narrative: string | null; modelId: string | null; inputHash: string | null }> {
  if (!facts.comparisonFacts.length) return { narrative: null, modelId: null, inputHash: null };

  const system = `You summarize a ranked offer set for AE review.
Return ONLY JSON: { "narrative": string }.
Rules:
- Use only supplied facts and exact supplied values.
- Never recommend, steer, pick a winner, or tell the seller what to accept.
- Refer to offers only by offerLabel and terms, never by buyer name or identity.
- State trade-offs across net, certainty, contingencies, and dates.
- Keep the narrative under 180 words.`;

  const user = `ADDRESS: ${facts.address}
RANKED_SET:
${JSON.stringify(
    facts.comparisonFacts.map((fact) => ({
      offerLabel: fact.offerLabel,
      rank: fact.rankingPosition,
      price: formatMoney(fact.priceCents / 100),
      estimatedNet: formatMoney(fact.netCents / 100),
      financing: fact.financing,
      certainty: fact.verificationBadge,
      closeDate: fact.closeDate,
      contingencies: fact.contingencies,
      highestNetInSet: fact.highestNetInSet,
      strongestCertaintyInSet: fact.strongestCertaintyInSet,
      fastestCloseInSet: fact.fastestCloseInSet,
      slowestCloseInSet: fact.slowestCloseInSet,
    })),
    null,
    2,
  )}`;

  try {
    const completed = await completeCapability({
      capability: "summarize",
      promptVersion: OFFER_ANALYST_PROMPT_VERSION,
      system,
      user,
      maxTokens: 900,
      meta: { role: "offer-analyst", dealId: facts.dealId },
    });
    const parsed = parseJsonObject(completed.text);
    return {
      narrative:
        parsed && typeof parsed.narrative === "string" && parsed.narrative.trim()
          ? parsed.narrative.trim()
          : null,
      modelId: completed.modelId,
      inputHash: completed.inputHash,
    };
  } catch {
    return { narrative: null, modelId: null, inputHash: null };
  }
}

export async function loadOfferAnalysisFacts(
  admin: Admin,
  dealId: string,
): Promise<{ facts: OfferAnalysisFactsSet; snapshotHash: string }> {
  const { data: deal } = await admin.from("deals").select("*").eq("id", dealId).maybeSingle();
  if (!deal) throw new Error(`Deal not found: ${dealId}`);

  const { data: listingRow } = await admin.from("listings").select("*").eq("id", deal.listing_id).maybeSingle();
  if (!listingRow) throw new Error(`Listing not found for deal ${dealId}`);

  const { data: property } = await admin
    .from("properties")
    .select("*")
    .eq("id", listingRow.property_id)
    .maybeSingle();
  if (!property) throw new Error(`Property not found for listing ${listingRow.id}`);

  const { data: offerRows } = await admin
    .from("offers")
    .select("*")
    .eq("deal_id", dealId)
    .in("status", ["new", "under_review", "countered", "accepted"]);

  const listing = listingFromRows(listingRow, property);
  const listingSlug = payloadSlug(property.acris_payload) ?? listing.id;
  const offers = (offerRows ?? []).map((row) => offerFromRow(row, listingSlug, null));
  const address = property.address_line ?? dealId.slice(0, 8);
  const facts = buildOfferAnalysisFactsSet(offers, listing, dealId, address);

  const snapshotHash = hashOfferSetSnapshot({
    listingId: listingRow.id,
    buyerAgentOffered: listingRow.buyer_agent_offered,
    offers: facts.comparisonFacts.map((fact) => ({
      offerId: fact.offerId,
      priceCents: fact.priceCents,
      netCents: fact.netCents,
      financing: fact.financing,
      verificationBadge: fact.verificationBadge,
      closeDate: fact.closeDate,
      expiresAt: fact.expiresAt,
      contingencies: fact.contingencies,
      rankingPosition: fact.rankingPosition,
      buyerAgent: fact.buyerAgent,
    })),
  });

  return {
    facts: { ...facts, listingSlug },
    snapshotHash,
  };
}

export async function composeOfferAnalysisForFacts(
  facts: OfferAnalysisFactsSet,
): Promise<{
  proposals: OfferAnalysisProposalPayload[];
  modelId: string | null;
  inputHash: string | null;
}> {
  if (!facts.comparisonFacts.length) {
    return {
      proposals: [],
      modelId: null,
      inputHash: null,
    };
  }

  const perOfferDrafted = await draftPerOfferNarratives(facts);
  const comparisonDrafted = await draftComparisonNarrative(facts);
  const modelId = perOfferDrafted.modelId ?? comparisonDrafted.modelId;
  const inputHash = perOfferDrafted.inputHash ?? comparisonDrafted.inputHash;

  const proposals: OfferAnalysisProposalPayload[] = facts.comparisonFacts.map((fact) => ({
    shape: "per_offer",
    facts: [fact],
    narrative:
      perOfferDrafted.narratives.get(fact.offerId) ??
      fallbackPerOfferNarrative(fact, facts.comparisonFacts.length),
  }));

  proposals.push({
    shape: "comparison",
    facts: facts.comparisonFacts,
    narrative:
      comparisonDrafted.narrative ??
      fallbackComparisonNarrative(facts.comparisonFacts),
  });

  return {
    proposals,
    modelId,
    inputHash,
  };
}

export async function composeOfferAnalysisProposals(
  admin: Admin,
  dealId: string,
): Promise<OfferAnalysisGenerateResult> {
  const { facts, snapshotHash } = await loadOfferAnalysisFacts(admin, dealId);

  const { data: existingOpen, error: existingErr } = await admin
    .from("agent_proposals")
    .select("*")
    .eq("deal_id", dealId)
    .eq("kind", "offer_analysis")
    .eq("status", "proposed")
    .eq("snapshot_hash", snapshotHash);

  if (!existingErr && existingOpen && existingOpen.length > 0) {
    return {
      facts,
      snapshotHash,
      proposals: existingOpen.map((row) => row.payload as unknown as OfferAnalysisProposalPayload),
      reusedExisting: true,
      modelId: existingOpen[0]?.model_id ?? null,
      inputHash: existingOpen[0]?.input_hash ?? null,
      existing: existingOpen,
    };
  }

  const composed = await composeOfferAnalysisForFacts(facts);

  return {
    facts,
    snapshotHash,
    proposals: composed.proposals,
    reusedExisting: false,
    modelId: composed.modelId,
    inputHash: composed.inputHash,
    existing: [],
  };
}

export function offerAnalysisPayloadToJson(payload: OfferAnalysisProposalPayload): Json {
  return JSON.parse(JSON.stringify(payload)) as Json;
}
