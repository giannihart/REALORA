/**
 * Deterministic broker attention queue.
 * Ordering is code, not model — see BROKER_ATTENTION_RULES_VERSION.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Actor } from "@/lib/actions/actor";
import { STALL_DAYS } from "@/lib/config/supervision";
import type { Json, Tables } from "@/lib/database.types";
import {
  BROKER_ATTENTION_RULES_VERSION,
  INTEGRITY_RULE_IDS,
  type AttentionItem,
} from "@/lib/services/broker-attention-types";

export {
  BROKER_ATTENTION_RULES_VERSION,
  INTEGRITY_RULE_IDS,
  type AttentionCategory,
  type AttentionItem,
} from "@/lib/services/broker-attention-types";

type Admin = Actor["admin"];

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const INTEGRITY_SET = new Set<string>(INTEGRITY_RULE_IDS);

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function ageDaysSince(iso: string | null | undefined, nowMs: number): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((nowMs - t) / 86400000));
}

function pad(n: number | string, width = 12): string {
  return String(n).padStart(width, "0");
}

export function hashAttentionSnapshot(items: AttentionItem[]): string {
  const compact = items.map((item) => ({
    id: item.id,
    category: item.category,
    dealId: item.dealId,
    tier: item.tier,
    facts: item.facts,
  }));
  return createHash("sha256")
    .update(JSON.stringify({ version: BROKER_ATTENTION_RULES_VERSION, compact }))
    .digest("hex");
}

/**
 * Apply broker-attention-v1 ordering to already-loaded items.
 * Pure function — reproducible from the same records.
 */
export function orderAttentionItems(items: AttentionItem[]): AttentionItem[] {
  return [...items].sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.sortKey.localeCompare(b.sortKey);
  });
}

export type AttentionLoadResult = {
  items: AttentionItem[];
  snapshotHash: string;
  asOf: string;
  stallThresholdDays: number;
  attentionVersion: typeof BROKER_ATTENTION_RULES_VERSION;
};

