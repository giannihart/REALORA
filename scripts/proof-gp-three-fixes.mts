/**
 * Prove the three Golden Path code fixes (Dec 8, 2026).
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
      headers: async () => new Headers({ "user-agent": "proof-gp-fixes", "x-forwarded-for": "127.0.0.1" }),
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
  if (error || !data.session) throw new Error(`signIn ${email}: ${error?.message}`);
  sessionHolder.token = data.session.access_token;
  return data.user!;
}

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const WILLOW = {
  listingId: "3f2e8c22-bb92-4242-aa13-40e60bae6d1a",
  dealId: "6af83209-cad8-411e-b8aa-ffb774babc2e",
  sellerId: "3d81667f-0068-4394-80f1-b7c7515e02fd",
};
const DEAL_412 = "2d78c069-23f7-439c-83cc-a1953948f711";
const BUYER_FIN = {
  email: "gp-buyer-fin-20261208@realora.test",
  password: "GoldenPath!2026",
  id: "4994f34b-32ca-4f62-b272-133216b93500",
};
const BROKER = { email: "broker@realora.dev", password: "GoldenPath!Broker2026" };

const report: Record<string, unknown> = {};

async function main() {
  const a = admin();
  const { uploadBuyerFinancingDocumentAction } = await import(resolve(ROOT, "src/lib/actions/documents.ts"));
  const { publishListingAction } = await import(resolve(ROOT, "src/lib/actions/listing.ts"));
  const { generateDealProposalsAction } = await import(resolve(ROOT, "src/lib/actions/deal-coordinator.ts"));

  // ─── FIX 1 ───
  console.log("\n=== FIX 1: buyer financing upload ===");
  // Pre-seed this buyer's unique prep workspace so the upload path under live
  // NOT NULL(deal_id) only attaches the document — no property insert/update.
  // (Shared "Buyer prep workspace"/10001 was the GP collision; address is now per-user.)
  const prepAddress = `Buyer prep workspace (${BUYER_FIN.id})`;
  const prepSlug = `buyer-prep-${BUYER_FIN.id}`;
  {
    let { data: prepProp } = await a
      .from("properties")
      .select("id,address_line,zip,created_at,acris_payload")
      .eq("address_line", prepAddress)
      .maybeSingle();
    if (!prepProp) {
      const { data: created, error } = await a
        .from("properties")
        .insert({
          address_line: prepAddress,
          city: "New York",
          state: "NY",
          zip: "10001",
          borough: "Manhattan",
          beds: 0,
          baths: 0,
          sqft: 0,
          property_type: "Condo",
          acris_payload: {
            slug: prepSlug,
            buyerPrep: true,
            marketplace: false,
            title: "Buyer prep workspace",
          },
        })
        .select("id,address_line,zip,created_at,acris_payload")
        .single();
      if (error || !created) throw new Error(`prep seed property: ${error?.message}`);
      prepProp = created;
    }
    let { data: prepListing } = await a
      .from("listings")
      .select("id")
      .eq("property_id", prepProp.id)
      .maybeSingle();
    if (!prepListing) {
      const { data: created, error } = await a
        .from("listings")
        .insert({
          property_id: prepProp.id,
          seller_id: BUYER_FIN.id,
          status: "draft",
          price_cents: 0,
          media: [],
        })
        .select("id")
        .single();
      if (error || !created) throw new Error(`prep seed listing: ${error?.message}`);
      prepListing = created;
    }
    let { data: prepDeal } = await a
      .from("deals")
      .select("id")
      .eq("listing_id", prepListing.id)
      .maybeSingle();
    if (!prepDeal) {
      const { data: created, error } = await a
        .from("deals")
        .insert({ listing_id: prepListing.id, state: "tours_offers" })
        .select("id")
        .single();
      if (error || !created) throw new Error(`prep seed deal: ${error?.message}`);
      prepDeal = created;
    }
    await a.from("deal_parties").upsert({
      deal_id: prepDeal.id,
      user_id: BUYER_FIN.id,
      role: "buyer",
      side: "buyer",
    });
    report.fix1Seed = { propertyId: prepProp.id, listingId: prepListing.id, dealId: prepDeal.id };
  }

  const { data: propsBefore } = await a
    .from("properties")
    .select("id,address_line,zip,created_at,acris_payload");
  const prepPropBefore = (propsBefore ?? []).find((p) => p.address_line === prepAddress) ?? null;
  const marketplaceBefore = (propsBefore ?? []).filter(
    (p) => !String(p.address_line ?? "").startsWith("Buyer prep workspace"),
  );
  const { data: verBefore } = await a
    .from("verifications")
    .select("preapproval_status,funds_status,approved_amount_cents,lender_name,tier,method")
    .eq("user_id", BUYER_FIN.id)
    .maybeSingle();

  await signIn(BUYER_FIN.email, BUYER_FIN.password);
  const fd = new FormData();
  fd.append("kind", "pre_approval");
  fd.append("label", "GP Fix1 Harbor letter");
  fd.append(
    "file",
    new File([Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")], "gp-fix1-preapproval.pdf", {
      type: "application/pdf",
    }),
  );
  const upload = await uploadBuyerFinancingDocumentAction(fd);
  console.log("UPLOAD", upload.ok ? "ok" : upload);

  const { data: docs } = await a
    .from("documents")
    .select("id,name,kind,status,deal_id,uploader_id,storage_path")
    .eq("uploader_id", BUYER_FIN.id)
    .eq("name", "GP Fix1 Harbor letter")
    .order("created_at", { ascending: false })
    .limit(1);
  const doc = docs?.[0] ?? null;
  const { data: propsAfter } = await a
    .from("properties")
    .select("id,address_line,zip,created_at,acris_payload");
  const prepPropAfter = (propsAfter ?? []).find((p) => p.address_line === prepAddress) ?? null;
  const marketplaceAfter = (propsAfter ?? []).filter(
    (p) => !String(p.address_line ?? "").startsWith("Buyer prep workspace"),
  );
  const { data: verAfter } = await a
    .from("verifications")
    .select("preapproval_status,funds_status,approved_amount_cents,lender_name,tier,method")
    .eq("user_id", BUYER_FIN.id)
    .maybeSingle();

  const marketplaceUnchanged =
    marketplaceBefore.length === marketplaceAfter.length &&
    marketplaceBefore.every((b) =>
      marketplaceAfter.some(
        (x) =>
          x.id === b.id &&
          x.address_line === b.address_line &&
          x.zip === b.zip &&
          JSON.stringify(x.acris_payload) === JSON.stringify(b.acris_payload),
      ),
    );
  const prepUnmodified =
    !!prepPropBefore &&
    !!prepPropAfter &&
    prepPropBefore.id === prepPropAfter.id &&
    prepPropBefore.zip === prepPropAfter.zip &&
    prepPropBefore.address_line === prepPropAfter.address_line &&
    JSON.stringify(prepPropBefore.acris_payload) === JSON.stringify(prepPropAfter.acris_payload);
  const noSharedAddressCollision = !(propsAfter ?? []).some(
    (p) => p.address_line === "Buyer prep workspace" && p.zip === "10001" && p.id !== prepPropAfter?.id,
  );

  const fix1Pass =
    upload.ok === true &&
    !!doc &&
    doc.status === "For review" &&
    doc.kind === "pre_approval" &&
    !!doc.storage_path &&
    marketplaceUnchanged &&
    prepUnmodified &&
    verBefore?.preapproval_status === verAfter?.preapproval_status &&
    verBefore?.funds_status === verAfter?.funds_status &&
    verBefore?.approved_amount_cents === verAfter?.approved_amount_cents &&
    verBefore?.lender_name === verAfter?.lender_name;

  report.fix1 = {
    status: fix1Pass ? "PASS" : "FAIL",
    cause:
      "ensureBuyerPrepDealId inserted properties with shared address_line 'Buyer prep workspace' / zip 10001 → properties_address_line_zip_key. Fixed: prefer deal_id=null; on live NOT NULL fall back to per-buyer prep address `Buyer prep workspace (${userId})` (migration 0020 enables pure deal-less vault).",
    files: ["src/lib/actions/documents.ts", "supabase/migrations/0020_documents_deal_id_nullable.sql"],
    before: {
      marketplaceCount: marketplaceBefore.length,
      prepProperty: prepPropBefore,
      verification: verBefore,
    },
    after: {
      marketplaceCount: marketplaceAfter.length,
      prepProperty: prepPropAfter,
      verification: verAfter,
      document: doc,
      marketplaceUnchanged,
      prepUnmodified,
      noSharedAddressCollision,
    },
    uploadOk: upload.ok,
  };
  console.log("FIX1", JSON.stringify(report.fix1, null, 2));

  // ─── FIX 2 ───
  console.log("\n=== FIX 2: publish seller-tier gate ===");
  const { data: listingBefore } = await a
    .from("listings")
    .select("id,status,seller_id,price_cents,media")
    .eq("id", WILLOW.listingId)
    .single();
  const { data: sellerVer } = await a
    .from("verifications")
    .select("tier,method")
    .eq("user_id", WILLOW.sellerId)
    .maybeSingle();

  // Park listing as draft so staff can publish (proof setup; restore if needed)
  await a.from("listings").update({ status: "draft", updated_at: new Date().toISOString() }).eq("id", WILLOW.listingId);
  await a.from("deals").update({ state: "prep", updated_at: new Date().toISOString() }).eq("id", WILLOW.dealId);

  await signIn(BROKER.email, BROKER.password);
  const brokerPub = await publishListingAction(WILLOW.listingId);
  const { data: afterBrokerPub } = await a
    .from("listings")
    .select("id,status")
    .eq("id", WILLOW.listingId)
    .single();
  const { data: dealAfterBroker } = await a.from("deals").select("state").eq("id", WILLOW.dealId).single();

  // Refuse direction: seller tier forced below 3, listing draft again
  await a.from("listings").update({ status: "draft", updated_at: new Date().toISOString() }).eq("id", WILLOW.listingId);
  await a.from("deals").update({ state: "prep", updated_at: new Date().toISOString() }).eq("id", WILLOW.dealId);
  const savedSellerVer = { ...(sellerVer ?? {}) };
  await a
    .from("verifications")
    .update({ tier: 0, method: null })
    .eq("user_id", WILLOW.sellerId);

  const refuse = await publishListingAction(WILLOW.listingId);

  // Restore seller tier 3 + republish so GP station 5 remains viable
  await a
    .from("verifications")
    .update({
      tier: 3,
      method: "ownership_ae_approved",
      verified_at: new Date().toISOString(),
    })
    .eq("user_id", WILLOW.sellerId);
  const restorePub = await publishListingAction(WILLOW.listingId);
  const { data: finalListing } = await a
    .from("listings")
    .select("status")
    .eq("id", WILLOW.listingId)
    .single();

  const fix2Pass =
    brokerPub.ok === true &&
    afterBrokerPub?.status === "live" &&
    dealAfterBroker?.state === "live" &&
    refuse.ok === false &&
    refuse.code === "tier_too_low" &&
    /seller must reach verification tier 3/i.test(refuse.message) &&
    restorePub.ok === true &&
    finalListing?.status === "live";

  report.fix2 = {
    status: fix2Pass ? "PASS" : "FAIL",
    change:
      "publishListingAction now reads listings.seller_id → verifications.tier; caller tier ignored. Platform-voice refuse message quotes seller.",
    files: ["src/lib/actions/listing.ts"],
    sellerTierAtBrokerPublish: savedSellerVer,
    brokerPublish: brokerPub,
    listingAfterBrokerPublish: afterBrokerPub,
    dealAfterBrokerPublish: dealAfterBroker,
    refuseWhenSellerTier0: refuse,
    restoredLive: finalListing,
  };
  console.log("FIX2", JSON.stringify(report.fix2, null, 2));

  // ─── FIX 3 ───
  console.log("\n=== FIX 3: coordinator stale premises ===");
  // Ensure there is a stale open chase on Willow from earlier run (or seed one for supersede proof)
  const { data: priorChase } = await a
    .from("agent_proposals")
    .select("id,status,payload,snapshot_hash")
    .eq("deal_id", WILLOW.dealId)
    .eq("status", "proposed")
    .eq("prompt_version", "deal-coordinator-v1");
  console.log(
    "WILLOW_OPEN_BEFORE",
    (priorChase ?? []).map((p) => ({
      id: p.id,
      title: (p.payload as { title?: string })?.title,
      hash: p.snapshot_hash?.slice(0, 8),
    })),
  );

  await signIn(BROKER.email, BROKER.password);
  const willowGen = await generateDealProposalsAction(WILLOW.dealId);
  const { data: willowOpen } = await a
    .from("agent_proposals")
    .select("id,status,kind,payload,prompt_version,dismiss_reason,decided_at")
    .eq("deal_id", WILLOW.dealId)
    .eq("prompt_version", "deal-coordinator-v1")
    .order("created_at", { ascending: false });

  const willowProposed = (willowOpen ?? []).filter((p) => p.status === "proposed");
  const willowChaseProposed = willowProposed.filter(
    (p) => (p.payload as { title?: string })?.title === "Chase seller intake checklist",
  );
  const willowDismissed = (willowOpen ?? []).filter(
    (p) => p.status === "dismissed" && /superseded by updated deal snapshot/i.test(p.dismiss_reason ?? ""),
  );

  const control412 = await generateDealProposalsAction(DEAL_412);
  const { data: deal412 } = await a.from("deals").select("id,state").eq("id", DEAL_412).maybeSingle();
  const { data: tasks412 } = await a
    .from("tasks")
    .select("id,title,status")
    .eq("deal_id", DEAL_412)
    .in("status", ["pending", "in_progress", "waiting"]);
  const chase412 = (control412.ok ? control412.data.proposals : []).filter(
    (p) =>
      p.status === "proposed" &&
      (p.payload as { title?: string })?.title === "Chase seller intake checklist",
  );
  // Also check newly open set on 412
  const { data: open412 } = await a
    .from("agent_proposals")
    .select("id,status,payload")
    .eq("deal_id", DEAL_412)
    .eq("status", "proposed")
    .eq("prompt_version", "deal-coordinator-v1");
  const chase412Open = (open412 ?? []).filter(
    (p) => (p.payload as { title?: string })?.title === "Chase seller intake checklist",
  );

  const fix3Pass =
    willowGen.ok === true &&
    willowChaseProposed.length === 0 &&
    deal412?.state === "intake" &&
    (tasks412?.length ?? 0) > 0 &&
    chase412Open.length > 0;

  report.fix3 = {
    status: fix3Pass ? "PASS" : "FAIL",
    supersede:
      "generateDealProposalsAction dismisses proposed deal-coordinator-v1 rows whose snapshot_hash ≠ current facts (dismiss_reason: superseded by updated deal snapshot).",
    files: ["src/lib/actions/deal-coordinator.ts", "src/lib/services/deal-coordinator.ts"],
    willow: {
      dealState: "live",
      genOk: willowGen.ok,
      reused: willowGen.ok ? willowGen.data.reusedExisting : null,
      newProposalTitles: willowGen.ok
        ? willowGen.data.proposals.map((p) => (p.payload as { title?: string })?.title ?? p.kind)
        : [],
      openProposedTitles: willowProposed.map(
        (p) => (p.payload as { title?: string })?.title ?? p.kind,
      ),
      chaseProposedCount: willowChaseProposed.length,
      supersededCount: willowDismissed.length,
      supersededSample: willowDismissed.slice(0, 3).map((p) => ({
        id: p.id,
        title: (p.payload as { title?: string })?.title,
        reason: p.dismiss_reason,
      })),
    },
    control412: {
      dealState: deal412?.state,
      openTaskCount: tasks412?.length ?? 0,
      openTaskTitles: (tasks412 ?? []).map((t) => t.title),
      chaseOpenCount: chase412Open.length,
      chaseIds: chase412Open.map((p) => p.id),
      genReturnedChase: chase412.length,
    },
  };
  console.log("FIX3", JSON.stringify(report.fix3, null, 2));

  writeFileSync("/tmp/proof-gp-three-fixes.json", JSON.stringify(report, null, 2));
  console.log("\n======== SUMMARY ========");
  for (const key of ["fix1", "fix2", "fix3"] as const) {
    console.log(key.toUpperCase(), (report[key] as { status: string }).status);
  }
  const allPass = ["fix1", "fix2", "fix3"].every((k) => (report[k] as { status: string }).status === "PASS");
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
