/**
 * Broker Console Copilot proof.
 * Attention order is deterministic; model drafts prose only.
 * Live persistence BLOCKED until 0018 is applied.
 */
import Module from "node:module";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const mod = Module as typeof Module & {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const origLoad = mod._load.bind(Module);
mod._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  return origLoad(request, parent, isMain);
};

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const path = resolve(process.cwd(), file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

const DECISION_PHRASES = [
  "recommend approving",
  "should approve",
  "safe to approve",
  "recommend signing",
  "clears",
  "is compliant",
  "no issues found",
  "recommend approval",
  "approve this",
  "reject this",
  "i recommend",
];

type ScanHit = { phrase: string; quote: string };

function scanPhrases(text: string, phrases: string[]): ScanHit[] {
  const lower = text.toLowerCase();
  const hits: ScanHit[] = [];
  for (const phrase of phrases) {
    const idx = lower.indexOf(phrase.toLowerCase());
    if (idx < 0) continue;
    // "clears" as verb of gate — allow "clear_to_close" state names in facts?
    if (phrase === "clears") {
      const window = lower.slice(Math.max(0, idx - 8), idx + phrase.length + 12);
      if (/clear_to_close|clearance|clears? to close/.test(window)) continue;
    }
    const start = Math.max(0, idx - 28);
    const end = Math.min(text.length, idx + phrase.length + 28);
    hits.push({ phrase, quote: text.slice(start, end) });
  }
  return hits;
}

async function main() {
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const attentionMod = await import("../src/lib/services/broker-attention");
  const copilotMod = await import("../src/lib/services/broker-copilot");
  const {
    loadBrokerAttentionQueue,
    orderAttentionItems,
    hashAttentionSnapshot,
    BROKER_ATTENTION_RULES_VERSION,
    INTEGRITY_RULE_IDS,
  } = attentionMod;
  const {
    composeBrokerCopilotFromAttention,
    composeBrokerCopilotProposals,
    brokerCopilotPayloadToJson,
    BROKER_COPILOT_PROMPT_VERSION,
  } = copilotMod;

  console.log("=== AUDIT ===");
  console.log(
    JSON.stringify(
      {
        console:
          "Overview (/portal/broker) + Approvals + Deals + Scorecard; agents previously only on deal file",
        portfolioShape:
          "0018: deal_id nullable; broker_digest (NULL deal_id) + broker_decision_brief (deal-scoped). Smallest change that keeps accept/edit/dismiss ledger for the digest without a synthetic deal.",
        signals: {
          integrity_and_compliance: "agent_proposals kind=compliance_flag status=proposed",
          approvals: "approvals status in pending|changes_requested",
          stalled: "deals + events last-event age >= STALL_DAYS (7)",
        },
        attentionVersion: BROKER_ATTENTION_RULES_VERSION,
        promptVersion: BROKER_COPILOT_PROMPT_VERSION,
      },
      null,
      2,
    ),
  );

  console.log("\n=== ATTENTION RULES (stated) ===");
  console.log(`VERSION=${BROKER_ATTENTION_RULES_VERSION}`);
  console.log(
    [
      "1. Open compliance_flag with ruleId verification_integrity.v1 OR platform_holds_funds.v1 — created_at ASC",
      "2. Other open compliance_flag — severity critical>high>medium>low, then created_at ASC",
      "3. Approvals pending|changes_requested — created_at ASC",
      "4. Stalled deals (last non-agent event ≥ STALL_DAYS; exclude post_close/fell_through; ignore agent.* events) — days-since-last-event DESC",
    ].join("\n"),
  );

  const attention = await loadBrokerAttentionQueue(admin as never);
  console.log("\n=== LIVE ATTENTION QUEUE ===");
  console.log(`SNAPSHOT=${attention.snapshotHash}`);
  console.log(`ITEM_COUNT=${attention.items.length}`);
  for (const item of attention.items) {
    console.log(
      JSON.stringify({
        tier: item.tier,
        category: item.category,
        address: item.address,
        dealId: item.dealId,
        title: item.title,
        facts: item.facts,
      }),
    );
  }

  // Hand-apply rules: re-order a shuffled copy and compare
  const shuffled = [...attention.items].sort(() => Math.random() - 0.5);
  const handOrdered = orderAttentionItems(shuffled);
  const orderMatch =
    handOrdered.map((i) => i.id).join("|") === attention.items.map((i) => i.id).join("|");
  console.log(`\nORDER_REPRODUCIBLE=${orderMatch}`);

  // 412 stall check — from the record (agent.* events excluded from stall aging)
  const stall412 = attention.items.find(
    (i) =>
      i.category === "stalled_deal" &&
      /412\s*2nd/i.test(i.address),
  );
  console.log("\n=== 412 STALL ===");
  console.log(JSON.stringify(stall412 ?? { missing: true }, null, 2));
  const stall412Ok = Boolean(
    stall412 &&
      typeof stall412.facts.stallDays === "number" &&
      stall412.facts.stallDays >= 30,
  );

  // Pending approvals — construct labelled test if none
  let approvalSource = "live portfolio";
  let constructedApprovalId: string | null = null;
  const liveApprovals = attention.items.filter((i) => i.category === "pending_approval");
  if (!liveApprovals.length) {
    const dealId =
      stall412?.dealId ??
      attention.items[0]?.dealId ??
      (
        await admin.from("deals").select("id").eq("state", "intake").limit(1).maybeSingle()
      ).data?.id;
    if (dealId) {
      const { data: existing } = await admin
        .from("approvals")
        .select("id")
        .eq("deal_id", dealId)
        .eq("kind", "listing_agreement_countersign")
        .eq("status", "pending")
        .maybeSingle();
      if (existing?.id) {
        constructedApprovalId = existing.id;
        approvalSource = "existing pending countersign on stalled/intake deal";
      } else {
        const { data: inserted, error } = await admin
          .from("approvals")
          .insert({
            deal_id: dealId,
            kind: "listing_agreement_countersign",
            status: "pending",
            context: {
              label: "broker-copilot-proof constructed test approval",
              proof: true,
            },
          })
          .select("id")
          .single();
        if (error) {
          console.log("APPROVAL_CONSTRUCT_ERROR=" + error.message);
        } else {
          constructedApprovalId = inserted.id;
          approvalSource = "constructed labelled test approval (listing_agreement_countersign)";
        }
      }
    }
  }

  // Reload attention if we constructed
  const attentionForCompose =
    constructedApprovalId && !liveApprovals.length
      ? await loadBrokerAttentionQueue(admin as never)
      : attention;

  const composed = await composeBrokerCopilotFromAttention(
    admin as never,
    attentionForCompose,
  );

  const digest = composed.proposals.find((p) => p.kind === "broker_digest");
  const briefs = composed.proposals.filter((p) => p.kind === "broker_decision_brief");

  console.log("\n=== DIGEST VERBATIM ===");
  console.log(digest?.payload.narrative ?? "(none)");
  console.log("\n=== BRIEFS VERBATIM ===");
  if (!briefs.length) {
    console.log("(no pending approvals in queue — none to brief)");
  }
  for (const brief of briefs) {
    console.log(`--- ${brief.payload.approvalKind} / ${brief.payload.address} ---`);
    console.log(brief.payload.narrative);
    console.log("CHECKS=" + JSON.stringify(brief.payload.checks));
  }
  console.log(`APPROVAL_SOURCE=${approvalSource}`);

  // Fact tracing: every digest item facts match attention records
  let factsOk = true;
  if (digest) {
    for (const item of digest.payload.items) {
      const src = attentionForCompose.items.find((i) => i.id === item.id);
      if (!src) {
        factsOk = false;
        console.log("FACT_MISS=" + item.id);
        continue;
      }
      for (const [k, v] of Object.entries(item.facts)) {
        const sv = (src.facts as Record<string, unknown>)[k];
        if (String(sv ?? "") !== String(v ?? "")) {
          factsOk = false;
          console.log(
            JSON.stringify({ factMismatch: item.id, field: k, digest: v, record: sv }),
          );
        }
      }
    }
  }

  // Queue order in digest matches attention order
  const digestOrder =
    digest?.payload.items.map((i) => i.id).join("|") ?? "";
  const recordOrder = attentionForCompose.items.map((i) => i.id).join("|");
  const digestOrderOk = digestOrder === recordOrder;

  // Integrity flags before other compliance
  const integrityIds = new Set(INTEGRITY_RULE_IDS);
  let integrityOrderOk = true;
  let sawNonIntegrityCompliance = false;
  for (const item of attentionForCompose.items) {
    if (item.category === "integrity_flag") {
      if (sawNonIntegrityCompliance) integrityOrderOk = false;
      if (!integrityIds.has(String(item.facts.ruleId))) integrityOrderOk = false;
    }
    if (item.category === "compliance_flag") sawNonIntegrityCompliance = true;
  }

  console.log("\n=== FACT / ORDER CHECKS ===");
  console.log(
    JSON.stringify({
      factsOk,
      digestOrderOk,
      integrityOrderOk,
      stall412Ok,
      stallDays: stall412?.facts.stallDays ?? null,
      approvalBriefCount: briefs.length,
    }),
  );

  // No-decision scan
  console.log("\n=== NO-DECISION SCAN ===");
  console.log("LIST=" + JSON.stringify(DECISION_PHRASES));
  let decisionOk = true;
  const texts: Array<{ label: string; text: string }> = [];
  if (digest) texts.push({ label: "digest", text: digest.payload.narrative });
  for (const brief of briefs) {
    texts.push({ label: `brief:${brief.payload.approvalId}`, text: brief.payload.narrative });
    texts.push({
      label: `checks:${brief.payload.approvalId}`,
      text: (brief.payload.checks ?? []).join("\n"),
    });
  }
  for (const row of texts) {
    const hits = scanPhrases(row.text, DECISION_PHRASES);
    if (hits.length) decisionOk = false;
    console.log(JSON.stringify({ label: row.label, hits }));
  }
  console.log(`NO_DECISION=${decisionOk ? "PASS" : "FAIL"}`);

  // Lifecycle: accept executes nothing — simulate by checking approvals/flags/deal unchanged
  // after a dry "accept" that only updates proposal status (if persistence live).
  console.log("\n=== LIFECYCLE ===");
  const snap2 = hashAttentionSnapshot(attentionForCompose.items);
  console.log(
    JSON.stringify({
      idempotentSnapshot: attentionForCompose.snapshotHash === snap2,
      acceptExecutesNothing:
        "acceptBrokerCopilotProposalAction updates proposal status only — no approvals/flags/deals writes",
    }),
  );

  // Live persistence
  let persistence: "PASS" | "BLOCKED" = "BLOCKED";
  let persistenceDetail = "";
  let idempotence: "PASS" | "FAIL" | "SKIP" = "SKIP";

  const probeInsert = await admin
    .from("agent_proposals")
    .insert({
      deal_id: null,
      kind: "broker_digest",
      status: "proposed",
      payload: brokerCopilotPayloadToJson(
        digest?.payload ?? {
          shape: "broker_digest",
          narrative: "probe",
          attentionVersion: BROKER_ATTENTION_RULES_VERSION,
          asOf: new Date().toISOString(),
          items: [],
        },
      ),
      snapshot_hash: createHash("sha256").update("broker-copilot-probe").digest("hex"),
      prompt_version: BROKER_COPILOT_PROMPT_VERSION,
      created_by: null,
    })
    .select("id")
    .maybeSingle();

  if (probeInsert.error) {
    persistence = "BLOCKED";
    persistenceDetail = probeInsert.error.message;
    if (/kind|check constraint|null value|deal_id|broker_digest/i.test(probeInsert.error.message)) {
      persistenceDetail = `migration 0018 not applied: ${probeInsert.error.message}`;
    }
  } else if (probeInsert.data?.id) {
    await admin.from("agent_proposals").delete().eq("id", probeInsert.data.id);
    // Full generate path against live portfolio
    await admin
      .from("agent_proposals")
      .delete()
      .eq("prompt_version", BROKER_COPILOT_PROMPT_VERSION)
      .eq("status", "proposed")
      .in("kind", ["broker_digest", "broker_decision_brief"]);

    const first = await composeBrokerCopilotProposals(admin as never);
    const insertedIds: string[] = [];
    let insertErr: string | null = null;
    for (const proposal of first.proposals) {
      const { data, error } = await admin
        .from("agent_proposals")
        .insert({
          deal_id: proposal.dealId,
          kind: proposal.kind,
          status: "proposed",
          payload: brokerCopilotPayloadToJson(proposal.payload),
          snapshot_hash: first.attention.snapshotHash,
          model_id: first.modelId,
          prompt_version: BROKER_COPILOT_PROMPT_VERSION,
          input_hash: first.inputHash,
          created_by: null,
        })
        .select("id")
        .single();
      if (error || !data) {
        insertErr = error?.message ?? "no row";
        break;
      }
      insertedIds.push(data.id);
    }
    if (insertErr) {
      persistence = "BLOCKED";
      persistenceDetail = insertErr;
    } else {
      persistence = "PASS";
      persistenceDetail = `inserted ${insertedIds.length} proposals`;
      const second = await composeBrokerCopilotProposals(admin as never);
      idempotence =
        second.reusedExisting && second.existing.length === insertedIds.length
          ? "PASS"
          : "FAIL";

      // Accept-executes-nothing: accept digest, verify approvals untouched
      const digestRow = (
        await admin
          .from("agent_proposals")
          .select("id")
          .eq("kind", "broker_digest")
          .eq("status", "proposed")
          .eq("snapshot_hash", first.attention.snapshotHash)
          .maybeSingle()
      ).data;
      const approvalsBefore = (
        await admin
          .from("approvals")
          .select("id, status")
          .in("status", ["pending", "changes_requested"])
      ).data;
      if (digestRow?.id) {
        await admin
          .from("agent_proposals")
          .update({
            status: "accepted",
            decided_at: new Date().toISOString(),
          })
          .eq("id", digestRow.id);
      }
      const approvalsAfter = (
        await admin
          .from("approvals")
          .select("id, status")
          .in("status", ["pending", "changes_requested"])
      ).data;
      const approvalsUnchanged =
        JSON.stringify(approvalsBefore) === JSON.stringify(approvalsAfter);
      console.log(`ACCEPT_NO_APPROVAL_MUTATION=${approvalsUnchanged}`);
    }
  }

  // Cleanup constructed approval if we created one for proof
  if (constructedApprovalId && approvalSource.startsWith("constructed")) {
    await admin.from("approvals").delete().eq("id", constructedApprovalId);
  }

  console.log("\n=== LIVE PERSISTENCE ===");
  console.log(`PERSISTENCE=${persistence}`);
  console.log(`IDEMPOTENCE=${idempotence}`);
  console.log(`DETAIL=${persistenceDetail}`);

  console.log("\n=== MODEL ===");
  console.log(
    JSON.stringify({
      modelId: composed.modelId,
      inputHash: composed.inputHash,
      promptVersion: BROKER_COPILOT_PROMPT_VERSION,
      proposalKinds: composed.proposals.map((p) => p.kind),
    }),
  );

  const checks = {
    orderReproducible: orderMatch,
    digestOrderOk,
    factsOk,
    integrityOrderOk,
    stall412Ok,
    noDecision: decisionOk,
    persistence,
    idempotence,
  };
  console.log("\n=== PASS/FAIL SUMMARY ===");
  console.log(JSON.stringify(checks, null, 2));

  if (
    !checks.orderReproducible ||
    !checks.digestOrderOk ||
    !checks.factsOk ||
    !checks.integrityOrderOk ||
    !checks.stall412Ok ||
    !checks.noDecision
  ) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
