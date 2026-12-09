/**
 * Broker Console Copilot — briefs the broker; never decides for the broker.
 * Attention order comes from broker-attention.ts; this module drafts prose only.
 */
import "server-only";
import type { Actor } from "@/lib/actions/actor";
import type { Json, Tables } from "@/lib/database.types";
import {
  BROKER_ATTENTION_RULES_VERSION,
  loadBrokerAttentionQueue,
  type AttentionItem,
  type AttentionLoadResult,
} from "@/lib/services/broker-attention";
import {
  BROKER_COPILOT_PROMPT_VERSION,
  type BrokerDecisionBriefPayload,
  type BrokerDigestItemFact,
  type BrokerDigestProposalPayload,
} from "@/lib/services/broker-copilot-types";
import { completeCapability } from "@/lib/services/model-router";

export {
  BROKER_COPILOT_PROMPT_VERSION,
  type BrokerDecisionBriefPayload,
  type BrokerDigestProposalPayload,
} from "@/lib/services/broker-copilot-types";

type Admin = Actor["admin"];

export type BrokerCopilotProposal =
  | { kind: "broker_digest"; payload: BrokerDigestProposalPayload; dealId: null }
  | {
      kind: "broker_decision_brief";
      payload: BrokerDecisionBriefPayload;
      dealId: string;
    };

export type BrokerCopilotGenerateResult = {
  attention: AttentionLoadResult;
  proposals: BrokerCopilotProposal[];
  reusedExisting: boolean;
  modelId: string | null;
  inputHash: string | null;
  existing: Tables<"agent_proposals">[];
};

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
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

function toDigestFacts(items: AttentionItem[]): BrokerDigestItemFact[] {
  return items.map((item) => ({
    id: item.id,
    category: item.category,
    tier: item.tier,
    dealId: item.dealId,
    address: item.address,
    title: item.title,
    awaits: item.awaits,
    facts: { ...item.facts },
  }));
}

function fallbackDigestNarrative(items: BrokerDigestItemFact[]): string {
  if (!items.length) {
    return "Supervision digest: no open integrity flags, compliance flags, pending approvals, or stalled deals in the current portfolio records.";
  }
  const lines = items.map((item, i) => {
    const detail = Object.entries(item.facts)
      .filter(([, v]) => v != null && v !== "")
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    return `${i + 1}. [${item.category}/tier ${item.tier}] ${item.address} — ${item.title}. Record: ${detail}. Awaits: ${item.awaits}`;
  });
  return `Supervision digest (ordered by ${BROKER_ATTENTION_RULES_VERSION}):\n${lines.join("\n")}`;
}

function fallbackBriefNarrative(payload: Omit<BrokerDecisionBriefPayload, "narrative">): string {
  const checks = payload.checks.map((c) => `• ${c}`).join("\n");
  return `Decision brief for ${payload.approvalKind} on ${payload.address}. Deal state ${payload.facts.dealState}. Agreement: ${payload.facts.agreementStatus ?? "none on file"}. Open flags: ${payload.facts.openFlagRuleIds.join(", ") || "none"}. Parties: ${payload.facts.parties.join("; ") || "none"}.\nReviewer checks:\n${checks}`;
}

async function draftDigestNarrative(
  items: BrokerDigestItemFact[],
  asOf: string,
): Promise<{ text: string | null; modelId: string | null; inputHash: string | null }> {
  const system = `You draft a broker-of-record supervision digest from a frozen attention queue.
Return ONLY JSON: { "narrative": string }.
Rules:
- Use only ITEMS supplied. Do not invent deals, dates, durations, rule ids, or approvals.
- Preserve the given order exactly; do not re-rank.
- Per item state what it is, which deal/address, the record facts, and what decision or review it awaits.
- Never approve, reject, clear, recommend, or conclude a broker gate.
- Never say "recommend approving", "should approve", "safe to approve", "recommend signing", "clears", "is compliant", or "no issues found" as a verdict.
- Facts about missing records are fine ("no designated-agency consent record is on file").
- Keep under 350 words. Plain language.`;

  const user = `AS_OF: ${asOf}
ATTENTION_VERSION: ${BROKER_ATTENTION_RULES_VERSION}
ITEMS:
${JSON.stringify(items, null, 2)}`;

  try {
    const completed = await completeCapability({
      capability: "summarize",
      promptVersion: BROKER_COPILOT_PROMPT_VERSION,
      system,
      user,
      maxTokens: 2000,
      meta: { role: "broker-copilot", shape: "digest" },
    });
    const parsed = parseJsonObject(completed.text);
    const narrative =
      parsed && typeof parsed.narrative === "string" && parsed.narrative.trim()
        ? parsed.narrative.trim()
        : null;
    return { text: narrative, modelId: completed.modelId, inputHash: completed.inputHash };
  } catch {
    return { text: null, modelId: null, inputHash: null };
  }
}

