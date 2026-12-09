/**
 * Walk: close → platform_fee + PDF invoice → disburse.
 * Uses markClosedForDeal / disburseFeeForDeal (platform action cores).
 * No Stripe. Test-labelled deal only.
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

function stableUuid(key: string): string {
  const h = createHash("sha256").update(`realora:fee-walk:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function main() {
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log("=== FURTHEST LIVE DEALS / 412 STOP ===");
  const deal412 = "2d78c069-23f7-439c-83cc-a1953948f711";
  const { data: listing412 } = await admin
    .from("listings")
    .select("id, status, media, price_cents, seller_id")
    .eq("id", "198d9567-dad5-4dc5-98df-031b67d99300")
    .maybeSingle();
  const mediaLen = Array.isArray(listing412?.media) ? listing412!.media.length : 0;
  const { data: ver412 } = listing412?.seller_id
    ? await admin
        .from("verifications")
        .select("tier")
        .eq("user_id", listing412.seller_id)
        .maybeSingle()
    : { data: null };
  console.log(
    JSON.stringify({
      deal412,
      state: "intake",
      stopAt: "publishListingAction",
      why: [
        mediaLen < 1 ? "no listing photos" : null,
        (ver412?.tier ?? 0) < 3 ? `seller verification tier ${ver412?.tier ?? 0} < 3` : null,
      ].filter(Boolean),
      note: "Furthest real portfolio deals are intake or buyer-prep shells; fee walk uses a labelled test fixture from clear_to_close.",
    }),
  );

  // Resolve broker / seller / buyer
  const { data: broker } = await admin
    .from("profiles")
    .select("*")
    .eq("email", "broker@realora.dev")
    .maybeSingle();
  const { data: seller } = await admin
    .from("profiles")
    .select("*")
    .eq("email", "seller@realora.dev")
    .maybeSingle();
  const { data: buyer } = await admin
    .from("profiles")
    .select("*")
    .eq("email", "buyer@realora.dev")
    .maybeSingle();
  if (!broker || !seller || !buyer) {
    throw new Error("Seed broker/seller/buyer profiles missing.");
  }

  const propertyId = stableUuid("property");
  const listingId = stableUuid("listing");
  const dealId = stableUuid("deal");
  const offerId = stableUuid("offer");
  const acceptedPriceCents = 2_450_000_00; // $2,450,000
  const expectedFee = Math.round(acceptedPriceCents * 0.01);

  console.log("\n=== FIXTURE SETUP (labelled test deal @ clear_to_close) ===");
  console.log(
    JSON.stringify({
      dealId,
      listingId,
      propertyId,
      acceptedPriceCents,
      expectedFeeCents: expectedFee,
      cobroke: true,
      label: "Fee close walk test — PDF + ledger",
    }),
  );

  await admin.from("properties").upsert({
    id: propertyId,
    address_line: "412 2nd Street (Fee close walk test)",
    city: "Brooklyn",
    state: "NY",
    zip: "11215",
    borough: "Brooklyn",
    property_type: "Townhouse",
    beds: 3,
    baths: 2,
    sqft: 1800,
    year_built: 1901,
    acris_payload: {
      slug: "fee-close-walk-412",
      title: "Fee close walk test — PDF + ledger",
      fromOnboarding: true,
      isDemoDeal: false,
      feeWalkTest: true,
    },
  });
  await admin.from("listings").upsert({
    id: listingId,
    property_id: propertyId,
    seller_id: seller.id,
    status: "under_contract",
    price_cents: acceptedPriceCents,
    description: "Labelled fee-close walk test listing",
    media: [
      {
        url: "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=800&q=80",
        kind: "photo",
        position: 0,
      },
    ],
    buyer_agent_offered: true,
  });
  await admin.from("deals").upsert({
    id: dealId,
    listing_id: listingId,
    state: "clear_to_close",
    paused: false,
  });
  await admin.from("deal_parties").upsert(
    [
      { deal_id: dealId, user_id: seller.id, role: "seller", side: "seller" },
      { deal_id: dealId, user_id: broker.id, role: "broker_of_record", side: "neutral" },
      { deal_id: dealId, user_id: buyer.id, role: "buyer", side: "buyer" },
      { deal_id: dealId, user_id: broker.id, role: "agent_buyer", side: "buyer" },
    ],
    { onConflict: "deal_id,user_id,role" },
  );
  await admin.from("offers").upsert({
    id: offerId,
    deal_id: dealId,
    buyer_id: buyer.id,
    status: "accepted",
    price_cents: acceptedPriceCents,
    financing: "cash",
    down_pct: 100,
    emd_cents: 100_000_00,
    close_date: "2026-12-20",
    expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    verified_funds: true,
    contingencies: { has_agent: true, fee_walk_test: true },
  });

  const { createServiceRoleClient } = await import("../src/lib/supabase/admin");
  const { markClosedForDeal } = await import("../src/lib/actions/deal");
  const { disburseFeeForDeal } = await import("../src/lib/actions/vendor");

  const serviceAdmin = createServiceRoleClient();
  const { data: verification } = await serviceAdmin
    .from("verifications")
    .select("*")
    .eq("user_id", broker.id)
    .maybeSingle();

  const actor = {
    userId: broker.id,
    email: broker.email ?? "broker@realora.dev",
    profile: broker,
    verification,
    admin: serviceAdmin,
  };

  console.log("\n=== BEFORE CLOSE ===");
  const beforeFees = (
    await admin
      .from("money_events")
      .select("*")
      .eq("deal_id", dealId)
      .in("kind", ["platform_fee", "buyer_agent_fee"])
  ).data;
  const beforeDeal = (await admin.from("deals").select("id, state").eq("id", dealId).single()).data;
  console.log(JSON.stringify({ deal: beforeDeal, fees: beforeFees }, null, 2));

  console.log("\n=== MARK CLOSED ===");
  const closed = await markClosedForDeal(actor as never, dealId);
  console.log(JSON.stringify(closed));

  const afterCloseFees = (
    await admin
      .from("money_events")
      .select("*")
      .eq("deal_id", dealId)
      .in("kind", ["platform_fee", "buyer_agent_fee"])
      .order("kind")
  ).data;
  const afterCloseDeal = (await admin.from("deals").select("id, state").eq("id", dealId).single())
    .data;
  const invoice = (
    await admin
      .from("documents")
      .select("id, name, kind, status, extracted, storage_path")
      .eq("deal_id", dealId)
      .eq("kind", "fee_invoice")
  ).data;
  const closedEvent = (
    await admin
      .from("events")
      .select("type, payload, created_at")
      .eq("deal_id", dealId)
      .eq("type", "deal.closed")
      .order("created_at", { ascending: false })
      .limit(1)
  ).data;

  const platformRow = afterCloseFees?.find((f) => f.kind === "platform_fee");
  const agentRow = afterCloseFees?.find((f) => f.kind === "buyer_agent_fee");
  const feeAmountOk = Number(platformRow?.amount_cents) === expectedFee;
  const feeStatusOk = platformRow?.status === "due";
  const cobrokeOk =
    Number(agentRow?.amount_cents) === expectedFee && agentRow?.status === "due";
  const realoraUnchanged = feeAmountOk;
  const invoiceOk = Boolean(invoice?.[0]?.storage_path);
  const extracted = (invoice?.[0]?.extracted ?? {}) as Record<string, unknown>;

  console.log(
    JSON.stringify(
      {
        deal: afterCloseDeal,
        platform_fee: platformRow,
        buyer_agent_fee: agentRow,
        invoice: invoice?.[0],
        closedEvent: closedEvent?.[0],
        checks: {
          feeAmountOk,
          feeStatusOk,
          cobrokeParallelOk: cobrokeOk,
          realoraUnchanged,
          invoiceOk,
          extractedPlatformFee: extracted.platform_fee_cents,
          pdfNotCard:
            "generateFeeInvoicePdf copy: REALORA does not collect the fee by card",
        },
      },
      null,
      2,
    ),
  );

  console.log("\n=== DUPLICATE CLOSE ATTEMPT ===");
  let duplicateStoppedBy = "unknown";
  try {
    // Force state back to clear_to_close to stress the fee guard (not a product transition).
    await admin.from("deals").update({ state: "clear_to_close" }).eq("id", dealId);
    await markClosedForDeal(actor as never, dealId);
    duplicateStoppedBy = "NOT_STOPPED — FAIL";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    duplicateStoppedBy = message;
    console.log("STOPPED_BY=" + message);
  }
  // Restore post_close for disburse
  await admin.from("deals").update({ state: "post_close" }).eq("id", dealId);
  const feeCount = (
    await admin
      .from("money_events")
      .select("id", { count: "exact", head: true })
      .eq("deal_id", dealId)
      .eq("kind", "platform_fee")
  ).count;
  console.log(
    JSON.stringify({
      platformFeeRowCount: feeCount,
      duplicateStoppedBy,
      appGuard:
        /already exists|will not mint a second fee/i.test(duplicateStoppedBy),
    }),
  );

  // DB unique index evidence
  const { error: dupInsertErr } = await admin.from("money_events").insert({
    deal_id: dealId,
    kind: "platform_fee",
    amount_cents: expectedFee,
    status: "due",
    note: "duplicate probe",
  });
  console.log(
    "DB_UNIQUE_GUARD=" +
      (dupInsertErr
        ? `PASS (${dupInsertErr.message})`
        : "NOT_APPLIED (insert of second platform_fee succeeded — apply 0019)"),
  );
  if (!dupInsertErr) {
    await admin
      .from("money_events")
      .delete()
      .eq("deal_id", dealId)
      .eq("note", "duplicate probe");
  }

  console.log("\n=== DISBURSE ===");
  const beforeDisburse = (
    await admin
      .from("money_events")
      .select("kind, status, amount_cents")
      .eq("deal_id", dealId)
      .in("kind", ["platform_fee", "buyer_agent_fee"])
  ).data;
  await disburseFeeForDeal(actor as never, dealId);
  const afterDisburse = (
    await admin
      .from("money_events")
      .select("kind, status, amount_cents")
      .eq("deal_id", dealId)
      .in("kind", ["platform_fee", "buyer_agent_fee"])
  ).data;
  const disbursedEvent = (
    await admin
      .from("events")
      .select("type, payload, created_at")
      .eq("deal_id", dealId)
      .eq("type", "fee.disbursed")
      .order("created_at", { ascending: false })
      .limit(1)
  ).data;
  const invoiceAfter = (
    await admin
      .from("documents")
      .select("status")
      .eq("deal_id", dealId)
      .eq("kind", "fee_invoice")
  ).data;
  console.log(
    JSON.stringify(
      {
        before: beforeDisburse,
        after: afterDisburse,
        feeDisbursedEvent: disbursedEvent?.[0],
        invoiceStatuses: invoiceAfter?.map((d) => d.status),
      },
      null,
      2,
    ),
  );

  const disbursedOk =
    (afterDisburse ?? []).length > 0 &&
    (afterDisburse ?? []).every((f) => f.status === "disbursed") &&
    Boolean(disbursedEvent?.[0]) &&
    (invoiceAfter ?? []).every((d) => d.status === "disbursed");

  const checks = {
    feeMinted: feeAmountOk && feeStatusOk && invoiceOk,
    cobrokeParallel: cobrokeOk && realoraUnchanged,
    duplicateBlocked:
      feeCount === 1 && /already exists|will not mint a second fee/i.test(duplicateStoppedBy),
    disbursed: disbursedOk,
  };
  console.log("\n=== PASS/FAIL SUMMARY ===");
  console.log(JSON.stringify({ dealId, expectedFeeCents: expectedFee, checks }, null, 2));

  if (
    !checks.feeMinted ||
    !checks.cobrokeParallel ||
    !checks.duplicateBlocked ||
    !checks.disbursed
  ) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
