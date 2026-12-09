/**
 * Golden Path re-run: stations 5–10 on Willow deal 6af83209… (Dec 8/9 2026).
 * Platform actions only. No forced state. No mid-run product fixes.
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
      headers: async () =>
        new Headers({ "user-agent": "gp-5-10", "x-forwarded-for": "127.0.0.1" }),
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

const S = {
  dealId: "6af83209-cad8-411e-b8aa-ffb774babc2e",
  listingId: "3f2e8c22-bb92-4242-aa13-40e60bae6d1a",
  listingSlug: "9-willow-street-brooklyn-ny-11201",
  seller: {
    email: "gp-seller-20261208@realora.test",
    password: "GoldenPath!2026",
    id: "3d81667f-0068-4394-80f1-b7c7515e02fd",
  },
  buyerFin: {
    email: "gp-buyer-fin-20261208@realora.test",
    password: "GoldenPath!2026",
    id: "4994f34b-32ca-4f62-b272-133216b93500",
  },
  buyerCash: {
    email: "gp-buyer-cash-20261208@realora.test",
    password: "GoldenPath!2026",
    id: "acfbf97c-13fd-46f2-92bd-16d5a31d83bc",
  },
  broker: {
    email: "broker@realora.dev",
    password: "GoldenPath!Broker2026",
    id: "0350b7b9-e7f5-4525-927c-f24d92fc8377",
  },
  /** Second designated agent (not the broker). */
  agent2: { id: "f3b5a48c-78ae-4f72-b0b4-8998fd071f56", email: "seller@realora.dev" },
};

const stations: Record<string, { status: string; evidence?: unknown }> = {};
const findings: Array<{ severity: string; station: string; title: string; evidence: string }> = [];
const agentScoreboard: unknown[] = [];
const report: Record<string, unknown> = { entry: null, stations, findings, agentScoreboard };

function find(f: (typeof findings)[0]) {
  findings.push(f);
  console.log(`[FINDING ${f.severity}] ${f.station}: ${f.title}`);
}

function persist() {
  writeFileSync("/tmp/golden-path-5-10.json", JSON.stringify(report, null, 2));
}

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

async function personaEntry(a: ReturnType<typeof admin>) {
  const out: Record<string, unknown> = {};
  for (const [label, id] of [
    ["financed", S.buyerFin.id],
    ["cash", S.buyerCash.id],
  ] as const) {
    const { data: ver } = await a.from("verifications").select("*").eq("user_id", id).maybeSingle();
    const { data: events } = await a
      .from("events")
      .select("id,type,payload,created_at,actor_id")
      .eq("type", "verification.persona_approved")
      .order("created_at", { ascending: false })
      .limit(40);
    const matched = (events ?? []).filter((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return (
        e.actor_id === id ||
        p.reference_id === id ||
        p.user_id === id ||
        (ver?.persona_inquiry_id && p.inquiry_id === ver.persona_inquiry_id)
      );
    });
    let personaApi = null;
    if (ver?.persona_inquiry_id) {
      const res = await fetch(`https://withpersona.com/api/v1/inquiries/${ver.persona_inquiry_id}`, {
        headers: {
          Authorization: `Bearer ${process.env.PERSONA_API_KEY}`,
          Accept: "application/json",
          "Persona-Version": "2023-01-05",
        },
      });
      const body = await res.json();
      personaApi = {
        http: res.status,
        status: body?.data?.attributes?.status,
        completedAt: body?.data?.attributes?.["completed-at"],
        id: body?.data?.id,
      };
    }
    out[label] = {
      user_id: id,
      tier: ver?.tier,
      id_status: ver?.id_status,
      method: ver?.method,
      funds_status: ver?.funds_status,
      preapproval_status: ver?.preapproval_status,
      approved_amount_cents: ver?.approved_amount_cents,
      lender_name: ver?.lender_name,
      persona_inquiry_id: ver?.persona_inquiry_id,
      verified_at: ver?.verified_at,
      persona_approved_events: matched,
      personaApi,
    };
  }
  return out;
}