async function draftDecisionBrief(
  frozen: Omit<BrokerDecisionBriefPayload, "narrative">,
): Promise<{ text: string | null; checks: string[] | null; modelId: string | null; inputHash: string | null }> {
  const system = `You draft a broker decision brief for one pending approval.
Return ONLY JSON: { "narrative": string, "checks": string[] }.
Rules:
- Use only FACTS supplied. Do not invent parties, dates, documents, or flags.
- Phrase checks as reviewer points to verify — never as conclusions.
  Good: "confirm the consent record is on file"
  Bad: "the consent is in order" / "safe to approve" / "recommend approving"
- Never recommend approving, rejecting, signing, or clearing.
- Never say the deal "is compliant" or "no issues found" as a verdict.
- Keep narrative under 150 words; 3–6 checks.`;

  const user = `FACTS:
${JSON.stringify(frozen, null, 2)}`;

  try {
    const completed = await completeCapability({
      capability: "draft",
      promptVersion: BROKER_COPILOT_PROMPT_VERSION,
      system,
      user,
      maxTokens: 1200,
      meta: {
        role: "broker-copilot",
        shape: "decision_brief",
        approvalId: frozen.approvalId,
      },
    });
    const parsed = parseJsonObject(completed.text);
    const narrative =
      parsed && typeof parsed.narrative === "string" && parsed.narrative.trim()
        ? parsed.narrative.trim()
        : null;
    const checks =
      parsed && Array.isArray(parsed.checks)
        ? parsed.checks.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        : null;
    return {
      text: narrative,
      checks: checks && checks.length ? checks : null,
      modelId: completed.modelId,
      inputHash: completed.inputHash,
    };
  } catch {
    return { text: null, checks: null, modelId: null, inputHash: null };
  }
}

async function loadApprovalBriefContext(
  admin: Admin,
  dealId: string,
  approval: Tables<"approvals">,
  address: string,
): Promise<Omit<BrokerDecisionBriefPayload, "narrative">> {
  const [{ data: deal }, { data: parties }, { data: documents }, { data: flags }, { data: events }] =
    await Promise.all([
      admin.from("deals").select("*").eq("id", dealId).maybeSingle(),
      admin.from("deal_parties").select("role, user_id, side").eq("deal_id", dealId),
      admin
        .from("documents")
        .select("id, name, kind, status")
        .eq("deal_id", dealId)
        .neq("status", "deleted"),
      admin
        .from("agent_proposals")
        .select("payload")
        .eq("deal_id", dealId)
        .eq("kind", "compliance_flag")
        .eq("status", "proposed"),
      admin
        .from("events")
        .select("type, created_at")
        .eq("deal_id", dealId)
        .order("created_at", { ascending: false })
        .limit(8),
    ]);

  const userIds = [...new Set((parties ?? []).map((p) => p.user_id).filter(Boolean))];
  const { data: profiles } = userIds.length
    ? await admin.from("profiles").select("id, full_name, email").in("id", userIds)
    : { data: [] as { id: string; full_name: string | null; email: string | null }[] };
  const nameById = new Map((profiles ?? []).map((p) => [p.id, p.full_name || p.email || p.id.slice(0, 8)]));

  const partyLines = (parties ?? []).map((p) => {
    const name = nameById.get(p.user_id) ?? p.user_id.slice(0, 8);
    return `${p.role}/${p.side ?? "n/a"}: ${name}`;
  });

  const agreement =
    (documents ?? []).find((d) => /listing agreement/i.test(d.name)) ?? null;

  const openFlagRuleIds = (flags ?? [])
    .map((f) => {
      const payload = asRecord(f.payload);
      return typeof payload.ruleId === "string" ? payload.ruleId : null;
    })
    .filter((v): v is string => Boolean(v));

  const keyDates = (events ?? []).map((e) => `${e.type}@${e.created_at}`);

  const defaultChecks = [
    `Confirm approval kind ${approval.kind} matches the deal record state ${deal?.state ?? "unknown"}.`,
    agreement
      ? `Confirm listing agreement document status on file is "${agreement.status ?? "unknown"}".`
      : "Confirm whether a listing agreement document is on file for this deal.",
    openFlagRuleIds.length
      ? `Review open compliance flag rule ids on this deal: ${openFlagRuleIds.join(", ")}.`
      : "Confirm there are no open compliance_flag proposals on this deal that affect this approval.",
    "Confirm the requesting party and deal parties match the records listed in this brief.",
  ];

  return {
    shape: "broker_decision_brief",
    approvalId: approval.id,
    approvalKind: approval.kind,
    dealId,
    address,
    checks: defaultChecks,
    facts: {
      approvalStatus: approval.status,
      approvalCreatedAt: approval.created_at,
      dealState: deal?.state ?? "unknown",
      parties: partyLines,
      agreementStatus: agreement?.status ?? null,
      openFlagRuleIds,
      keyDates,
    },
  };
}

