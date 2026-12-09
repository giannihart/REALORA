/**
 * Deal Coordinator Agent — shadow / draft mode.
 * Reads deal state; proposes tasks, comms drafts, and risk flags.
 * Never sends, never creates tasks, never mutates deal state at generation time.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Actor } from "@/lib/actions/actor";
import type { Json, Tables } from "@/lib/database.types";
import {
  DEAL_COORDINATOR_PROMPT_VERSION,
  type CommsDraftProposalPayload,
  type CoordinatorProposal,
  type ProposalPayload,
  type RiskFlagProposalPayload,
} from "@/lib/services/deal-coordinator-types";
import { completeCapability } from "@/lib/services/model-router";

export {
  DEAL_COORDINATOR_PROMPT_VERSION,
  type CommsDraftProposalPayload,
  type CoordinatorProposal,
  type ProposalKind,
  type ProposalPayload,
  type RiskFlagProposalPayload,
  type TaskProposalPayload,
} from "@/lib/services/deal-coordinator-types";

export type DealCoordinatorFacts = {
  dealId: string;
  state: string;
  paused: boolean;
  pausedReason: string | null;
  address: string;
  parties: {
    userId: string;
    role: string;
    side: string;
    name: string | null;
    email: string | null;
  }[];
  openTasks: {
    id: string;
    title: string;
    status: string;
    dueDate: string | null;
    ownerRole: string | null;
  }[];
  documents: { id: string; name: string; kind: string; status: string }[];
  offers: { id: string; status: string; priceCents: number }[];
  lastEventAt: string | null;
  lastEventType: string | null;
  snapshotHash: string;
};

type Admin = Actor["admin"];

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysFromNow(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function hashDealSnapshot(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function loadDealCoordinatorFacts(
  admin: Admin,
  dealId: string,
): Promise<DealCoordinatorFacts> {
  const { data: deal } = await admin.from("deals").select("*").eq("id", dealId).maybeSingle();
  if (!deal) throw new Error(`Deal not found: ${dealId}`);

  const { data: listing } = await admin
    .from("listings")
    .select("*")
    .eq("id", deal.listing_id)
    .maybeSingle();
  const { data: property } = listing
    ? await admin.from("properties").select("*").eq("id", listing.property_id).maybeSingle()
    : { data: null };

  const [{ data: parties }, { data: tasks }, { data: documents }, { data: offers }, { data: lastEvents }] =
    await Promise.all([
      admin.from("deal_parties").select("*").eq("deal_id", dealId),
      admin
        .from("tasks")
        .select("id, title, status, due_date, owner_role")
        .eq("deal_id", dealId)
        .in("status", ["pending", "in_progress", "waiting"]),
      admin
        .from("documents")
        .select("id, name, kind, status")
        .eq("deal_id", dealId)
        .neq("status", "deleted"),
      admin.from("offers").select("id, status, price_cents").eq("deal_id", dealId),
      admin
        .from("events")
        .select("created_at, type")
        .eq("deal_id", dealId)
        .order("created_at", { ascending: false })
        .limit(1),
    ]);

  const userIds = [...new Set((parties ?? []).map((p) => p.user_id))];
  const { data: profiles } = userIds.length
    ? await admin.from("profiles").select("id, full_name, email").in("id", userIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  const partyRows = (parties ?? []).map((p) => ({
    userId: p.user_id,
    role: p.role,
    side: p.side,
    name: profileById.get(p.user_id)?.full_name ?? null,
    email: profileById.get(p.user_id)?.email ?? null,
  }));

  const openTasks = (tasks ?? []).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    dueDate: t.due_date,
    ownerRole: t.owner_role,
  }));

  const docs = (documents ?? []).map((d) => ({
    id: d.id,
    name: d.name,
    kind: d.kind ?? "unknown",
    status: d.status ?? "unknown",
  }));

  const offerRows = (offers ?? []).map((o) => ({
    id: o.id,
    status: o.status,
    priceCents: Number(o.price_cents),
  }));

  const last = lastEvents?.[0] ?? null;
  const address = property?.address_line ?? dealId.slice(0, 8);

  const snapshotHash = hashDealSnapshot({
    state: deal.state,
    paused: Boolean(deal.paused),
    parties: partyRows.map((p) => ({ userId: p.userId, role: p.role })),
    openTasks: openTasks.map((t) => ({
      id: t.id,
      status: t.status,
      dueDate: t.dueDate,
    })),
    documents: docs.map((d) => ({ id: d.id, status: d.status, kind: d.kind })),
    offers: offerRows.map((o) => ({ id: o.id, status: o.status })),
    lastEventAt: last?.created_at ?? null,
  });

  return {
    dealId,
    state: deal.state,
    paused: Boolean(deal.paused),
    pausedReason: deal.paused_reason,
    address,
    parties: partyRows,
    openTasks,
    documents: docs,
    offers: offerRows,
    lastEventAt: last?.created_at ?? null,
    lastEventType: last?.type ?? null,
    snapshotHash,
  };
}

/** Deterministic candidates grounded only in deal facts. */
export function buildDeterministicProposals(
  facts: DealCoordinatorFacts,
): CoordinatorProposal[] {
  const out: CoordinatorProposal[] = [];
  const today = todayIso();

  for (const task of facts.openTasks) {
    if (task.dueDate && task.dueDate < today) {
      out.push({
        kind: "risk_flag",
        payload: {
          what: `Open task overdue: ${task.title}`,
          when: task.dueDate,
          evidence: [
            `task.id=${task.id}`,
            `task.status=${task.status}`,
            `task.due_date=${task.dueDate}`,
            `deal.state=${facts.state}`,
          ],
        },
      });
    } else if (task.dueDate && task.dueDate <= daysFromNow(2)) {
      out.push({
        kind: "risk_flag",
        payload: {
          what: `Task due within 48h: ${task.title}`,
          when: task.dueDate,
          evidence: [
            `task.id=${task.id}`,
            `task.status=${task.status}`,
            `task.due_date=${task.dueDate}`,
          ],
        },
      });
    }
  }

  if (facts.lastEventAt) {
    const ageMs = Date.now() - new Date(facts.lastEventAt).getTime();
    const stallDays = ageMs / 86400000;
    if (stallDays >= 7 && facts.state !== "post_close" && facts.state !== "fell_through") {
      out.push({
        kind: "risk_flag",
        payload: {
          what: `Deal stall: no events for ${Math.floor(stallDays)} days`,
          when: facts.lastEventAt.slice(0, 10),
          evidence: [
            `last_event_at=${facts.lastEventAt}`,
            `last_event_type=${facts.lastEventType ?? "unknown"}`,
            `deal.state=${facts.state}`,
          ],
        },
      });
    }
  }

  if (facts.paused) {
    out.push({
      kind: "risk_flag",
      payload: {
        what: "Deal is paused",
        when: null,
        evidence: [
          `deal.paused=true`,
          `paused_reason=${facts.pausedReason ?? "none"}`,
        ],
      },
    });
  }

  const openOffers = facts.offers.filter((o) =>
    ["new", "under_review", "countered"].includes(o.status),
  );
  if (openOffers.length > 0 && ["live", "tours_offers"].includes(facts.state)) {
    out.push({
      kind: "task",
      payload: {
        title: "Review open offers with seller",
        why: `${openOffers.length} open offer(s) on a ${facts.state.replaceAll("_", " ")} deal at ${facts.address}.`,
        dueContext: daysFromNow(2),
        ownerRole: "broker_of_record",
        evidence: openOffers.map(
          (o) => `offer.id=${o.id};status=${o.status};price_cents=${o.priceCents}`,
        ),
      },
    });
  }

  const hasSeller = facts.parties.some((p) => p.role === "seller" || p.role === "co_seller");
  const hasBuyer = facts.parties.some((p) => p.role === "buyer" || p.role === "co_buyer");
  if (facts.state === "tours_offers" && hasSeller && hasBuyer && openOffers.length > 0) {
    const seller = facts.parties.find((p) => p.role === "seller" || p.role === "co_seller")!;
    out.push({
      kind: "comms_draft",
      payload: {
        recipientRole: seller.role,
        recipientUserId: seller.userId,
        recipientName: seller.name,
        channel: "portal_message",
        threadKey: "seller",
        subject: null,
        body: "", // filled by model
        evidence: [
          `deal.state=${facts.state}`,
          `open_offers=${openOffers.length}`,
          `seller.user_id=${seller.userId}`,
        ],
      },
    });
  }

  if (
    ["accepted", "contract", "in_contract"].includes(facts.state) &&
    !facts.openTasks.some((t) => /contract/i.test(t.title))
  ) {
    out.push({
      kind: "task",
      payload: {
        title: "Confirm attorney contract circulation",
        why: `Deal is in ${facts.state.replaceAll("_", " ")} — confirm attorneys have circulated the contract of sale.`,
        dueContext: daysFromNow(3),
        ownerRole: "broker_of_record",
        evidence: [`deal.state=${facts.state}`, `address=${facts.address}`],
      },
    });
  }

  if (facts.documents.length === 0 && ["prep", "live", "tours_offers"].includes(facts.state)) {
    out.push({
      kind: "task",
      payload: {
        title: "Check listing agreement and media docs",
        why: `No deal documents on file while state is ${facts.state.replaceAll("_", " ")}.`,
        dueContext: daysFromNow(3),
        ownerRole: "broker_of_record",
        evidence: [`documents.count=0`, `deal.state=${facts.state}`],
      },
    });
  }

  // Intake chase only while deal is still in intake with open work. Once the
  // deal leaves intake (prep/live/…), this premise is false — regenerate must
  // not re-emit it; stale open proposals are superseded by snapshot mismatch.
  if (facts.state === "intake" && facts.openTasks.length > 0) {
    const pendingTitles = facts.openTasks.slice(0, 5).map((t) => t.title);
    out.push({
      kind: "task",
      payload: {
        title: "Chase seller intake checklist",
        why: `${facts.openTasks.length} open seller-side task(s) while deal is in intake at ${facts.address}.`,
        dueContext: daysFromNow(2),
        ownerRole: "broker_of_record",
        evidence: [
          `deal.state=${facts.state}`,
          `open_tasks=${facts.openTasks.length}`,
          ...pendingTitles.map((t) => `task.title=${t}`),
        ],
      },
    });
    const seller = facts.parties.find((p) => p.role === "seller" || p.role === "co_seller");
    if (seller) {
      out.push({
        kind: "comms_draft",
        payload: {
          recipientRole: seller.role,
          recipientUserId: seller.userId,
          recipientName: seller.name,
          channel: "portal_message",
          threadKey: "seller",
          subject: null,
          body: "",
          evidence: [
            `deal.state=${facts.state}`,
            `open_tasks=${facts.openTasks.length}`,
            `seller.user_id=${seller.userId}`,
          ],
        },
      });
    }
  }

  return out;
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

async function draftCommsBodies(
  facts: DealCoordinatorFacts,
  drafts: CoordinatorProposal[],
): Promise<{ proposals: CoordinatorProposal[]; modelId: string | null; inputHash: string | null }> {
  const needingBody = drafts.filter(
    (p) => p.kind === "comms_draft" && !(p.payload as CommsDraftProposalPayload).body.trim(),
  );
  if (!needingBody.length) {
    return { proposals: drafts, modelId: null, inputHash: null };
  }

  const system = `You draft short portal outreach for a real-estate deal coordinator.
Return ONLY JSON: { "drafts": [{ "index": number, "body": string }] }.
Rules:
- Use only names, roles, addresses, counts, and dates present in FACTS.
- Do not invent prices, deadlines, or parties.
- Do not decide for the seller or draft contract language.
- Keep each body under 120 words. Channel is portal_message.`;

  const user = `FACTS:\n${JSON.stringify(
    {
      address: facts.address,
      state: facts.state,
      parties: facts.parties.map((p) => ({
        role: p.role,
        name: p.name,
        userId: p.userId,
      })),
      openOfferCount: facts.offers.filter((o) =>
        ["new", "under_review", "countered"].includes(o.status),
      ).length,
      openTasks: facts.openTasks.map((t) => ({
        title: t.title,
        dueDate: t.dueDate,
        status: t.status,
      })),
    },
    null,
    2,
  )}\n\nDRAFTS_NEEDING_BODY:\n${JSON.stringify(
    needingBody.map((p, index) => ({
      index,
      recipientRole: (p.payload as CommsDraftProposalPayload).recipientRole,
      recipientName: (p.payload as CommsDraftProposalPayload).recipientName,
      evidence: (p.payload as CommsDraftProposalPayload).evidence,
    })),
    null,
    2,
  )}`;

  const completed = await completeCapability({
    capability: "draft",
    promptVersion: DEAL_COORDINATOR_PROMPT_VERSION,
    system,
    user,
    maxTokens: 1200,
    meta: { role: "deal-coordinator", dealId: facts.dealId },
  });

  const parsed = parseJsonObject(completed.text);
  const bodyByIndex = new Map<number, string>();
  if (parsed && Array.isArray(parsed.drafts)) {
    for (const row of parsed.drafts) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      if (typeof r.index === "number" && typeof r.body === "string" && r.body.trim()) {
        bodyByIndex.set(r.index, r.body.trim());
      }
    }
  }

  let draftIdx = 0;
  const proposals = drafts.map((p) => {
    if (p.kind !== "comms_draft") return p;
    const payload = { ...(p.payload as CommsDraftProposalPayload) };
    if (!payload.body.trim()) {
      const drafted = bodyByIndex.get(draftIdx);
      draftIdx += 1;
      if (drafted) {
        payload.body = drafted;
      } else {
        payload.body = `Hi${payload.recipientName ? ` ${payload.recipientName}` : ""}, checking in on ${facts.address} (${facts.state.replaceAll("_", " ")}). Please review the open items in the portal when you can.`;
      }
    }
    return { kind: p.kind, payload };
  });

  return {
    proposals,
    modelId: completed.modelId,
    inputHash: completed.inputHash,
  };
}

