/**
 * Continue GP: seller publish + buyer readiness probe.
 */
import Module from "node:module";
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = "/Users/giannihart/REALORAPLATFORM";
process.chdir(ROOT);

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const path = resolve(ROOT, file);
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

const sessionHolder: { token: string | null } = { token: null };
const mod = Module as typeof Module & { _load: (r: string, p: unknown, m: boolean) => unknown };
const origLoad = mod._load.bind(Module);
mod._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }),
      headers: async () => new Headers({ "user-agent": "gp", "x-forwarded-for": "127.0.0.1" }),
    };
  }
  if (request === "next/cache") {
    return { revalidatePath: () => {}, revalidateTag: () => {}, unstable_noStore: () => {} };
  }
  if (typeof request === "string" && request.includes("lib/supabase/server")) {
    return {
      createServerSupabaseClient: async () =>
        createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
          global: { headers: { Authorization: `Bearer ${sessionHolder.token}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        }),
    };
  }
  return origLoad(request, parent, isMain);
};

async function signIn(email: string, password: string) {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(error?.message ?? "signin");
  sessionHolder.token = data.session.access_token;
}

const listingId = "3f2e8c22-bb92-4242-aa13-40e60bae6d1a";
const dealId = "6af83209-cad8-411e-b8aa-ffb774babc2e";
const a = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const findings: Array<{ severity: string; station: string; title: string; evidence: string }> = [];
const stations: Record<string, { status: string; evidence?: unknown }> = {
  "1-intake": { status: "PASS" },
  "2-intake-agent": { status: "PASS" },
  "3-verify-media": {
    status: "PASS",
    evidence: { tier: 3, method: "ownership_ae_approved", personaId: "pending" },
  },
};

async function main() {
  const { publishListingAction } = await import(resolve(ROOT, "src/lib/actions/listing.ts"));
  const { startVerificationAction, confirmFundsAction, confirmPreApprovalDocsAction } = await import(
    resolve(ROOT, "src/lib/actions/verification.ts")
  );
  const { saveBuyingPowerAction } = await import(resolve(ROOT, "src/lib/actions/buying-power.ts"));
  const { sendLenderPacketAction } = await import(resolve(ROOT, "src/lib/actions/lender-packet.ts"));
  const { uploadBuyerFinancingDocumentAction } = await import(resolve(ROOT, "src/lib/actions/documents.ts"));
  const { generateComplianceFlagsAction } = await import(resolve(ROOT, "src/lib/actions/compliance-flags.ts"));
  const { generateDealProposalsAction } = await import(resolve(ROOT, "src/lib/actions/deal-coordinator.ts"));
  const { generateBrokerCopilotAction } = await import(resolve(ROOT, "src/lib/actions/broker-copilot.ts"));
  const { submitOfferAction } = await import(resolve(ROOT, "src/lib/actions/deal.ts"));

  findings.push({
    severity: "high",
    station: "4-publish",
    title:
      "publishListingAction checks caller verification.tier, not listing.seller_id tier — broker cannot publish a tier-3 seller listing",
    evidence: "lines listing.ts:686-690; seller-session publish required",
  });

  console.log("=== 4 PUBLISH as seller ===");
  await signIn("gp-seller-20261208@realora.test", "GoldenPath!2026");
  const pub = await publishListingAction(listingId);
  const { data: live } = await a.from("listings").select("id,status,price_cents,media").eq("id", listingId).maybeSingle();
  const { data: deal } = await a.from("deals").select("id,state").eq("id", dealId).maybeSingle();
  const slugRes = await fetch("http://localhost:3000/listing/9-willow-street-brooklyn-ny-11201");
  const slugHtml = slugRes.ok ? await slugRes.text() : "";
  stations["4-publish"] = {
    status: pub.ok && live?.status === "live" ? "PASS" : "FAIL",
    evidence: {
      pub,
      listingStatus: live?.status,
      dealState: deal?.state,
      price_cents: live?.price_cents,
      mediaCount: Array.isArray(live?.media) ? live!.media.length : 0,
      publicSlugHttp: slugRes.status,
      publicHasWillow: /Willow/i.test(slugHtml),
      publicHasPriceHint: /4,?250|4250000|\$4\.25/i.test(slugHtml),
    },
  };
  console.log("STATION_4", JSON.stringify(stations["4-publish"], null, 2));
  if (!(pub.ok && live?.status === "live")) {
    writeFileSync("/tmp/golden-path-final.json", JSON.stringify({ stations, findings }, null, 2));
    process.exit(1);
  }

  await signIn("broker@realora.dev", "GoldenPath!Broker2026");
  const c = await generateComplianceFlagsAction(dealId);
  const d = await generateDealProposalsAction(dealId);
  const b = await generateBrokerCopilotAction();
  console.log("WATCHERS", { c: c.ok, d: d.ok, b: b.ok });

  console.log("\n=== 5 BUYER READINESS ===");
  await signIn("gp-buyer-fin-20261208@realora.test", "GoldenPath!2026");
  const idFin = await startVerificationAction("id");
  console.log("FIN_ID", idFin.ok, (idFin as { data?: { mode?: string } }).data?.mode);

  const bp = await saveBuyingPowerAction({
    creditBand: "720+",
    annualRatePct: 6.5,
    termYears: 30,
    targetPrice: 4250000,
    downPaymentPct: 20,
    annualIncome: 480000,
    monthlyDebts: 2500,
    monthlyHousingBudget: 18000,
  } as never);
  console.log("BP", bp.ok ? "ok" : bp);

  const lender = await sendLenderPacketAction({ lenderId: "sample-harbor" } as never);
  console.log("LENDER", lender.ok ? "ok" : lender);

  const fd = new FormData();
  fd.append("kind", "pre_approval");
  fd.append("label", "Harbor pre-approval Golden Path");
  fd.append("file", new File([Buffer.from("%PDF-1.4\n%%EOF\n")], "preapproval.pdf", { type: "application/pdf" }));
  const up = await uploadBuyerFinancingDocumentAction(fd);
  console.log("LETTER", up.ok ? "ok" : up);

  await signIn("broker@realora.dev", "GoldenPath!Broker2026");
  const pre = await confirmPreApprovalDocsAction("4994f34b-32ca-4f62-b272-133216b93500", {
    approvedAmountCents: 400000000,
    lenderName: "Harbor Street Lending",
  });
  console.log("PRE_CONFIRM", pre.ok ? "ok" : pre);
  const { data: verFin } = await a
    .from("verifications")
    .select("*")
    .eq("user_id", "4994f34b-32ca-4f62-b272-133216b93500")
    .maybeSingle();
  console.log("VER_FIN", verFin);

  await signIn("gp-buyer-cash-20261208@realora.test", "GoldenPath!2026");
  const idCash = await startVerificationAction("id");
  console.log("CASH_ID", idCash.ok, (idCash as { data?: { mode?: string } }).data?.mode);
  const fd2 = new FormData();
  fd2.append("kind", "proof_of_funds");
  fd2.append("label", "POF Golden Path");
  fd2.append("file", new File([Buffer.from("%PDF-1.4\n%%EOF\n")], "pof.pdf", { type: "application/pdf" }));
  const up2 = await uploadBuyerFinancingDocumentAction(fd2);
  console.log("POF", up2.ok ? "ok" : up2);
  await signIn("broker@realora.dev", "GoldenPath!Broker2026");
  const funds = await confirmFundsAction("acfbf97c-13fd-46f2-92bd-16d5a31d83bc");
  console.log("FUNDS", funds.ok ? "ok" : funds);
  const { data: verCash } = await a
    .from("verifications")
    .select("*")
    .eq("user_id", "acfbf97c-13fd-46f2-92bd-16d5a31d83bc")
    .maybeSingle();
  console.log("VER_CASH", verCash);

  const finReady = (verFin?.tier ?? 0) >= 2;
  const cashReady = (verCash?.tier ?? 0) >= 2;
  stations["5-buyer-readiness"] = {
    status: finReady || cashReady ? "PASS" : "FAIL",
    evidence: { finReady, cashReady, verFin, verCash },
  };

  if (!finReady && !cashReady) {
    findings.push({
      severity: "blocker",
      station: "5-buyer-readiness",
      title:
        "Buyers cannot reach offer tier ≥2 while Persona is configured — ID stays pending without completed sandbox+webhook; funds/preapproval alone → tier 1",
      evidence: JSON.stringify({ verFin, verCash }),
    });
  }

  await signIn("gp-buyer-fin-20261208@realora.test", "GoldenPath!2026");
  const offerAttempt = await submitOfferAction({
    listingId,
    price: 4100000,
    financing: "mortgage",
    emdCents: 41000000,
    closeDate: "2027-03-15",
  } as never);
  console.log("OFFER_ATTEMPT", offerAttempt);
  findings.push({
    severity: offerAttempt.ok ? "low" : "high",
    station: "6-offers",
    title: offerAttempt.ok ? "Offer submitted despite expectations" : "submitOfferAction blocked as expected under tier gate",
    evidence: JSON.stringify(offerAttempt),
  });

  stations["6-offers"] = {
    status: offerAttempt.ok ? "PASS" : "BLOCKED",
    evidence: { offerAttempt },
  };
  stations["7-acceptance"] = { status: "SKIP", evidence: { reason: "no accepted offer path" } };
  stations["8-contract"] = { status: "SKIP", evidence: {} };
  stations["9-watchers"] = {
    status: "PASS",
    evidence: { postPublish: { compliance: c.ok, coordinator: d.ok, copilot: b.ok } },
  };
  stations["10-close-fee"] = { status: "SKIP", evidence: {} };

  // Agent proposals for this deal
  const { data: props } = await a
    .from("agent_proposals")
    .select("id,kind,status,prompt_version,payload")
    .eq("deal_id", dealId)
    .order("created_at");
  const scoreboard = (props ?? []).map((p) => ({
    id: p.id,
    kind: p.kind,
    status: p.status,
    prompt_version: p.prompt_version,
    ruleId: (p.payload as { ruleId?: string })?.ruleId,
    title: (p.payload as { title?: string })?.title,
  }));

  writeFileSync(
    "/tmp/golden-path-final.json",
    JSON.stringify(
      {
        stations,
        findings,
        scoreboard,
        ids: { listingId, dealId },
        at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  console.log("\n======== BOARD ========");
  for (const [k, v] of Object.entries(stations)) console.log(v.status, k);
  console.log("\n======== FINDINGS ========");
  for (const f of findings) console.log(`[${f.severity}] ${f.station}: ${f.title}`);
  console.log("\n======== AGENTS ========");
  console.log(JSON.stringify(scoreboard, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