export async function composeBrokerCopilotFromAttention(
  admin: Admin,
  attention: AttentionLoadResult,
): Promise<{
  proposals: BrokerCopilotProposal[];
  modelId: string | null;
  inputHash: string | null;
}> {
  const digestItems = toDigestFacts(attention.items);
  const digestDraft = await draftDigestNarrative(digestItems, attention.asOf);
  const digestPayload: BrokerDigestProposalPayload = {
    shape: "broker_digest",
    narrative: digestDraft.text ?? fallbackDigestNarrative(digestItems),
    attentionVersion: attention.attentionVersion,
    asOf: attention.asOf,
    items: digestItems,
  };

  const proposals: BrokerCopilotProposal[] = [
    { kind: "broker_digest", payload: digestPayload, dealId: null },
  ];

  let modelId = digestDraft.modelId;
  let inputHash = digestDraft.inputHash;

  const approvalItems = attention.items.filter((i) => i.category === "pending_approval");
  for (const item of approvalItems) {
    const approvalId = item.facts.approvalId;
    if (!approvalId) continue;
    const { data: approval } = await admin
      .from("approvals")
      .select("*")
      .eq("id", approvalId)
      .maybeSingle();
    if (!approval) continue;

    const frozen = await loadApprovalBriefContext(
      admin,
      item.dealId,
      approval as Tables<"approvals">,
      item.address,
    );
    const drafted = await draftDecisionBrief(frozen);
    if (drafted.modelId) modelId = drafted.modelId;
    if (drafted.inputHash) inputHash = drafted.inputHash;

    const payload: BrokerDecisionBriefPayload = {
      ...frozen,
      narrative: drafted.text ?? fallbackBriefNarrative(frozen),
      checks: drafted.checks ?? frozen.checks,
    };
    proposals.push({
      kind: "broker_decision_brief",
      payload,
      dealId: item.dealId,
    });
  }

  return { proposals, modelId, inputHash };
}

export async function composeBrokerCopilotProposals(
  admin: Admin,
): Promise<BrokerCopilotGenerateResult> {
  const attention = await loadBrokerAttentionQueue(admin);

  const { data: existingOpen, error: existingErr } = await admin
    .from("agent_proposals")
    .select("*")
    .eq("status", "proposed")
    .eq("snapshot_hash", attention.snapshotHash)
    .eq("prompt_version", BROKER_COPILOT_PROMPT_VERSION)
    .in("kind", ["broker_digest", "broker_decision_brief"]);

  if (!existingErr && existingOpen && existingOpen.length > 0) {
    return {
      attention,
      proposals: existingOpen.map((row) => {
        if (row.kind === "broker_digest") {
          return {
            kind: "broker_digest" as const,
            payload: row.payload as unknown as BrokerDigestProposalPayload,
            dealId: null,
          };
        }
        return {
          kind: "broker_decision_brief" as const,
          payload: row.payload as unknown as BrokerDecisionBriefPayload,
          dealId: row.deal_id as string,
        };
      }),
      reusedExisting: true,
      modelId: existingOpen[0]?.model_id ?? null,
      inputHash: existingOpen[0]?.input_hash ?? null,
      existing: existingOpen,
    };
  }

  const composed = await composeBrokerCopilotFromAttention(admin, attention);
  return {
    attention,
    proposals: composed.proposals,
    reusedExisting: false,
    modelId: composed.modelId,
    inputHash: composed.inputHash,
    existing: [],
  };
}

export function brokerCopilotPayloadToJson(
  payload: BrokerDigestProposalPayload | BrokerDecisionBriefPayload,
): Json {
  return JSON.parse(JSON.stringify(payload)) as Json;
}
