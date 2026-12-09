/**
 * Shadow proof for Deal Coordinator Agent.
 * Mutates only agent_proposals + events when 0014 is live.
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
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const probe = await admin.from("agent_proposals").select("id").limit(1);
  const tableLive = !probe.error;
  console.log(tableLive ? "TABLE_LIVE=true" : "TABLE_LIVE=false");
  if (probe.error) {
    console.log("TABLE_ERROR=" + probe.error.message);
    console.log("Apply supabase/migrations/0014_agent_proposals.sql then re-run for persistence/idempotence.");
  }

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
        .select("id, state")
        .in("listing_id", listingIds);
      if (deals?.[0]?.id) return deals[0].id;
    }
    return null;
  }

  const parkSlopeDealId =
    (await dealIdForAddress("%412 2nd Street%")) ?? stableUuid("deal:412");
  console.log("PARK_SLOPE_DEAL_ID=" + parkSlopeDealId);
  const { data: deal412 } = await admin
    .from("deals")
    .select("id, state, listing_id, paused")
    .eq("id", parkSlopeDealId)
    .maybeSingle();
  console.log("DEAL_412=" + JSON.stringify(deal412));
  if (!deal412) {
    console.error("Park Slope 412 2nd Street deal not found.");
    process.exit(3);
  }

  const ppwDealId =
    (await dealIdForAddress("%88 Prospect Park West%")) ??
    (await dealIdForAddress("%Prospect Park West%"));
  console.log("PPW_DEAL_ID=" + (ppwDealId ?? "null"));
  if (!ppwDealId) {
    console.log("PPW_NOTE=No live deal for Prospect Park West.");
  }

  const {
    composeDealCoordinatorProposals,
    DEAL_COORDINATOR_PROMPT_VERSION,
    proposalToJson,
  } = await import("../src/lib/services/deal-coordinator");

  async function counts(dealId: string) {
    const [{ data: deal }, { count: tasks }, { count: messages }] = await Promise.all([
      admin.from("deals").select("id, state, paused").eq("id", dealId).single(),
      admin.from("tasks").select("id", { count: "exact", head: true }).eq("deal_id", dealId),
      admin.from("messages").select("id", { count: "exact", head: true }).eq("deal_id", dealId),
    ]);
    return { deal, taskCount: tasks ?? 0, messageCount: messages ?? 0 };
  }

  async function runDeal(dealId: string) {
    const before = await counts(dealId);
    console.log(`\n=== DEAL ${dealId} BEFORE ===`);
    console.log(JSON.stringify(before));

    const composed = await composeDealCoordinatorProposals(admin as never, dealId);
    console.log("FACTS=" + JSON.stringify(composed.facts, null, 2));
    console.log("REUSED=" + composed.reusedExisting);
    console.log("PROPOSAL_COUNT=" + composed.proposals.length);
    console.log("MODEL_ID=" + (composed.modelId ?? "null"));

    const stored = [];
    if (tableLive) {
      if (composed.reusedExisting) {
        for (const row of composed.existing) {
          stored.push(row);
          console.log("PROPOSAL=" + JSON.stringify(row, null, 2));
        }
      } else {
        for (const proposal of composed.proposals) {
          const { data, error } = await admin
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
              created_by: null,
            })
            .select("*")
            .single();
          if (error || !data) throw new Error(error?.message ?? "insert failed");
          await admin.from("events").insert({
            deal_id: dealId,
            actor_id: null,
            type: "agent.proposal_created",
            payload: {
              proposal_id: data.id,
              kind: data.kind,
              snapshot_hash: data.snapshot_hash,
              prompt_version: data.prompt_version,
              notify: false,
              proof: true,
            },
          });
          stored.push(data);
          console.log("PROPOSAL=" + JSON.stringify(data, null, 2));
        }
      }
      const second = await composeDealCoordinatorProposals(admin as never, dealId);
      console.log("SECOND_REUSED=" + second.reusedExisting);
      console.log("SECOND_EXISTING_COUNT=" + second.existing.length);
      console.log(
        "IDEMPOTENT=" +
          (second.reusedExisting && second.existing.length === stored.length),
      );
    } else {
      for (const proposal of composed.proposals) {
        console.log(
          "PROPOSAL=" +
            JSON.stringify(
              {
                kind: proposal.kind,
                payload: proposal.payload,
                snapshot_hash: composed.facts.snapshotHash,
                prompt_version: DEAL_COORDINATOR_PROMPT_VERSION,
                model_id: composed.modelId,
                input_hash: composed.inputHash,
              },
              null,
              2,
            ),
        );
      }
      console.log("IDEMPOTENT=SKIPPED (table not live)");
    }

    const after = await counts(dealId);
    console.log("AFTER=" + JSON.stringify(after));
    console.log(
      "STATE_UNCHANGED=" +
        (before.deal?.state === after.deal?.state &&
          before.deal?.paused === after.deal?.paused),
    );
    console.log("TASKS_UNCHANGED=" + (before.taskCount === after.taskCount));
    console.log("MESSAGES_UNCHANGED=" + (before.messageCount === after.messageCount));
  }

  await runDeal(parkSlopeDealId);
  if (ppwDealId) await runDeal(ppwDealId);

  if (tableLive) {
    const { data: all } = await admin.from("agent_proposals").select("kind, status");
    console.log("\n=== ACCEPTANCE RATE PER KIND ===");
    for (const kind of ["task", "comms_draft", "risk_flag"] as const) {
      const rows = (all ?? []).filter((r) => r.kind === kind);
      const accepted = rows.filter((r) => r.status === "accepted").length;
      const edited = rows.filter((r) => r.status === "edited").length;
      const dismissed = rows.filter((r) => r.status === "dismissed").length;
      const proposed = rows.filter((r) => r.status === "proposed").length;
      const decided = accepted + edited + dismissed;
      console.log(
        JSON.stringify({
          kind,
          proposed,
          accepted,
          edited,
          dismissed,
          acceptanceRate: decided > 0 ? (accepted + edited) / decided : null,
        }),
      );
    }
  } else {
    console.log("\n=== ACCEPTANCE RATE PER KIND ===");
    for (const kind of ["task", "comms_draft", "risk_flag"]) {
      console.log(
        JSON.stringify({
          kind,
          proposed: 0,
          accepted: 0,
          edited: 0,
          dismissed: 0,
          acceptanceRate: null,
          note: "pending 0014",
        }),
      );
    }
  }

  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: modelCalls } = await admin
    .from("events")
    .select("id, payload, created_at")
    .eq("type", "model.call")
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  const rows = (modelCalls ?? []).filter((e) => {
    const p = e.payload as { meta?: { role?: string }; promptVersion?: string };
    return (
      p?.meta?.role === "deal-coordinator" ||
      p?.promptVersion === DEAL_COORDINATOR_PROMPT_VERSION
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
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
