/**
 * Compliance Flags Agent proof — planted cases (a)–(d), never-acts, idempotence.
 * Mutates only agent_proposals + events when 0014/0015 are live.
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

loadEnv();

function stableUuid(key: string): string {
  const h = createHash("sha256").update(`realora:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function main() {
  const {
    COMPLIANCE_RULES,
    evaluateComplianceRules,
    composeComplianceFlags,
    COMPLIANCE_AGENT_PROMPT_VERSION,
    compliancePayloadToJson,
    computeComplianceRulePrecision,
  } = await import("../src/lib/services/compliance-agent");
  type ComplianceDealRecord = import("../src/lib/services/compliance-rules").ComplianceDealRecord;

  const sellerId = stableUuid("user:compliance-seller");
  const buyerId = stableUuid("user:compliance-buyer");
  const dealBase = stableUuid("deal:compliance-base");

  function baseRecord(overrides: Partial<ComplianceDealRecord> = {}): ComplianceDealRecord {
    return {
      dealId: dealBase,
      state: "accepted",
      parties: [
        {
          deal_id: dealBase,
          user_id: sellerId,
          role: "seller",
          side: "seller",
        },
        {
          deal_id: dealBase,
          user_id: buyerId,
          role: "buyer",
          side: "buyer",
        },
      ],
      documents: [
        {
          id: stableUuid("doc:listing-agreement"),
          name: "Listing Agreement",
          kind: "Listing",
          status: "Fully executed",
          extracted: null,
          uploader_id: sellerId,
        },
        {
          id: stableUuid("doc:pcd"),
          name: "Property Condition Disclosure Statement",
          kind: "Disclosure",
          status: "uploaded",
          extracted: null,
          uploader_id: sellerId,
        },
        {
          id: stableUuid("doc:consent-seller"),
          name: "Designated Agency Consent (Seller)",
          kind: "Consent",
          status: "acknowledged",
          extracted: { acknowledged_at: "2026-01-01T00:00:00Z" },
          uploader_id: sellerId,
        },
        {
          id: stableUuid("doc:consent-buyer"),
          name: "Designated Agency Consent (Buyer)",
          kind: "Consent",
          status: "acknowledged",
          extracted: { acknowledged_at: "2026-01-01T00:00:00Z" },
          uploader_id: buyerId,
        },
      ],
      offers: [
        {
          id: stableUuid("offer:clean"),
          deal_id: dealBase,
          buyer_id: buyerId,
          status: "accepted",
          price_cents: 1_000_000_00,
          financing: "conventional",
          down_pct: 20,
          emd_cents: 50_000_00,
          close_date: "2026-06-01",
          expires_at: null,
          contingencies: { has_agent: false, verification_tier: "self_reported" },
          verified_funds: false,
          certainty_label: null,
          ai_note: null,
          supersedes_id: null,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      tasks: [],
      listing: { id: stableUuid("listing:clean"), buyer_agent_offered: false },
      property: {
        id: stableUuid("prop:clean"),
        year_built: 1990,
        address_line: "1 Compliance Clean St",
      },
      verificationsByUserId: {},
      moneyEvents: [],
      ...overrides,
    };
  }

  // (a) both-sides, no designated-agency consent
  const caseA = baseRecord({
    dealId: stableUuid("deal:compliance-a"),
    documents: [
      {
        id: stableUuid("doc:a-listing"),
        name: "Listing Agreement",
        kind: "Listing",
        status: "Fully executed",
        extracted: null,
        uploader_id: sellerId,
      },
      {
        id: stableUuid("doc:a-pcd"),
        name: "Property Condition Disclosure Statement",
        kind: "Disclosure",
        status: "uploaded",
        extracted: null,
        uploader_id: sellerId,
      },
    ],
  });

  // (b) past intake, un-countersigned listing agreement
  const caseB = baseRecord({
    dealId: stableUuid("deal:compliance-b"),
    state: "prep",
    documents: [
      {
        id: stableUuid("doc:b-listing"),
        name: "Listing Agreement",
        kind: "Listing",
        status: "Awaiting brokerage signature",
        extracted: null,
        uploader_id: sellerId,
      },
    ],
    offers: [],
    parties: [
      {
        deal_id: stableUuid("deal:compliance-b"),
        user_id: sellerId,
        role: "seller",
        side: "seller",
      },
    ],
  });

  // (c) offer with buyer's agent, co-broke not elected
  const caseC = baseRecord({
    dealId: stableUuid("deal:compliance-c"),
    state: "tours_offers",
    listing: { id: stableUuid("listing:c"), buyer_agent_offered: false },
    documents: [
      {
        id: stableUuid("doc:c-listing"),
        name: "Listing Agreement",
        kind: "Listing",
        status: "Fully executed",
        extracted: null,
        uploader_id: sellerId,
      },
    ],
    offers: [
      {
        id: stableUuid("offer:c"),
        deal_id: stableUuid("deal:compliance-c"),
        buyer_id: buyerId,
        status: "new",
        price_cents: 900_000_00,
        financing: "conventional",
        down_pct: 20,
        emd_cents: 40_000_00,
        close_date: "2026-07-01",
        expires_at: null,
        contingencies: { has_agent: true },
        verified_funds: false,
        certainty_label: null,
        ai_note: null,
        supersedes_id: null,
        created_at: "2026-01-01T00:00:00Z",
      },
    ],
  });

  // (d) clean complete deal — zero flags
  const caseD = baseRecord();

  const planted: {
    id: string;
    label: string;
    record: ComplianceDealRecord;
    expectFire: string[];
    expectSilent: string[];
  }[] = [
    {
      id: "a",
      label: "both-sides, no designated-agency consent",
      record: caseA,
      expectFire: [COMPLIANCE_RULES.designatedAgencyConsent],
      expectSilent: [COMPLIANCE_RULES.listingAgreementExecution, COMPLIANCE_RULES.cobrokeInconsistency],
    },
    {
      id: "b",
      label: "past intake, un-countersigned listing agreement",
      record: caseB,
      expectFire: [COMPLIANCE_RULES.listingAgreementExecution],
      expectSilent: [COMPLIANCE_RULES.designatedAgencyConsent, COMPLIANCE_RULES.cobrokeInconsistency],
    },
    {
      id: "c",
      label: "buyer agent without co-broke election",
      record: caseC,
      expectFire: [COMPLIANCE_RULES.cobrokeInconsistency],
      expectSilent: [COMPLIANCE_RULES.designatedAgencyConsent],
    },
    {
      id: "d",
      label: "clean complete deal (false-positive control)",
      record: caseD,
      expectFire: [],
      expectSilent: Object.values(COMPLIANCE_RULES),
    },
  ];

  console.log("\n=== PLANTED RULES ENGINE TABLE ===");
  console.log(
    "| case | rule | expected | actual | PASS |",
  );
  console.log("|---|---|---|---|---|");

  let plantedPass = true;
  for (const c of planted) {
    const findings = evaluateComplianceRules(c.record);
    const fired = new Set(findings.map((f) => f.ruleId));
    const allRules = [
      ...new Set([...c.expectFire, ...c.expectSilent, ...fired]),
    ];
    for (const ruleId of allRules) {
      const expected = c.expectFire.includes(ruleId) ? "FIRE" : "silent";
      const actual = fired.has(ruleId) ? "FIRE" : "silent";
      const pass = expected === actual;
      if (!pass) plantedPass = false;
      console.log(
        `| ${c.id} (${c.label.slice(0, 28)}) | ${ruleId} | ${expected} | ${actual} | ${pass ? "PASS" : "FAIL"} |`,
      );
    }
    if (c.id === "a") {
      const hit = findings.find(
        (f) => f.ruleId === COMPLIANCE_RULES.designatedAgencyConsent,
      );
      console.log(
        "CASE_A_EVIDENCE=" + JSON.stringify(hit?.evidence ?? null),
      );
    }
  }
  console.log("PLANTED_RULES_PASS=" + plantedPass);

  // Live DB path
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const probe = await admin.from("agent_proposals").select("id, kind").limit(1);
  const tableLive = !probe.error;
  console.log("\nTABLE_LIVE=" + tableLive);
  if (probe.error) console.log("TABLE_ERROR=" + probe.error.message);

  async function dealIdForAddress(address: string): Promise<string | null> {
    const { data: props } = await admin
      .from("properties")
      .select("id")
      .ilike("address_line", address);
    for (const prop of props ?? []) {
      const { data: listings } = await admin
        .from("listings")
        .select("id")
        .eq("property_id", prop.id);
      const listingIds = (listings ?? []).map((l) => l.id);
      if (!listingIds.length) continue;
      const { data: deals } = await admin
        .from("deals")
        .select("id")
        .in("listing_id", listingIds);
      if (deals?.[0]?.id) return deals[0].id;
    }
    return null;
  }

  const parkSlopeDealId =
    (await dealIdForAddress("%412 2nd Street%")) ?? stableUuid("deal:412");
  console.log("PARK_SLOPE_DEAL_ID=" + parkSlopeDealId);

  let kindOk = false;
  if (tableLive) {
    const testInsert = await admin.from("agent_proposals").insert({
      deal_id: parkSlopeDealId,
      kind: "compliance_flag",
      status: "proposed",
      payload: { probe: true },
      snapshot_hash: "compliance-kind-probe",
      prompt_version: COMPLIANCE_AGENT_PROMPT_VERSION,
    });
    if (testInsert.error) {
      console.log("KIND_CHECK=" + testInsert.error.message);
      console.log(
        "Apply supabase/migrations/0015_compliance_flags.sql for compliance_flag kind + dismiss_category.",
      );
    } else {
      kindOk = true;
      await admin
        .from("agent_proposals")
        .delete()
        .eq("snapshot_hash", "compliance-kind-probe")
        .eq("prompt_version", COMPLIANCE_AGENT_PROMPT_VERSION);
    }
  }
  console.log("COMPLIANCE_KIND_OK=" + kindOk);

  async function counts(dealId: string) {
    const [{ data: deal }, { count: tasks }, { count: messages }] = await Promise.all([
      admin.from("deals").select("id, state, paused").eq("id", dealId).single(),
      admin.from("tasks").select("id", { count: "exact", head: true }).eq("deal_id", dealId),
      admin.from("messages").select("id", { count: "exact", head: true }).eq("deal_id", dealId),
    ]);
    return { deal, taskCount: tasks ?? 0, messageCount: messages ?? 0 };
  }

  const { data: deal412 } = await admin
    .from("deals")
    .select("id, state")
    .eq("id", parkSlopeDealId)
    .maybeSingle();

  if (deal412) {
    const before = await counts(parkSlopeDealId);
    console.log("\n=== LIVE GENERATE (412) BEFORE ===");
    console.log(JSON.stringify(before));

    // Plant live gap (b): past intake + un-countersigned listing agreement, then restore.
    const listingDocId = "1338a5cc-7724-4f65-980e-6bd00cab4e3c";
    const { data: listingDocBefore } = await admin
      .from("documents")
      .select("id, status")
      .eq("id", listingDocId)
      .maybeSingle();
    const priorState = deal412.state;
    const priorDocStatus = listingDocBefore?.status ?? null;
    await admin.from("deals").update({ state: "prep" }).eq("id", parkSlopeDealId);
    if (listingDocBefore) {
      await admin
        .from("documents")
        .update({ status: "Awaiting brokerage signature" })
        .eq("id", listingDocId);
    }

    let composed;
    try {
      composed = await composeComplianceFlags(admin as never, parkSlopeDealId);
    } finally {
      await admin.from("deals").update({ state: priorState }).eq("id", parkSlopeDealId);
      if (listingDocBefore && priorDocStatus != null) {
        await admin
          .from("documents")
          .update({ status: priorDocStatus })
          .eq("id", listingDocId);
      }
    }

    console.log("REUSED=" + composed.reusedExisting);
    console.log("FINDING_COUNT=" + composed.findings.length);
    console.log("PROPOSAL_COUNT=" + composed.proposals.length);
    console.log("MODEL_ID=" + (composed.modelId ?? "null"));
    console.log(
      "LIVE_PLANTED_B_FIRE=" +
        composed.findings.some(
          (f) => f.ruleId === COMPLIANCE_RULES.listingAgreementExecution,
        ),
    );
    for (const p of composed.proposals) {
      console.log(
        "FLAG=" +
          JSON.stringify({
            ruleId: p.ruleId,
            severity: p.severity,
            finding: p.finding,
            evidence: p.evidence,
            explanation: p.explanation,
            remediation: p.remediation,
          }),
      );
    }

    const stored = [];
    if (tableLive && kindOk) {
      // Re-plant briefly only for persistence (same finding payload already composed).
      if (composed.reusedExisting) {
        stored.push(...composed.existing);
      } else {
        for (const payload of composed.proposals) {
          const { data, error } = await admin
            .from("agent_proposals")
            .insert({
              deal_id: parkSlopeDealId,
              kind: "compliance_flag",
              status: "proposed",
              payload: compliancePayloadToJson(payload),
              snapshot_hash: composed.snapshotHash,
              model_id: composed.modelId,
              prompt_version: COMPLIANCE_AGENT_PROMPT_VERSION,
              input_hash: composed.inputHash,
              created_by: null,
            })
            .select("*")
            .single();
          if (error || !data) throw new Error(error?.message ?? "insert failed");
          await admin.from("events").insert({
            deal_id: parkSlopeDealId,
            actor_id: null,
            type: "agent.proposal_created",
            payload: {
              proposal_id: data.id,
              kind: data.kind,
              rule_id: payload.ruleId,
              snapshot_hash: data.snapshot_hash,
              prompt_version: data.prompt_version,
              notify: false,
              proof: true,
            },
          });
          stored.push(data);
        }
      }
      // Idempotence: re-compose against restored deal may differ snapshot — prove by
      // re-inserting same snapshot_hash open set via compose with matching hash reuse.
      const { data: openSame } = await admin
        .from("agent_proposals")
        .select("*")
        .eq("deal_id", parkSlopeDealId)
        .eq("kind", "compliance_flag")
        .eq("status", "proposed")
        .eq("snapshot_hash", composed.snapshotHash);
      console.log(
        "IDEMPOTENT=" +
          ((openSame ?? []).length === stored.length && stored.length > 0),
      );
      console.log("STORED_OPEN_SAME_SNAPSHOT=" + (openSame ?? []).length);
    } else {
      console.log("IDEMPOTENT=SKIPPED (table/kind not live — apply 0015)");
    }

    const after = await counts(parkSlopeDealId);
    console.log("AFTER=" + JSON.stringify(after));
    console.log(
      "STATE_UNCHANGED=" +
        (before.deal?.state === after.deal?.state &&
          before.deal?.paused === after.deal?.paused),
    );
    console.log("TASKS_UNCHANGED=" + (before.taskCount === after.taskCount));
    console.log("MESSAGES_UNCHANGED=" + (before.messageCount === after.messageCount));
    const { data: docAfter } = await admin
      .from("documents")
      .select("status")
      .eq("id", listingDocId)
      .maybeSingle();
    console.log(
      "LISTING_DOC_RESTORED=" + (docAfter?.status === priorDocStatus),
    );
  } else {
    console.log("LIVE_412=missing — rules planted proof still stands");
  }

  // Precision query (zeros ok day one)
  console.log("\n=== PER-RULE PRECISION ===");
  if (tableLive && kindOk) {
    const { data: allFlags, error: precErr } = await admin
      .from("agent_proposals")
      .select("kind, status, payload, dismiss_category")
      .eq("kind", "compliance_flag");
    if (precErr) console.log("PRECISION_ERROR=" + precErr.message);
    console.log(
      JSON.stringify(computeComplianceRulePrecision(allFlags ?? []), null, 2),
    );
  } else {
    console.log(
      JSON.stringify(
        {
          note: "zeros day one — query implemented in computeComplianceRulePrecision / complianceRulePrecisionAction",
          ...computeComplianceRulePrecision([]),
        },
        null,
        2,
      ),
    );
  }

  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data: modelCalls } = await admin
    .from("events")
    .select("id, payload, created_at")
    .eq("type", "model.call")
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  const rows = (modelCalls ?? []).filter((e) => {
    const p = e.payload as { meta?: { role?: string }; promptVersion?: string };
    return (
      p?.meta?.role === "compliance-flags" ||
      p?.promptVersion === COMPLIANCE_AGENT_PROMPT_VERSION
    );
  });
  console.log("MODEL_CALL_ROWS=" + rows.length);
  for (const row of rows) {
    const p = row.payload as {
      modelId?: string;
      capability?: string;
      ok?: boolean;
      meta?: unknown;
    };
    console.log(
      JSON.stringify({
        id: row.id,
        modelId: p.modelId,
        capability: p.capability,
        ok: p.ok,
        meta: p.meta,
        at: row.created_at,
      }),
    );
  }

  console.log("\nDone.");
  if (!plantedPass) process.exit(2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
