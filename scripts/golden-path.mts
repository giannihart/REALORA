/**
 * Golden Path driver — Dec 8, 2026
 * Real auth sessions → platform server actions. No forced deal-state writes.
 */
import Module from "node:module";
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = "/Users/giannihart/REALORAPLATFORM";
process.chdir(ROOT);

type Finding = {
  severity: "blocker" | "high" | "medium" | "low" | "cosmetic";
  station: string;
  title: string;
  evidence: string;
};

const findings: Finding[] = [];
const stations: Record<string, { status: string; evidence: Record<string, unknown> }> = {};
const agentScoreboard: Record<string, unknown>[] = [];

function find(f: Finding) {
  findings.push(f);
  console.log(`FINDING[${f.severity}] ${f.station}: ${f.title} — ${f.evidence}`);
}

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

const sessionHolder: { token: string | null } = { token: null };

const mod = Module as typeof Module & {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const origLoad = mod._load.bind(Module);
mod._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => undefined }),
      headers: async () =>
        new Headers({
          "user-agent": "golden-path/2026-12-08",
          "x-forwarded-for": "127.0.0.1",
        }),
    };
  }
  if (request === "next/cache") {
    return {
      revalidatePath: () => undefined,
      revalidateTag: () => undefined,
      unstable_noStore: () => undefined,
    };
  }
  if (
    typeof request === "string" &&
    (request.includes("lib/supabase/server") || request.endsWith("/supabase/server"))
  ) {
    return {
      createServerSupabaseClient: async () => {
        if (!sessionHolder.token) throw new Error("golden-path: no session token");
        return createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          {
            global: { headers: { Authorization: `Bearer ${sessionHolder.token}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          },
        );
      },
    };
  }
  return origLoad(request, parent, isMain);
};

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC";

const S = {
  label: "Golden Path Dec 8 2026 — 9 Willow Street",
  address: "9 Willow Street, Brooklyn, NY 11201",
  neighborhood: "Brooklyn Heights",
  city: "Brooklyn",
  borough: "Brooklyn",
  zip: "11201",
  bbl: "3002100002",
  price: 4_250_000,
  seller: { email: "gp-seller-20261208@realora.test", password: "GoldenPath!2026", id: "3d81667f-0068-4394-80f1-b7c7515e02fd" },
  buyerFin: { email: "gp-buyer-fin-20261208@realora.test", password: "GoldenPath!2026", id: "4994f34b-32ca-4f62-b272-133216b93500" },
  buyerCash: { email: "gp-buyer-cash-20261208@realora.test", password: "GoldenPath!2026", id: "acfbf97c-13fd-46f2-92bd-16d5a31d83bc" },
  broker: { email: "broker@realora.dev", password: "GoldenPath!Broker2026", id: "0350b7b9-e7f5-4525-927c-f24d92fc8377" },
};

async function signIn(email: string, password: string) {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`signIn ${email}: ${error?.message}`);
  sessionHolder.token = data.session.access_token;
  return data.user!;
}

function admin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

function persist() {
  writeFileSync(
    "/tmp/golden-path-state.json",
    JSON.stringify({ stations, findings, agentScoreboard, at: new Date().toISOString() }, null, 2),
  );
}

async function main() {
  loadEnv();
  console.log("=== GOLDEN PATH ===", S.label);

  const a = admin();

  // imports after mocks
  const { lookupPublicAcris } = await import(resolve(ROOT, "src/lib/services/acris.ts"));
  const { createListingAction, updateListingAction, publishListingAction, uploadListingMediaAction } =
    await import(resolve(ROOT, "src/lib/actions/listing.ts"));
  const {
    startListingAgreementAction,
    executeNativeSignatureAction,
    startListingAgreementCountersignAction,
  } = await import(resolve(ROOT, "src/lib/actions/documents.ts"));
  const { generateIntakeTriageAction, acceptIntakeProposalAction } = await import(
    resolve(ROOT, "src/lib/actions/intake-agent.ts")
  );
  const { generateComplianceFlagsAction } = await import(
    resolve(ROOT, "src/lib/actions/compliance-flags.ts")
  );
  const { generateDealProposalsAction, acceptDealProposalAction } = await import(
    resolve(ROOT, "src/lib/actions/deal-coordinator.ts")
  );
  const { generateBrokerCopilotAction } = await import(
    resolve(ROOT, "src/lib/actions/broker-copilot.ts")
  );
  const { startVerificationAction, confirmFundsAction, confirmPreApprovalDocsAction } =
    await import(resolve(ROOT, "src/lib/actions/verification.ts"));
  const { saveBuyingPowerAction } = await import(resolve(ROOT, "src/lib/actions/buying-power.ts"));
  const { sendLenderPacketAction } = await import(resolve(ROOT, "src/lib/actions/lender-packet.ts"));
  const { submitOfferAction, acceptOfferAction, markClosedAction, beginDiligenceAction, advanceClearToCloseAction } =
    await import(resolve(ROOT, "src/lib/actions/deal.ts"));
  const { disburseFeeAction } = await import(resolve(ROOT, "src/lib/actions/vendor.ts"));
  const { generateOfferAnalysisAction, acceptOfferAnalysisAction } = await import(
    resolve(ROOT, "src/lib/actions/offer-analyst.ts")
  );
  const { uploadBuyerFinancingDocumentAction, extractContractAction, confirmExtractionAction, uploadDealDocumentAction } =
    await import(resolve(ROOT, "src/lib/actions/documents.ts"));

  let listingId = "";
  let dealId = "";
  let agreementDocId = "";
  let propertyId = "";

  // ═══ STATION 1: Intake ═══
  console.log("\n=== 1 INTAKE ===");
  try {
    let acris = await lookupPublicAcris(S.address, { bbl: S.bbl, borough: S.borough });
    console.log("ACRIS", acris.status, acris.diagnostics?.reason);
    if (acris.status !== "match") {
      find({
        severity: "high",
        station: "1-intake",
        title: "ACRIS non-match (Socrata flaky); retry once",
        evidence: JSON.stringify(acris.diagnostics),
      });
      acris = await lookupPublicAcris(S.address, { bbl: S.bbl, borough: S.borough });
      console.log("ACRIS_RETRY", acris.status, acris.diagnostics?.reason);
    }
    if (acris.status !== "match") {
      find({
        severity: "blocker",
        station: "1-intake",
        title: "ACRIS unavailable — cannot satisfy 'ACRIS lookup fires' with match",
        evidence: JSON.stringify(acris),
      });
      // Platform allows manual; continue without record (legitimate path)
    }

    await signIn(S.seller.email, S.seller.password);
    const matched = acris.status === "match" ? acris.record : null;
    const created = await createListingAction({
      address: S.address,
      neighborhood: S.neighborhood,
      city: S.city,
      state: "NY",
      zip: S.zip,
      borough: S.borough,
      price: 0,
      buyerAgentOffered: true,
      type: "Townhouse",
      beds: 4,
      baths: 3.5,
      sqft: 3400,
      yearBuilt: 1899,
      description: "Golden Path Dec 8 2026 labelled test — 9 Willow Street",
      lat: null,
      lng: null,
      record: matched
        ? {
            bbl: matched.bbl,
            normalizedAddress: matched.address,
            lat: 0,
            lng: 0,
            borough: matched.borough,
            block: matched.block,
            lot: matched.lot,
            propertyType: matched.propertyType,
            ownersOfRecord: matched.owners,
            lastSale: null,
            lastDeed: matched.lastDeed,
            documentCount: 1,
            openViolations: null,
          }
        : null,
    });
    if (!created.ok) {
      stations["1-intake"] = { status: "FAIL", evidence: { created } };
      find({ severity: "blocker", station: "1-intake", title: "createListingAction failed", evidence: JSON.stringify(created) });
      throw new Error("createListing failed");
    }

    // Resolve uuid listing (action may return slug)
    const { data: sellerListings } = await a
      .from("listings")
      .select("id,status,property_id,seller_id,price_cents,created_at")
      .eq("seller_id", S.seller.id)
      .order("created_at", { ascending: false })
      .limit(3);
    const listing = sellerListings?.[0];
    if (!listing) throw new Error("no listing row for seller");
    listingId = listing.id;
    propertyId = listing.property_id!;
    const { data: deal } = await a.from("deals").select("*").eq("listing_id", listingId).maybeSingle();
    if (!deal) throw new Error("no deal for listing");
    dealId = deal.id;
    console.log("CREATED", { listingId, dealId, state: deal.state, status: listing.status, returnedId: created.data.listingId });

    const start = await startListingAgreementAction(listingId);
    if (!start.ok) {
      find({ severity: "blocker", station: "1-intake", title: "startListingAgreementAction failed", evidence: JSON.stringify(start) });
      throw new Error("agreement start failed");
    }
    agreementDocId = start.data.documentId;
    console.log("AGREEMENT_START", start.data);

    const sellerSign = await executeNativeSignatureAction({
      documentId: agreementDocId,
      roleKey: "seller",
      method: "draw",
      pngDataUrl: PNG,
    });
    if (!sellerSign.ok) {
      find({ severity: "blocker", station: "1-intake", title: "seller sign failed", evidence: JSON.stringify(sellerSign) });
      throw new Error("seller sign failed");
    }
    console.log("SELLER_SIGNED", sellerSign.data.status);

    await signIn(S.broker.email, S.broker.password);
    const cs = await startListingAgreementCountersignAction(agreementDocId);
    if (!cs.ok) {
      find({ severity: "high", station: "1-intake", title: "countersign session failed", evidence: JSON.stringify(cs) });
    }
    const brokerSign = await executeNativeSignatureAction({
      documentId: cs.ok ? cs.data.documentId : agreementDocId,
      roleKey: "brokerage",
      method: "draw",
      pngDataUrl: PNG,
    });
    if (!brokerSign.ok) {
      find({ severity: "blocker", station: "1-intake", title: "broker countersign failed", evidence: JSON.stringify(brokerSign) });
      throw new Error("broker sign failed");
    }
    console.log("BROKER_SIGNED", brokerSign.data.status);

    await signIn(S.seller.email, S.seller.password);
    const media = await updateListingAction(listingId, { mediaDate: "2026-12-15" });
    if (!media.ok) {
      find({ severity: "high", station: "1-intake", title: "media schedule failed", evidence: JSON.stringify(media) });
    }

    const { data: doc } = await a.from("documents").select("id,name,status").eq("id", agreementDocId).maybeSingle();
    const { data: deal2 } = await a.from("deals").select("id,state").eq("id", dealId).maybeSingle();
    const { data: prop } = await a.from("properties").select("id,bbl,address_line").eq("id", propertyId).maybeSingle();
    const agreementOk = /fully executed|completed|fully_executed/i.test(doc?.status ?? "");
    stations["1-intake"] = {
      status: agreementOk ? "PASS" : "FAIL",
      evidence: {
        listingId,
        dealId,
        dealState: deal2?.state,
        agreementDocId,
        agreementStatus: doc?.status,
        propertyId,
        bbl: prop?.bbl,
        acrisStatus: acris.status,
        acrisOwners: matched?.owners ?? [],
        mediaOk: media.ok,
      },
    };
    console.log("STATION_1", stations["1-intake"]);
    if (!agreementOk) throw new Error(`agreement status=${doc?.status}`);
  } catch (e) {
    stations["1-intake"] ??= { status: "FAIL", evidence: { error: String(e) } };
    persist();
    console.error("STOP at station 1:", e);
    printSummary();
    process.exit(1);
  }

  // ═══ STATION 2: Intake Agent ═══
  console.log("\n=== 2 INTAKE AGENT ===");
  try {
    await signIn(S.broker.email, S.broker.password);
    const gen = await generateIntakeTriageAction(dealId);
    if (!gen.ok) {
      find({ severity: "high", station: "2-intake-agent", title: "generateIntakeTriageAction failed", evidence: JSON.stringify(gen) });
      stations["2-intake-agent"] = { status: "FAIL", evidence: { gen } };
    } else {
      console.log("INTAKE_GEN", {
        count: gen.data.proposals.length,
        reused: gen.data.reusedExisting,
        kinds: gen.data.proposals.map((p) => p.kind),
      });
      const accepted: string[] = [];
      const dismissed: string[] = [];
      for (const p of gen.data.proposals) {
        // Accept summaries + chase tasks a real AE would take; skip nothing unless empty
        const acc = await acceptIntakeProposalAction(p.id);
        agentScoreboard.push({
          agent: "intake",
          proposalId: p.id,
          kind: p.kind,
          decision: acc.ok ? "accepted" : "accept_failed",
          error: acc.ok ? null : acc,
        });
        if (acc.ok) accepted.push(p.id);
        else {
          find({
            severity: "medium",
            station: "2-intake-agent",
            title: `accept failed for ${p.kind}`,
            evidence: JSON.stringify(acc),
          });
          dismissed.push(p.id);
        }
      }
      stations["2-intake-agent"] = {
        status: accepted.length > 0 ? "PASS" : "FAIL",
        evidence: { accepted, failed: dismissed, reused: gen.data.reusedExisting },
      };
    }
    console.log("STATION_2", stations["2-intake-agent"]);
  } catch (e) {
    stations["2-intake-agent"] = { status: "FAIL", evidence: { error: String(e) } };
    find({ severity: "high", station: "2-intake-agent", title: "threw", evidence: String(e) });
  }

  await runWatchers("post-intake", dealId, {
    generateComplianceFlagsAction,
    generateDealProposalsAction,
    generateBrokerCopilotAction,
  });

  // ═══ STATION 3: Verification + media ═══
  console.log("\n=== 3 VERIFICATION + MEDIA ===");
  try {
    await signIn(S.seller.email, S.seller.password);
    // ID verify via Persona sandbox path
    const idRes = await startVerificationAction("id");
    console.log("VERIFY_ID", idRes);
    if (!idRes.ok) {
      find({
        severity: "high",
        station: "3-verify-media",
        title: "startVerificationAction(id) failed",
        evidence: JSON.stringify(idRes),
      });
    } else if ((idRes.data as { url?: string })?.url || (idRes.data as { inquiryId?: string })) {
      find({
        severity: "medium",
        station: "3-verify-media",
        title: "Persona sandbox returned inquiry URL — interactive Persona not completed in this driver",
        evidence: JSON.stringify(idRes.data),
      });
    }

    const ownRes = await startVerificationAction("ownership");
    console.log("VERIFY_OWNERSHIP", ownRes);
    if (!ownRes.ok) {
      find({
        severity: "high",
        station: "3-verify-media",
        title: "startVerificationAction(ownership) failed",
        evidence: JSON.stringify(ownRes),
      });
    }

    const { data: ver } = await a
      .from("verifications")
      .select("*")
      .eq("user_id", S.seller.id)
      .maybeSingle();
    console.log("SELLER_TIER", ver?.tier, ver);

    // Upload photo via platform action (broker listing production path)
    await signIn(S.broker.email, S.broker.password);
    // Minimal real JPEG bytes
    const jpeg = Buffer.from(
      "/9j/4AAQSkZJRgABAQAAAQABAAD/2wAAAAgJCggHBgoJCAkLCwoMDxkRDw4PDxoTHxMaGVxpZjAwMCZYVF5ddG9hZXRmeXpqeXh5Zm1gY2JhZ2NmZnJtdG1mY2H/2wBDAQoLCw4NDhwQEBw7JCMqOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGfAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//Z",
      "base64",
    );
    // uploadListingMediaAction likely expects FormData-like — inspect signature
    let mediaUpload: unknown = null;
    {
      const fd = new FormData();
      fd.append("files", new File([jpeg], "gp-willow-front.jpg", { type: "image/jpeg" }));
      mediaUpload = await uploadListingMediaAction(listingId, fd);
      if (!(mediaUpload as { ok?: boolean }).ok) {
        find({
          severity: "blocker",
          station: "3-verify-media",
          title: "uploadListingMediaAction failed",
          evidence: JSON.stringify(mediaUpload),
        });
      }
    }
    console.log("MEDIA_UPLOAD", mediaUpload);

    const { data: listingMedia } = await a.from("listings").select("id,media,price_cents,status").eq("id", listingId).maybeSingle();
    const photoCount = Array.isArray(listingMedia?.media) ? listingMedia!.media.length : 0;

    // Set price through updateListingAction (required for publish)
    await signIn(S.broker.email, S.broker.password);
    const priced = await updateListingAction(listingId, { price: S.price });
    console.log("PRICE_SET", priced.ok, S.price);

    const { data: ver2 } = await a.from("verifications").select("tier").eq("user_id", S.seller.id).maybeSingle();
    stations["3-verify-media"] = {
      status: photoCount >= 1 && (ver2?.tier ?? 0) >= 3 && priced.ok ? "PASS" : "FAIL",
      evidence: {
        tier: ver2?.tier ?? 0,
        photoCount,
        priceOk: priced.ok,
        idVerify: idRes,
        ownershipVerify: ownRes,
        mediaUpload,
      },
    };
    if ((ver2?.tier ?? 0) < 3) {
      find({
        severity: "blocker",
        station: "3-verify-media",
        title: `Seller verification tier ${ver2?.tier ?? 0} < 3 required for publish`,
        evidence: JSON.stringify(ver2),
      });
    }
    if (photoCount < 1) {
      find({
        severity: "blocker",
        station: "3-verify-media",
        title: "No listing photos after upload attempt",
        evidence: JSON.stringify(listingMedia?.media),
      });
    }
    console.log("STATION_3", stations["3-verify-media"]);
  } catch (e) {
    stations["3-verify-media"] = { status: "FAIL", evidence: { error: String(e) } };
    find({ severity: "blocker", station: "3-verify-media", title: "threw", evidence: String(e) });
  }

  // ═══ STATION 4: Publish ═══
  console.log("\n=== 4 PUBLISH ===");
  try {
    await signIn(S.broker.email, S.broker.password);
    const pub = await publishListingAction(listingId);
    console.log("PUBLISH", pub);
    const { data: live } = await a.from("listings").select("id,status,price_cents,media").eq("id", listingId).maybeSingle();
    const { data: dealLive } = await a.from("deals").select("id,state").eq("id", dealId).maybeSingle();
    const ok = pub.ok && live?.status === "live";
    stations["4-publish"] = {
      status: ok ? "PASS" : "FAIL",
      evidence: {
        pub,
        listingStatus: live?.status,
        dealState: dealLive?.state,
        price_cents: live?.price_cents,
        mediaCount: Array.isArray(live?.media) ? live!.media.length : 0,
      },
    };
    if (!ok) {
      find({
        severity: "blocker",
        station: "4-publish",
        title: "publishListingAction did not yield live listing",
        evidence: JSON.stringify(stations["4-publish"].evidence),
      });
      // Stop if publish failed — later stations meaningless for full journey
      if (!pub.ok) {
        persist();
        printSummary();
        process.exit(1);
      }
    }
    console.log("STATION_4", stations["4-publish"]);
  } catch (e) {
    stations["4-publish"] = { status: "FAIL", evidence: { error: String(e) } };
    find({ severity: "blocker", station: "4-publish", title: "threw", evidence: String(e) });
    persist();
    printSummary();
    process.exit(1);
  }

  await runWatchers("post-publish", dealId, {
    generateComplianceFlagsAction,
    generateDealProposalsAction,
    generateBrokerCopilotAction,
  });

  persist();
  printSummary();
  console.log("\nState:", { listingId, dealId, propertyId, agreementDocId });
  writeFileSync(
    "/tmp/golden-path-ids.json",
    JSON.stringify({ listingId, dealId, propertyId, agreementDocId, stations, findings, agentScoreboard }, null, 2),
  );
}

async function runWatchers(
  label: string,
  dealId: string,
  actions: {
    generateComplianceFlagsAction: (id: string) => Promise<{ ok: boolean; [k: string]: unknown }>;
    generateDealProposalsAction: (id: string) => Promise<{ ok: boolean; [k: string]: unknown }>;
    generateBrokerCopilotAction: () => Promise<{ ok: boolean; [k: string]: unknown }>;
  },
) {
  console.log(`\n--- watchers @ ${label} ---`);
  await signIn(S.broker.email, S.broker.password);
  const compliance = await actions.generateComplianceFlagsAction(dealId);
  const coordinator = await actions.generateDealProposalsAction(dealId);
  const copilot = await actions.generateBrokerCopilotAction();
  const a = admin();
  const { data: props } = await a
    .from("agent_proposals")
    .select("id,kind,status,payload,created_at")
    .or(`deal_id.eq.${dealId},deal_id.is.null`)
    .in("kind", ["compliance_flag", "task_proposal", "comms_draft", "broker_digest"])
    .order("created_at", { ascending: false })
    .limit(30);
  const dealProps = (props ?? []).filter((p) => {
    // include digest always; deal-scoped for others
    return p.kind === "broker_digest" || true;
  });
  agentScoreboard.push({
    agent: "watchers",
    label,
    complianceOk: compliance.ok,
    coordinatorOk: coordinator.ok,
    copilotOk: copilot.ok,
    recent: dealProps.slice(0, 15).map((p) => ({
      id: p.id,
      kind: p.kind,
      status: p.status,
      rule: (p.payload as { ruleId?: string })?.ruleId,
      title: (p.payload as { title?: string })?.title,
    })),
  });
  console.log("WATCHERS", {
    label,
    compliance: compliance.ok,
    coordinator: coordinator.ok,
    copilot: copilot.ok,
    count: dealProps.length,
  });
}

function printSummary() {
  console.log("\n======== STATION BOARD ========");
  for (const [k, v] of Object.entries(stations)) {
    console.log(`${v.status.padEnd(6)} ${k}`, JSON.stringify(v.evidence).slice(0, 200));
  }
  console.log("\n======== FINDINGS ========");
  const order = { blocker: 0, high: 1, medium: 2, low: 3, cosmetic: 4 };
  for (const f of [...findings].sort((a, b) => order[a.severity] - order[b.severity])) {
    console.log(`[${f.severity}] ${f.station}: ${f.title}`);
    console.log("  ", f.evidence.slice(0, 300));
  }
}

main().catch((e) => {
  console.error(e);
  persist();
  printSummary();
  process.exit(1);
});