async function summarizeRiskWording(
  facts: DealCoordinatorFacts,
  proposals: CoordinatorProposal[],
): Promise<{ proposals: CoordinatorProposal[]; modelId: string | null; inputHash: string | null }> {
  const risks = proposals.filter((p) => p.kind === "risk_flag");
  if (!risks.length) {
    return { proposals, modelId: null, inputHash: null };
  }

  const system = `You tighten AE-facing risk flag wording for a deal coordinator.
Return ONLY JSON: { "flags": [{ "index": number, "what": string }] }.
Keep each "what" under 140 characters. Use only facts supplied. Do not invent dates.`;

  const user = `ADDRESS: ${facts.address}\nSTATE: ${facts.state}\nFLAGS:\n${JSON.stringify(
    risks.map((p, index) => ({
      index,
      what: (p.payload as RiskFlagProposalPayload).what,
      when: (p.payload as RiskFlagProposalPayload).when,
      evidence: (p.payload as RiskFlagProposalPayload).evidence,
    })),
    null,
    2,
  )}`;

  try {
    const completed = await completeCapability({
      capability: "summarize",
      promptVersion: DEAL_COORDINATOR_PROMPT_VERSION,
      system,
      user,
      maxTokens: 800,
      meta: { role: "deal-coordinator", dealId: facts.dealId },
    });
    const parsed = parseJsonObject(completed.text);
    const whatByIndex = new Map<number, string>();
    if (parsed && Array.isArray(parsed.flags)) {
      for (const row of parsed.flags) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        if (typeof r.index === "number" && typeof r.what === "string" && r.what.trim()) {
          whatByIndex.set(r.index, r.what.trim());
        }
      }
    }
    let riskIdx = 0;
    const next = proposals.map((p) => {
      if (p.kind !== "risk_flag") return p;
      const payload = { ...(p.payload as RiskFlagProposalPayload) };
      const polished = whatByIndex.get(riskIdx);
      riskIdx += 1;
      if (polished) payload.what = polished;
      return { kind: p.kind, payload };
    });
    return {
      proposals: next,
      modelId: completed.modelId,
      inputHash: completed.inputHash,
    };
  } catch {
    return { proposals, modelId: null, inputHash: null };
  }
}