async function main() {
  const a = admin();
  console.log("=== ENTRY: Persona ===");
  const entry = await personaEntry(a);
  report.entry = entry;
  console.log(JSON.stringify(entry, null, 2));

  const fin = entry.financed as { tier?: number; id_status?: string; method?: string; persona_approved_events: unknown[] };
  const cash = entry.cash as {
    tier?: number;
    id_status?: string;
    method?: string;
    persona_approved_events: unknown[];
    personaApi?: { status?: string };
  };

  if ((fin.tier ?? 0) < 2 || (cash.tier ?? 0) < 2) {
    find({
      severity: "blocker",
      station: "entry",
      title: "Buyer still below tier 2 — STOP",
      evidence: JSON.stringify(entry),
    });
    persist();
    process.exit(1);
  }

  if (fin.id_status !== "approved" || cash.id_status !== "approved") {
    find({
      severity: "blocker",
      station: "entry",
      title: "id_status not approved — STOP",
      evidence: JSON.stringify(entry),
    });
    persist();
    process.exit(1);
  }

  if (!fin.persona_approved_events?.length) {
    find({
      severity: "blocker",
      station: "entry",
      title: "Financed buyer missing verification.persona_approved — STOP",
      evidence: JSON.stringify(fin),
    });
    persist();
    process.exit(1);
  }

  // Cash: webhook flipped verification (method=persona, inquiry completed) but
  // persona_approved event is only emitted when the user already has a deal_party.
  if (!cash.persona_approved_events?.length) {
    find({
      severity: "medium",
      station: "entry",
      title:
        "Cash buyer tier/id_status flipped by Persona webhook (method=persona, inquiry completed) but no verification.persona_approved event — webhook only inserts that event when a deal_parties row already exists",
      evidence: JSON.stringify({
        method: cash.method,
        personaApi: cash.personaApi,
        events: cash.persona_approved_events,
      }),
    });
  }

  const {
    getSnapshotAction,
  } = await import(resolve(ROOT, "src/lib/actions/snapshot.ts"));
  const { acknowledgeAgencyDisclosureAction, acknowledgeDesignatedAgencyAction } = await import(
    resolve(ROOT, "src/lib/actions/disclosure.ts")
  );
  const {
    submitOfferAction,
    acceptOfferAction,
    confirmDepositAction,
    completeTaskAction,
    advanceClearToCloseAction,
    markClosedAction,
  } = await import(resolve(ROOT, "src/lib/actions/deal.ts"));
  const { generateOfferAnalysisAction, acceptOfferAnalysisAction } = await import(
    resolve(ROOT, "src/lib/actions/offer-analyst.ts")
  );
  const { generateComplianceFlagsAction } = await import(
    resolve(ROOT, "src/lib/actions/compliance-flags.ts")
  );
  const { generateDealProposalsAction } = await import(
    resolve(ROOT, "src/lib/actions/deal-coordinator.ts")
  );
  const { generateBrokerCopilotAction } = await import(
    resolve(ROOT, "src/lib/actions/broker-copilot.ts")
  );
  const {
    uploadDealDocumentAction,
    extractContractAction,
    confirmExtractionAction,
    proposeExtractionForTests,
  } = await import(resolve(ROOT, "src/lib/actions/documents.ts"));
  const { decideApprovalAction } = await import(resolve(ROOT, "src/lib/actions/approvals.ts"));
  const { disburseFeeAction } = await import(resolve(ROOT, "src/lib/actions/vendor.ts"));
  const { resolveBuyingCapacity } = await import(resolve(ROOT, "src/lib/buying-capacity.ts"));
  const { estimateOfferNet } = await import(resolve(ROOT, "src/lib/offers.ts"));

  // ═══ STATION 5 ═══
  console.log("\n=== 5 BUYER READINESS ===");
  await signIn(S.buyerFin.email, S.buyerFin.password);
  const snapFin = await getSnapshotAction();
  const finUser = snapFin.ok ? snapFin.data.user : null;
  const finCap = finUser
    ? resolveBuyingCapacity({ user: finUser, buyingPower: null })
    : null;

  await signIn(S.buyerCash.email, S.buyerCash.password);
  const snapCash = await getSnapshotAction();
  const cashUser = snapCash.ok ? snapCash.data.user : null;

  const finReady =
    (fin.tier ?? 0) >= 2 &&
    finCap?.source === "preapproval" &&
    /Pre-approved up to/i.test(finCap.label) &&
    finCap.amount === 4_000_000;
  const cashReady =
    (cash.tier ?? 0) >= 2 &&
    cashUser?.fundsStatus === "verified" &&
    cashUser?.verifiedId === true;

  stations["5-buyer-readiness"] = {
    status: finReady && cashReady ? "PASS" : "FAIL",
    evidence: {
      financed: {
        tier: fin.tier,
        capacity: finCap,
        approvedAmount: finUser?.approvedAmount,
        preapprovalStatus: finUser?.preapprovalStatus,
        lender: finUser?.preapprovalLenderName,
      },
      cash: {
        tier: cash.tier,
        fundsStatus: cashUser?.fundsStatus,
        verifiedId: cashUser?.verifiedId,
        verificationTier: cash.tier,
      },
      note: "Surfaces read verification/snapshot records (Financing /buy / wizard share resolveBuyingCapacity).",
    },
  };
  console.log("STATION_5", JSON.stringify(stations["5-buyer-readiness"], null, 2));
  if (stations["5-buyer-readiness"].status !== "PASS") {
    find({
      severity: "blocker",
      station: "5-buyer-readiness",
      title: "Buyer readiness surfaces did not match AE-confirmed records",
      evidence: JSON.stringify(stations["5-buyer-readiness"].evidence),
    });
    persist();
    process.exit(1);
  }

  // ═══ STATION 6 ═══
  console.log("\n=== 6 OFFERS ===");
  // Fresh terms — no prior offers on this deal.
  const offerTerms = {
    source: "fresh",
    fin: {
      listingId: S.listingId,
      price: 4_100_000,
      emd: 82_000,
      closeDate: "2027-03-15",
      financing: "Conventional" as const,
      downPercent: 20,
      inspectionContingency: true,
      financingContingency: true,
      verifiedFunds: true,
      agentAttached: false,
    },
    cash: {
      listingId: S.listingId,
      price: 4_150_000,
      emd: 83_000,
      closeDate: "2027-02-28",
      financing: "Cash" as const,
      downPercent: 100,
      inspectionContingency: false,
      financingContingency: false,
      verifiedFunds: true,
      agentAttached: false,
    },
  };

  await signIn(S.buyerFin.email, S.buyerFin.password);
  const discFin = await acknowledgeAgencyDisclosureAction({ listingId: S.listingId });
  console.log("DISC_FIN", discFin.ok ? "ok" : discFin);
  const subFin = await submitOfferAction(offerTerms.fin);
  console.log("OFFER_FIN", subFin.ok ? "ok" : subFin);

  await signIn(S.buyerCash.email, S.buyerCash.password);
  const discCash = await acknowledgeAgencyDisclosureAction({ listingId: S.listingId });
  console.log("DISC_CASH", discCash.ok ? "ok" : discCash);
  const subCash = await submitOfferAction(offerTerms.cash);
  console.log("OFFER_CASH", subCash.ok ? "ok" : subCash);

  const { data: offersAfter } = await a
    .from("offers")
    .select("*")
    .eq("deal_id", S.dealId)
    .order("created_at", { ascending: true });
  const { data: dealAfterOffers } = await a.from("deals").select("state").eq("id", S.dealId).single();

  const ranked = (offersAfter ?? [])
    .map((o) => {
      const net = estimateOfferNet(
        Number(o.price_cents) / 100,
        false,
        false,
        0,
      );
      return {
        id: o.id,
        buyer_id: o.buyer_id,
        price_cents: o.price_cents,
        financing: o.financing,
        certainty_label: o.certainty_label,
        net_cents: Math.round(net.net * 100),
        status: o.status,
      };
    })
    .sort((x, y) => {
      if (y.net_cents !== x.net_cents) return y.net_cents - x.net_cents;
      const strength = (label: string | null) =>
        /strongest/i.test(label ?? "") ? 2 : /competitive/i.test(label ?? "") ? 1 : 0;
      return strength(y.certainty_label) - strength(x.certainty_label);
    });

  await signIn(S.broker.email, S.broker.password);
  const analysis = await generateOfferAnalysisAction(S.dealId);
  console.log("ANALYST", analysis.ok, analysis.ok ? analysis.data.proposals.length : analysis);
  const acceptedAnalyses: string[] = [];
  if (analysis.ok) {
    for (const p of analysis.data.proposals) {
      const acc = await acceptOfferAnalysisAction(p.id);
      console.log("ACCEPT_ANALYSIS", p.id, acc.ok ? "ok" : acc);
      if (acc.ok) acceptedAnalyses.push(p.id);
    }
  }

  const { data: offersNarr } = await a
    .from("offers")
    .select("id,ai_note,price_cents,buyer_id")
    .eq("deal_id", S.dealId);
  const { data: dealNarr } = await a
    .from("deals")
    .select("offer_comparison_ai_note")
    .eq("id", S.dealId)
    .single();

  const offersOk =
    subFin.ok &&
    subCash.ok &&
    (offersAfter?.length ?? 0) === 2 &&
    dealAfterOffers?.state === "tours_offers" &&
    analysis.ok &&
    acceptedAnalyses.length > 0;

  stations["6-offers"] = {
    status: offersOk ? "PASS" : "FAIL",
    evidence: {
      offerTerms,
      submit: { fin: subFin.ok ? "ok" : subFin, cash: subCash.ok ? "ok" : subCash },
      disclosures: { fin: discFin.ok, cash: discCash.ok },
      offers: offersAfter,
      rankedByNetThenCertainty: ranked,
      dealState: dealAfterOffers?.state,
      analyst: {
        ok: analysis.ok,
        proposalCount: analysis.ok ? analysis.data.proposals.length : 0,
        acceptedIds: acceptedAnalyses,
        reused: analysis.ok ? analysis.data.reusedExisting : null,
      },
      narratives: {
        perOffer: offersNarr,
        comparison: dealNarr?.offer_comparison_ai_note ?? null,
      },
    },
  };
  console.log("STATION_6", stations["6-offers"].status, "ranked", ranked.map((r) => ({
    id: r.id.slice(0, 8),
    price: r.price_cents,
    net: r.net_cents,
    cert: r.certainty_label,
  })));
  if (!offersOk) {
    find({
      severity: "blocker",
      station: "6-offers",
      title: "Offer submit / analyst path failed",
      evidence: JSON.stringify(stations["6-offers"].evidence).slice(0, 2000),
    });
    persist();
    process.exit(1);
  }

  // ═══ STATION 7 ═══
  console.log("\n=== 7 ACCEPTANCE ===");
  // Accept highest-ranked (cash) through real surface after designated-agency path.
  const toAccept = ranked[0];
  const acceptBuyerId = toAccept.buyer_id;

  // Buyer must be party for designated consent — offers upserted parties.
  await signIn(
    acceptBuyerId === S.buyerCash.id ? S.buyerCash.email : S.buyerFin.email,
    "GoldenPath!2026",
  );
  const buyerConsent = await acknowledgeDesignatedAgencyAction(S.dealId);
  console.log("BUYER_DESIGNATED", buyerConsent.ok ? "ok" : buyerConsent);

  await signIn(S.seller.email, S.seller.password);
  const sellerConsent = await acknowledgeDesignatedAgencyAction(S.dealId);
  console.log("SELLER_DESIGNATED", sellerConsent.ok ? "ok" : sellerConsent);

  // First accept attempt should raise designated_agency_required and insert approval.
  let accept1 = await acceptOfferAction(toAccept.id, S.dealId);
  console.log("ACCEPT_1", accept1);

  const { data: approvals } = await a
    .from("approvals")
    .select("*")
    .eq("deal_id", S.dealId)
    .eq("kind", "designated_agency")
    .order("created_at", { ascending: false });
  let approval = (approvals ?? []).find((x) => x.status === "pending") ?? approvals?.[0] ?? null;

  await signIn(S.broker.email, S.broker.password);
  if (!approval) {
    // Accept as broker may also create it — try once more to seed approval
    accept1 = await acceptOfferAction(toAccept.id, S.dealId);
    const { data: approvals2 } = await a
      .from("approvals")
      .select("*")
      .eq("deal_id", S.dealId)
      .eq("kind", "designated_agency")
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    approval = approvals2?.[0] ?? null;
  }

  let decide = null;
  if (approval) {
    decide = await decideApprovalAction(approval.id, "approved", {
      context: {
        agent_seller: S.broker.id,
        agent_buyer: S.agent2.id,
      },
    });
    console.log("DECIDE_DESIGNATED", decide.ok ? "ok" : decide);
  } else {
    find({
      severity: "high",
      station: "7-acceptance",
      title: "No designated_agency approval row after accept attempt",
      evidence: JSON.stringify({ accept1, approvals }),
    });
  }

  await signIn(S.seller.email, S.seller.password);
  const accept2 = await acceptOfferAction(toAccept.id, S.dealId);
  console.log("ACCEPT_2", accept2.ok ? "ok" : accept2);

  const { data: offerAccepted } = await a.from("offers").select("*").eq("id", toAccept.id).single();
  const { data: offerOthers } = await a
    .from("offers")
    .select("id,status,buyer_id")
    .eq("deal_id", S.dealId)
    .neq("id", toAccept.id);
  const { data: dealAccepted } = await a.from("deals").select("state").eq("id", S.dealId).single();
  const { data: listingAccepted } = await a
    .from("listings")
    .select("status")
    .eq("id", S.listingId)
    .single();

  // Compliance after acceptance
  await signIn(S.broker.email, S.broker.password);
  const compliance7 = await generateComplianceFlagsAction(S.dealId);
  const { data: flags7 } = await a
    .from("compliance_flags")
    .select("*")
    .eq("deal_id", S.dealId)
    .order("created_at", { ascending: false });
  // Also agent_proposals compliance kind if used
  const { data: flagProps } = await a
    .from("agent_proposals")
    .select("id,kind,status,payload,prompt_version")
    .eq("deal_id", S.dealId)
    .eq("kind", "compliance_flag")
    .order("created_at", { ascending: false })
    .limit(20);

  const acceptOk =
    accept2.ok &&
    offerAccepted?.status === "accepted" &&
    dealAccepted?.state === "accepted" &&
    listingAccepted?.status === "under_contract";

  stations["7-acceptance"] = {
    status: acceptOk ? "PASS" : "FAIL",
    evidence: {
      acceptedOfferId: toAccept.id,
      acceptedBuyerId: acceptBuyerId,
      price_cents: offerAccepted?.price_cents,
      financing: offerAccepted?.financing,
      dealState: dealAccepted?.state,
      listingStatus: listingAccepted?.status,
      others: offerOthers,
      consents: { buyer: buyerConsent.ok, seller: sellerConsent.ok },
      approvalId: approval?.id ?? null,
      decideOk: decide && "ok" in decide ? decide.ok : null,
      acceptAttempts: { first: accept1, second: accept2.ok ? "ok" : accept2 },
      compliance: {
        ok: compliance7.ok,
        flagsTable: flags7,
        proposals: flagProps,
        note: "Planted-rule caveat: clean scan is not assumed; report what fired.",
      },
    },
  };
  console.log("STATION_7", stations["7-acceptance"].status);
  if (!acceptOk) {
    find({
      severity: "blocker",
      station: "7-acceptance",
      title: "Seller accept did not reach accepted/under_contract",
      evidence: JSON.stringify(stations["7-acceptance"].evidence).slice(0, 2500),
    });
    persist();
    process.exit(1);
  }

  // ═══ STATION 8 ═══
  console.log("\n=== 8 CONTRACT ===");
  await signIn(S.broker.email, S.broker.password);
  const contractPdf = Buffer.from(
    `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj
4 0 obj<< /Length 220 >>stream
BT /F1 12 Tf 50 740 Td (CONTRACT OF SALE — 9 Willow Street) Tj 0 -20 Td
(Seller: Golden Path Seller) Tj 0 -16 Td
(Buyer: Golden Path Buyer) Tj 0 -16 Td
(Purchase Price: $4,150,000) Tj 0 -16 Td
(Deposit: $83,000 held by seller attorney escrow) Tj 0 -16 Td
(Closing on or about 2027-02-28) Tj 0 -16 Td
(Financing: Cash) Tj ET
endstream
endobj
5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000068 00000 n 
0000000125 00000 n 
0000000289 00000 n 
0000000562 00000 n 
trailer<< /Size 6 /Root 1 0 R >>
startxref
641
%%EOF
`,
  );
  const fd = new FormData();
  fd.append("dealId", S.dealId);
  fd.append("visibility", "shared");
  fd.append("kind", "Contract");
  fd.append("label", "Contract of Sale — 9 Willow Street");
  fd.append("file", new File([contractPdf], "willow-contract.pdf", { type: "application/pdf" }));
  const upContract = await uploadDealDocumentAction(fd);
  console.log("UPLOAD_CONTRACT", upContract.ok ? "ok" : upContract);

  const { data: contractDocs } = await a
    .from("documents")
    .select("id,name,kind,status,storage_path")
    .eq("deal_id", S.dealId)
    .eq("name", "Contract of Sale — 9 Willow Street")
    .order("created_at", { ascending: false })
    .limit(1);
  const contractDoc = contractDocs?.[0] ?? null;

  let extractResult: unknown = null;
  let confirmResult: unknown = null;
  let extractionPath: "anthropic" | "proposeExtractionForTests" | "none" = "none";
  const confirmedExtraction = {
    parties: { seller: "Golden Path Seller", buyer: "Golden Path BuyerCash" },
    premisesAddress: "9 Willow Street, Brooklyn, NY 11201",
    purchasePriceCents: Number(offerAccepted?.price_cents ?? 415000000),
    contractDate: new Date().toISOString().slice(0, 10),
    deposit: {
      amountCents: Number(offerAccepted?.emd_cents ?? 8300000),
      holderName: "Seller's attorney escrow",
    },
    financing: {
      type: offerAccepted?.financing ?? "Cash",
      mortgageAmountCents: null,
      commitmentDeadline: null,
    },
    closing: { onOrAbout: offerAccepted?.close_date ?? "2027-02-28", outsideDate: null },
    contingencies: [],
    condoRider: false,
    inclusionsNotes: null,
    exclusionsNotes: null,
  };

  if (contractDoc) {
    extractResult = await extractContractAction(contractDoc.id);
    console.log("EXTRACT", (extractResult as { ok?: boolean }).ok ? "ok" : extractResult);
    if ((extractResult as { ok?: boolean }).ok) {
      extractionPath = "anthropic";
      const { data: docProp } = await a
        .from("documents")
        .select("extracted")
        .eq("id", contractDoc.id)
        .single();
      const proposed =
        docProp?.extracted &&
        typeof docProp.extracted === "object" &&
        !Array.isArray(docProp.extracted) &&
        (docProp.extracted as { proposed?: typeof confirmedExtraction }).proposed
          ? (docProp.extracted as { proposed: typeof confirmedExtraction }).proposed
          : confirmedExtraction;
      confirmResult = await confirmExtractionAction(contractDoc.id, {
        ...confirmedExtraction,
        ...proposed,
        purchasePriceCents:
          proposed.purchasePriceCents ?? confirmedExtraction.purchasePriceCents,
        closing: proposed.closing ?? confirmedExtraction.closing,
        deposit: proposed.deposit ?? confirmedExtraction.deposit,
      });
    } else {
      // Platform test helper — only if live extraction fails on minimal PDF.
      find({
        severity: "medium",
        station: "8-contract",
        title: "extractContractAction failed on uploaded PDF — falling back to proposeExtractionForTests then CONFIRM",
        evidence: JSON.stringify(extractResult).slice(0, 800),
      });
      const proposed = await proposeExtractionForTests(contractDoc.id, confirmedExtraction);
      extractionPath = "proposeExtractionForTests";
      console.log("PROPOSE_TEST", proposed.ok ? "ok" : proposed);
      if (proposed.ok) {
        confirmResult = await confirmExtractionAction(contractDoc.id, confirmedExtraction);
      }
    }
    console.log("CONFIRM", (confirmResult as { ok?: boolean })?.ok ? "ok" : confirmResult);
  }

  const { data: dealContract } = await a
    .from("deals")
    .select("state,contract_document_id")
    .eq("id", S.dealId)
    .single();
  const { data: deadlineTasks } = await a
    .from("tasks")
    .select("id,title,due_date,status,auto")
    .eq("deal_id", S.dealId)
    .eq("auto", true)
    .order("created_at", { ascending: false })
    .limit(20);
  const { data: extractEvents } = await a
    .from("events")
    .select("id,type,payload,created_at")
    .eq("deal_id", S.dealId)
    .in("type", ["extraction.proposed", "extraction.confirmed", "contract.executed"])
    .order("created_at", { ascending: false })
    .limit(10);

  const contractOk =
    upContract.ok &&
    !!contractDoc &&
    (confirmResult as { ok?: boolean })?.ok === true &&
    dealContract?.state === "contract" &&
    dealContract?.contract_document_id === contractDoc.id;

  stations["8-contract"] = {
    status: contractOk ? "PASS" : "FAIL",
    evidence: {
      documentId: contractDoc?.id,
      uploadOk: upContract.ok,
      extractionPath,
      extractOk: (extractResult as { ok?: boolean })?.ok ?? false,
      confirmOk: (confirmResult as { ok?: boolean })?.ok ?? false,
      dealState: dealContract?.state,
      contract_document_id: dealContract?.contract_document_id,
      deadlineTasks,
      events: extractEvents,
      confirmedPurchasePriceCents: confirmedExtraction.purchasePriceCents,
    },
  };
  console.log("STATION_8", stations["8-contract"].status);
  if (!contractOk) {
    find({
      severity: "blocker",
      station: "8-contract",
      title: "Contract upload/extract/confirm did not reach contract state",
      evidence: JSON.stringify(stations["8-contract"].evidence).slice(0, 2000),
    });
    persist();
    process.exit(1);
  }

  // ═══ STATION 9 (back-half watchers) — also after contract before close ═══
  console.log("\n=== 9 WATCHERS ===");
  await signIn(S.broker.email, S.broker.password);
  const coord9 = await generateDealProposalsAction(S.dealId);
  const comp9 = await generateComplianceFlagsAction(S.dealId);
  const copilot9 = await generateBrokerCopilotAction();

  const { data: coordProps } = await a
    .from("agent_proposals")
    .select("id,kind,status,payload,prompt_version,created_at")
    .eq("deal_id", S.dealId)
    .eq("prompt_version", "deal-coordinator-v1")
    .order("created_at", { ascending: false })
    .limit(15);
  const { data: digests } = await a
    .from("agent_proposals")
    .select("id,kind,status,payload,created_at")
    .eq("kind", "broker_digest")
    .order("created_at", { ascending: false })
    .limit(3);
  const digest = digests?.[0] ?? null;
  const digestPayload = digest?.payload as { items?: Array<{ dealId?: string; title?: string; attention?: string }> } | null;
  const willowDigestItems = (digestPayload?.items ?? []).filter(
    (i) => i.dealId === S.dealId || /Willow/i.test(i.title ?? ""),
  );

  agentScoreboard.push({
    at: "post-contract",
    coordinatorOk: coord9.ok,
    complianceOk: comp9.ok,
    copilotOk: copilot9.ok,
    coordinatorOpen: (coordProps ?? [])
      .filter((p) => p.status === "proposed")
      .map((p) => ({
        id: p.id,
        title: (p.payload as { title?: string })?.title,
        kind: p.kind,
      })),
    willowDigestItems,
    digestId: digest?.id ?? null,
  });

  stations["9-watchers"] = {
    status: coord9.ok && comp9.ok && copilot9.ok ? "PASS" : "FAIL",
    evidence: {
      coordinator: coord9.ok,
      compliance: comp9.ok,
      copilot: copilot9.ok,
      coordinatorProposed: (coordProps ?? []).filter((p) => p.status === "proposed").length,
      willowDigestItemCount: willowDigestItems.length,
      willowDigestItems,
    },
  };
  console.log("STATION_9", stations["9-watchers"].status, agentScoreboard.at(-1));

  // ═══ STATION 10 ═══
  console.log("\n=== 10 CLOSE + FEE ===");
  await signIn(S.broker.email, S.broker.password);
  const deposit = await confirmDepositAction(S.dealId);
  console.log("DEPOSIT", deposit.ok ? "ok" : deposit);
  const { data: dealDiligence } = await a.from("deals").select("state").eq("id", S.dealId).single();

  const { data: diligTasks } = await a
    .from("tasks")
    .select("id,title,status")
    .eq("deal_id", S.dealId)
    .eq("auto", true)
    .in("title", ["Schedule inspection", "Title order", "Appraisal coordination"]);
  for (const t of diligTasks ?? []) {
    if (t.status === "done" || t.status === "skipped") continue;
    const done = await completeTaskAction(t.id);
    console.log("TASK", t.title, done.ok ? "ok" : done);
  }

  const ctc = await advanceClearToCloseAction(S.dealId);
  console.log("CTC", ctc.ok ? "ok" : ctc);
  const { data: dealCtc } = await a.from("deals").select("state").eq("id", S.dealId).single();

  const closed = await markClosedAction(S.dealId);
  console.log("CLOSED", closed.ok ? "ok" : closed);
  const { data: dealClosed } = await a.from("deals").select("state").eq("id", S.dealId).single();
  const { data: listingClosed } = await a.from("listings").select("status").eq("id", S.listingId).single();
  const { data: fees } = await a
    .from("money_events")
    .select("*")
    .eq("deal_id", S.dealId)
    .in("kind", ["platform_fee", "buyer_agent_fee", "emd"]);
  const platformFees = (fees ?? []).filter((f) => f.kind === "platform_fee");
  const buyerAgentFees = (fees ?? []).filter((f) => f.kind === "buyer_agent_fee");
  const expectedFee = Math.round(Number(offerAccepted?.price_cents ?? 0) * 0.01);

  const { data: invoices } = await a
    .from("documents")
    .select("id,name,kind,status,storage_path")
    .eq("deal_id", S.dealId)
    .eq("kind", "fee_invoice");

  const disburse = await disburseFeeAction(S.dealId);
  console.log("DISBURSE", disburse.ok ? "ok" : disburse);
  const { data: feesAfter } = await a
    .from("money_events")
    .select("*")
    .eq("deal_id", S.dealId)
    .in("kind", ["platform_fee", "buyer_agent_fee"]);
  const { data: feeEvents } = await a
    .from("events")
    .select("id,type,payload,created_at")
    .eq("deal_id", S.dealId)
    .eq("type", "fee.disbursed")
    .order("created_at", { ascending: false })
    .limit(3);

  // Final watchers at post_close
  const coord10 = await generateDealProposalsAction(S.dealId);
  const comp10 = await generateComplianceFlagsAction(S.dealId);
  const copilot10 = await generateBrokerCopilotAction();
  agentScoreboard.push({
    at: "post-close",
    coordinatorOk: coord10.ok,
    complianceOk: comp10.ok,
    copilotOk: copilot10.ok,
  });

  const closeOk =
    deposit.ok &&
    dealDiligence?.state === "diligence" &&
    ctc.ok &&
    dealCtc?.state === "clear_to_close" &&
    closed.ok &&
    dealClosed?.state === "post_close" &&
    listingClosed?.status === "closed" &&
    platformFees.length === 1 &&
    Number(platformFees[0]?.amount_cents) === expectedFee &&
    buyerAgentFees.length === 0 &&
    (invoices?.length ?? 0) >= 1 &&
    !!invoices?.[0]?.storage_path &&
    disburse.ok &&
    (feesAfter ?? []).every((f) => f.status === "disbursed") &&
    (feeEvents?.length ?? 0) >= 1;

  stations["10-close-fee"] = {
    status: closeOk ? "PASS" : "FAIL",
    evidence: {
      before: { state: "contract" },
      depositOk: deposit.ok,
      afterDeposit: dealDiligence?.state,
      diligenceTasks: diligTasks,
      ctcOk: ctc.ok,
      afterCtc: dealCtc?.state,
      closedOk: closed.ok,
      afterClose: { deal: dealClosed?.state, listing: listingClosed?.status },
      expectedFeeCents: expectedFee,
      platform_fee: platformFees,
      buyer_agent_fee: buyerAgentFees,
      invoice: invoices,
      disburseOk: disburse.ok,
      feesAfterDisburse: feesAfter,
      feeDisbursedEvent: feeEvents?.[0] ?? null,
    },
  };
  console.log("STATION_10", stations["10-close-fee"].status);

  if (!closeOk) {
    find({
      severity: "blocker",
      station: "10-close-fee",
      title: "Close / fee / disburse path incomplete",
      evidence: JSON.stringify(stations["10-close-fee"].evidence).slice(0, 2500),
    });
  }

  const allPass = ["5-buyer-readiness", "6-offers", "7-acceptance", "8-contract", "9-watchers", "10-close-fee"].every(
    (k) => stations[k]?.status === "PASS",
  );
  report.verdict = {
    continuousHistoryToDisbursedFee: allPass,
    stations: Object.fromEntries(Object.entries(stations).map(([k, v]) => [k, v.status])),
    blockers: findings.filter((f) => f.severity === "blocker"),
  };

  persist();
  console.log("\n======== STATION BOARD ========");
  for (const [k, v] of Object.entries(stations)) {
    console.log(v.status.padEnd(6), k);
  }
  console.log("\n======== FINDINGS ========");
  for (const f of findings) {
    console.log(`[${f.severity}] ${f.station}: ${f.title}`);
  }
  console.log("\nVERDICT", report.verdict);
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  find({ severity: "blocker", station: "runner", title: String(e), evidence: String(e?.stack ?? e) });
  persist();
  process.exit(1);
});
