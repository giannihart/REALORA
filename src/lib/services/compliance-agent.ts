/**
 * Compliance Flags Agent — flags only, never clears.
 * Deterministic rules decide findings; model drafts explanation + remediation only.
 * Generation never mutates deal state, tasks, or messages.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Actor } from "@/lib/actions/actor";
import type { Json, Tables } from "@/lib/database.types";
import {
  COMPLIANCE_AGENT_PROMPT_VERSION,
  type ComplianceFlagProposalPayload,
} from "@/lib/services/compliance-agent-types";
import {
  evaluateComplianceRules,
  type ComplianceDealRecord,
  type ComplianceFinding,
} from "@/lib/services/compliance-rules";
import { completeCapability } from "@/lib/services/model-router";

export {
  COMPLIANCE_AGENT_PROMPT_VERSION,
  type ComplianceFlagProposalPayload,
  type DismissCategory,
} from "@/lib/services/compliance-agent-types";

export { COMPLIANCE_RULES, evaluateComplianceRules } from "@/lib/services/compliance-rules";

type Admin = Actor["admin"];

export function hashComplianceSnapshot(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function loadComplianceDealRecord(
  admin: Admin,
  dealId: string,
): Promise<{ record: ComplianceDealRecord; snapshotHash: string }> {
  const { data: deal } = await admin.from("deals").select("*").eq("id", dealId).maybeSingle();
  if (!deal) throw new Error(`Deal not found: ${dealId}`);

  const { data: listing } = await admin
    .from("listings")
    .select("id, property_id, buyer_agent_offered")
    .eq("id", deal.listing_id)
    .maybeSingle();

  const { data: property } = listing
    ? await admin
        .from("properties")
        .select("id, year_built, address_line")
        .eq("id", listing.property_id)
        .maybeSingle()
    : { data: null };

  const [
    { data: parties },
    { data: documents },
    { data: offers },
    { data: tasks },
    { data: moneyEvents },
  ] = await Promise.all([
    admin.from("deal_parties").select("*").eq("deal_id", dealId),
    admin
      .from("documents")
      .select("id, name, kind, status, extracted, uploader_id")
      .eq("deal_id", dealId)
      .neq("status", "deleted"),
    admin.from("offers").select("*").eq("deal_id", dealId),
    admin
      .from("tasks")
      .select("id, title, status, due_date")
      .eq("deal_id", dealId),
    admin
      .from("money_events")
      .select("id, kind, status, note")
      .eq("deal_id", dealId),
  ]);

  const buyerIds = [
    ...new Set(
      (offers ?? [])
        .map((o) => o.buyer_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const { data: verifications } = buyerIds.length
    ? await admin
        .from("verifications")
        .select("user_id, funds_status, preapproval_status, tier, id_status, method")
        .in("user_id", buyerIds)
    : { data: [] };

  const verificationsByUserId: ComplianceDealRecord["verificationsByUserId"] = {};
  for (const v of verifications ?? []) {
    verificationsByUserId[v.user_id] = v;
  }

  const record: ComplianceDealRecord = {
    dealId,
    state: deal.state,
    parties: parties ?? [],
    documents: documents ?? [],
    offers: offers ?? [],
    tasks: tasks ?? [],
    listing: listing
      ? { id: listing.id, buyer_agent_offered: Boolean(listing.buyer_agent_offered) }
      : null,
    property: property
      ? {
          id: property.id,
          year_built: property.year_built,
          address_line: property.address_line,
        }
      : null,
    verificationsByUserId,
    moneyEvents: moneyEvents ?? [],
  };

  const snapshotHash = hashComplianceSnapshot({
    state: deal.state,
    parties: (parties ?? []).map((p) => ({ userId: p.user_id, role: p.role, side: p.side })),
    documents: (documents ?? []).map((d) => ({
      id: d.id,
      status: d.status,
      kind: d.kind,
      name: d.name,
      extracted: d.extracted,
    })),
    offers: (offers ?? []).map((o) => ({
      id: o.id,
      status: o.status,
      verified_funds: o.verified_funds,
      contingencies: o.contingencies,
      buyer_id: o.buyer_id,
    })),
    tasks: (tasks ?? []).map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      due_date: t.due_date,
    })),
    listing: listing
      ? { id: listing.id, buyer_agent_offered: listing.buyer_agent_offered }
      : null,
    property: property
      ? { id: property.id, year_built: property.year_built }
      : null,
    verifications: verificationsByUserId,
    moneyEvents: (moneyEvents ?? []).map((m) => ({
      id: m.id,
      kind: m.kind,
      status: m.status,
      note: m.note,
    })),
  });

  return { record, snapshotHash };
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

async function draftFlagCopy(
  dealId: string,
  address: string,
  findings: ComplianceFinding[],
): Promise<{
  byRuleId: Map<string, { explanation: string; remediation: string }>;
  modelId: string | null;
  inputHash: string | null;
}> {
  const byRuleId = new Map<string, { explanation: string; remediation: string }>();
  if (!findings.length) {
    return { byRuleId, modelId: null, inputHash: null };
  }

  const system = `You write AE/broker-facing compliance FLAG copy only.
Return ONLY JSON: { "flags": [{ "ruleId": string, "explanation": string, "remediation": string }] }.
Rules:
- Do not decide whether a flag exists — the finding is already decided.
- Use only evidence facts supplied. Do not invent documents, dates, or parties.
- Never say the deal is compliant, cleared, or passed compliance.
- explanation: why this gap matters (under 180 chars).
- remediation: concrete next human step (under 160 chars).`;

  const user = `ADDRESS: ${address}\nFINDINGS:\n${JSON.stringify(
    findings.map((f) => ({
      ruleId: f.ruleId,
      severity: f.severity,
      finding: f.finding,
      evidence: f.evidence,
      remediationHint: f.remediationHint,
    })),
    null,
    2,
  )}`;

  try {
    const completed = await completeCapability({
      capability: "draft",
      promptVersion: COMPLIANCE_AGENT_PROMPT_VERSION,
      system,
      user,
      maxTokens: 1600,
      meta: { role: "compliance-flags", dealId },
    });
    const parsed = parseJsonObject(completed.text);
    if (parsed && Array.isArray(parsed.flags)) {
      for (const row of parsed.flags) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        if (
          typeof r.ruleId === "string" &&
          typeof r.explanation === "string" &&
          typeof r.remediation === "string"
        ) {
          byRuleId.set(r.ruleId, {
            explanation: r.explanation.trim(),
            remediation: r.remediation.trim(),
          });
        }
      }
    }
    return {
      byRuleId,
      modelId: completed.modelId,
      inputHash: completed.inputHash,
    };
  } catch {
    return { byRuleId, modelId: null, inputHash: null };
  }
}

function findingToPayload(
  finding: ComplianceFinding,
  copy: { explanation: string; remediation: string } | undefined,
): ComplianceFlagProposalPayload {
  return {
    ruleId: finding.ruleId,
    severity: finding.severity,
    finding: finding.finding,
    evidence: [...finding.evidence],
    explanation: copy?.explanation || finding.finding,
    remediation: copy?.remediation || finding.remediationHint,
  };
}

export type ComplianceGenerateResult = {
  record: ComplianceDealRecord;
  snapshotHash: string;
  findings: ComplianceFinding[];
  proposals: ComplianceFlagProposalPayload[];
  reusedExisting: boolean;
  modelId: string | null;
  inputHash: string | null;
  existing: Tables<"agent_proposals">[];
};

/**
 * Compose compliance_flag proposals. Does not persist — caller persists.
 * Idempotent on snapshot_hash for open compliance_flag rows (per rule).
 */