export async function loadBrokerAttentionQueue(
  admin: Admin,
  opts: { nowMs?: number } = {},
): Promise<AttentionLoadResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const asOf = new Date(nowMs).toISOString();

  const [
    { data: deals },
    { data: listings },
    { data: properties },
    { data: events },
    { data: flags },
    { data: approvals },
  ] = await Promise.all([
    admin.from("deals").select("id, listing_id, state, paused, paused_reason"),
    admin.from("listings").select("id, property_id"),
    admin.from("properties").select("id, address_line"),
    admin
      .from("events")
      .select("deal_id, created_at, type")
      .order("created_at", { ascending: false }),
    admin
      .from("agent_proposals")
      .select("id, deal_id, created_at, payload, status, kind")
      .eq("kind", "compliance_flag")
      .eq("status", "proposed"),
    admin
      .from("approvals")
      .select("*")
      .in("status", ["pending", "changes_requested"])
      .order("created_at", { ascending: true }),
  ]);

  const listingById = new Map((listings ?? []).map((l) => [l.id, l]));
  const propertyById = new Map((properties ?? []).map((p) => [p.id, p]));
  const dealById = new Map((deals ?? []).map((d) => [d.id, d]));

  const addressOf = (dealId: string) => {
    const deal = dealById.get(dealId);
    if (!deal) return dealId.slice(0, 8);
    const listing = listingById.get(deal.listing_id);
    const property = listing ? propertyById.get(listing.property_id) : undefined;
    return property?.address_line ?? dealId.slice(0, 8);
  };

  // Stall aging ignores agent.* shadow events — proposal generation must not
  // reset "days since last event" for supervision (a scan is not deal progress).
  const lastEvent = new Map<string, string>();
  for (const ev of events ?? []) {
    if (!ev.deal_id) continue;
    if (typeof ev.type === "string" && ev.type.startsWith("agent.")) continue;
    if (!lastEvent.has(ev.deal_id)) lastEvent.set(ev.deal_id, ev.created_at);
  }

  const raw: AttentionItem[] = [];

  for (const flag of flags ?? []) {
    if (!flag.deal_id) continue;
    const payload = asRecord(flag.payload);
    const ruleId = typeof payload.ruleId === "string" ? payload.ruleId : "unknown";
    const severity =
      typeof payload.severity === "string" ? payload.severity : "medium";
    const finding = typeof payload.finding === "string" ? payload.finding : "";
    const ageDays = ageDaysSince(flag.created_at, nowMs);
    const isIntegrity = INTEGRITY_SET.has(ruleId);
    const tier = isIntegrity ? (1 as const) : (2 as const);
    const sevRank = SEVERITY_RANK[severity] ?? 9;
    // created_at ASC within tier (oldest first)
    const sortKey = isIntegrity
      ? `${flag.created_at}|${flag.id}`
      : `${pad(sevRank, 2)}|${flag.created_at}|${flag.id}`;

    raw.push({
      id: `flag:${flag.id}`,
      category: isIntegrity ? "integrity_flag" : "compliance_flag",
      dealId: flag.deal_id,
      address: addressOf(flag.deal_id),
      sortKey,
      tier,
      title: isIntegrity
        ? `Integrity flag: ${ruleId}`
        : `Compliance flag (${severity}): ${ruleId}`,
      awaits: "Broker/AE review of the open compliance flag (accept creates remediation task; dismiss records category).",
      facts: {
        ruleId,
        severity,
        createdAt: flag.created_at,
        ageDays: Number.isFinite(ageDays) ? ageDays : undefined,
        finding,
        dealState: dealById.get(flag.deal_id)?.state,
      },
    });
  }

  for (const approval of (approvals ?? []) as Tables<"approvals">[]) {
    const ageDays = ageDaysSince(approval.created_at, nowMs);
    raw.push({
      id: `approval:${approval.id}`,
      category: "pending_approval",
      dealId: approval.deal_id,
      address: addressOf(approval.deal_id),
      // created_at ASC (oldest pending first)
      sortKey: `${approval.created_at}|${approval.id}`,
      tier: 3,
      title: `Pending approval: ${approval.kind.replaceAll("_", " ")}`,
      awaits: `Broker decision on approval ${approval.kind} (approve / reject / changes requested — Copilot never decides).`,
      facts: {
        approvalId: approval.id,
        approvalKind: approval.kind,
        approvalStatus: approval.status,
        createdAt: approval.created_at,
        ageDays: Number.isFinite(ageDays) ? ageDays : undefined,
        dealState: dealById.get(approval.deal_id)?.state,
      },
    });
  }

  const cutoff = nowMs - STALL_DAYS * 86400000;
  for (const deal of deals ?? []) {
    if (deal.state === "post_close" || deal.state === "fell_through") continue;
    const last = lastEvent.get(deal.id) ?? null;
    const lastMs = last ? new Date(last).getTime() : null;
    const isStalled = lastMs == null || lastMs < cutoff;
    if (!isStalled) continue;
    const stallDays = ageDaysSince(last, nowMs);
    // Most stalled first: invert age into sortKey (larger stall → smaller pad via max - days)
    const invert = Number.isFinite(stallDays) ? 1_000_000 - stallDays : 0;
    raw.push({
      id: `stall:${deal.id}`,
      category: "stalled_deal",
      dealId: deal.id,
      address: addressOf(deal.id),
      sortKey: `${pad(invert)}|${last ?? "never"}|${deal.id}`,
      tier: 4,
      title: `Stalled deal (${Number.isFinite(stallDays) ? stallDays : "unknown"} days since last event)`,
      awaits: "Broker/AE review of why the deal has had no events past the stall threshold.",
      facts: {
        dealState: deal.state,
        lastEventAt: last,
        stallDays: Number.isFinite(stallDays) ? stallDays : undefined,
        stallThresholdDays: STALL_DAYS,
      },
    });
  }

  const items = orderAttentionItems(raw);
  return {
    items,
    snapshotHash: hashAttentionSnapshot(items),
    asOf,
    stallThresholdDays: STALL_DAYS,
    attentionVersion: BROKER_ATTENTION_RULES_VERSION,
  };
}