export type GenerateResult = {
  facts: DealCoordinatorFacts;
  proposals: CoordinatorProposal[];
  reusedExisting: boolean;
  modelId: string | null;
  inputHash: string | null;
  existing: Tables<"agent_proposals">[];
};

/**
 * Build proposals for a deal. Does not persist — caller persists.
 * Persistence layer enforces idempotence on snapshot_hash.
 */
export async function composeDealCoordinatorProposals(
  admin: Admin,
  dealId: string,
): Promise<GenerateResult> {
  const facts = await loadDealCoordinatorFacts(admin, dealId);

  const { data: existingOpen, error: existingErr } = await admin
    .from("agent_proposals")
    .select("*")
    .eq("deal_id", dealId)
    .eq("status", "proposed")
    .eq("snapshot_hash", facts.snapshotHash);

  // Missing table (migration not applied): still compose; caller cannot persist yet.
  if (
    !existingErr &&
    existingOpen &&
    existingOpen.length > 0
  ) {
    return {
      facts,
      proposals: existingOpen.map((row) => ({
        kind: row.kind,
        payload: row.payload as unknown as ProposalPayload,
      })),
      reusedExisting: true,
      modelId: existingOpen[0]?.model_id ?? null,
      inputHash: existingOpen[0]?.input_hash ?? null,
      existing: existingOpen,
    };
  }

  let proposals = buildDeterministicProposals(facts);
  let modelId: string | null = null;
  let inputHash: string | null = null;

  const drafted = await draftCommsBodies(facts, proposals);
  proposals = drafted.proposals;
  modelId = drafted.modelId ?? modelId;
  inputHash = drafted.inputHash ?? inputHash;

  const summarized = await summarizeRiskWording(facts, proposals);
  proposals = summarized.proposals;
  modelId = summarized.modelId ?? modelId;
  inputHash = summarized.inputHash ?? inputHash;

  // Drop empty comms bodies (should not happen after draft fallback).
  proposals = proposals.filter((p) => {
    if (p.kind !== "comms_draft") return true;
    return Boolean((p.payload as CommsDraftProposalPayload).body.trim());
  });

  return {
    facts,
    proposals,
    reusedExisting: false,
    modelId,
    inputHash,
    existing: [],
  };
}

export function proposalToJson(payload: ProposalPayload): Json {
  return JSON.parse(JSON.stringify(payload)) as Json;
}