export async function composeComplianceFlags(
  admin: Admin,
  dealId: string,
): Promise<ComplianceGenerateResult> {
  const { record, snapshotHash } = await loadComplianceDealRecord(admin, dealId);

  const { data: existingOpen, error: existingErr } = await admin
    .from("agent_proposals")
    .select("*")
    .eq("deal_id", dealId)
    .eq("kind", "compliance_flag")
    .eq("status", "proposed")
    .eq("snapshot_hash", snapshotHash);

  if (!existingErr && existingOpen && existingOpen.length > 0) {
    return {
      record,
      snapshotHash,
      findings: [],
      proposals: existingOpen.map(
        (row) => row.payload as unknown as ComplianceFlagProposalPayload,
      ),
      reusedExisting: true,
      modelId: existingOpen[0]?.model_id ?? null,
      inputHash: existingOpen[0]?.input_hash ?? null,
      existing: existingOpen,
    };
  }

  const findings = evaluateComplianceRules(record);
  const address = record.property?.address_line ?? dealId.slice(0, 8);
  const drafted = await draftFlagCopy(dealId, address, findings);

  const proposals = findings.map((f) =>
    findingToPayload(f, drafted.byRuleId.get(f.ruleId)),
  );

  return {
    record,
    snapshotHash,
    findings,
    proposals,
    reusedExisting: false,
    modelId: drafted.modelId,
    inputHash: drafted.inputHash,
    existing: [],
  };
}

export function compliancePayloadToJson(payload: ComplianceFlagProposalPayload): Json {
  return JSON.parse(JSON.stringify(payload)) as Json;
}

/** Precision rollup: accepted vs dismissed-false_positive per rule_id. */
export function computeComplianceRulePrecision(
  rows: Pick<Tables<"agent_proposals">, "kind" | "status" | "payload" | "dismiss_category">[],
): Record<
  string,
  {
    accepted: number;
    edited: number;
    dismissedFalsePositive: number;
    dismissedNotApplicable: number;
    dismissedAcceptedRisk: number;
    proposed: number;
    precision: number | null;
  }
> {
  const out: Record<
    string,
    {
      accepted: number;
      edited: number;
      dismissedFalsePositive: number;
      dismissedNotApplicable: number;
      dismissedAcceptedRisk: number;
      proposed: number;
      precision: number | null;
    }
  > = {};

  for (const row of rows) {
    if (row.kind !== "compliance_flag") continue;
    const payload = row.payload as unknown as { ruleId?: string };
    const ruleId = typeof payload.ruleId === "string" ? payload.ruleId : "unknown";
    if (!out[ruleId]) {
      out[ruleId] = {
        accepted: 0,
        edited: 0,
        dismissedFalsePositive: 0,
        dismissedNotApplicable: 0,
        dismissedAcceptedRisk: 0,
        proposed: 0,
        precision: null,
      };
    }
    const b = out[ruleId];
    if (row.status === "proposed") b.proposed += 1;
    if (row.status === "accepted") b.accepted += 1;
    if (row.status === "edited") b.edited += 1;
    if (row.status === "dismissed") {
      if (row.dismiss_category === "false_positive") b.dismissedFalsePositive += 1;
      else if (row.dismiss_category === "not_applicable") b.dismissedNotApplicable += 1;
      else if (row.dismiss_category === "accepted_risk") b.dismissedAcceptedRisk += 1;
    }
  }

  for (const b of Object.values(out)) {
    const truePositive = b.accepted + b.edited;
    const falsePositive = b.dismissedFalsePositive;
    const denom = truePositive + falsePositive;
    b.precision = denom > 0 ? truePositive / denom : null;
  }

  return out;
}
