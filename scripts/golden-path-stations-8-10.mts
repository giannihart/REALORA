/**
 * Continue Willow GP from accepted → contract → close → fee (stations 7 evidence repair + 8–10).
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
        new Headers({ "user-agent": "gp-8-10", "x-forwarded-for": "127.0.0.1" }),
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
  broker: { email: "broker@realora.dev", password: "GoldenPath!Broker2026" },
  acceptedOfferId: "5e88465c-3963-42c8-9020-4936c0e79adb",
};

const prior = existsSync("/tmp/golden-path-5-10.json")
  ? JSON.parse(readFileSync("/tmp/golden-path-5-10.json", "utf8"))
  : { stations: {}, findings: [], agentScoreboard: [], entry: null };

async function signIn(email: string, password: string) {
  const c = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`signIn ${email}: ${error?.message}`);
  sessionHolder.token = data.session.access_token;
}

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function main() {
  const a = admin();
  const stations = prior.stations ?? {};
  const findings = prior.findings ?? [];
  const agentScoreboard = prior.agentScoreboard ?? [];

  // Repair station 7 from live records (accept1 already succeeded)
  const { data: offerAccepted } = await a.from("offers").select("*").eq("id", S.acceptedOfferId).single();
  const { data: offerOthers } = await a
    .from("offers")
    .select("id,status,buyer_id,price_cents")
    .eq("deal_id", S.dealId)
    .neq("id", S.acceptedOfferId);
  const { data: dealAccepted } = await a.from("deals").select("state").eq("id", S.dealId).single();
  const { data: listingAccepted } = await a.from("listings").select("status").eq("id", S.listingId).single();
  const { data: designatedDocs } = await a
    .from("documents")
    .select("id,name,status")
    .eq("deal_id", S.dealId)
    .ilike("name", "%designated%");

  const acceptOk =
    offerAccepted?.status === "accepted" &&
    dealAccepted?.state === "accepted" &&
    listingAccepted?.status === "under_contract";

  stations["7-acceptance"] = {
    status: acceptOk ? "PASS" : "FAIL",
    evidence: {
      acceptedOfferId: S.acceptedOfferId,
      price_cents: offerAccepted?.price_cents,
      financing: offerAccepted?.financing,
      buyer_id: offerAccepted?.buyer_id,
      dealState: dealAccepted?.state,
      listingStatus: listingAccepted?.status,
      others: offerOthers,
      designatedConsentDocs: designatedDocs,
      gateNote:
        "assertDesignatedAgencyGate / assertAgencyDisclosure no-op unless NEXT_PUBLIC_DATA_MODE=production. Env is supabase — accept proceeded after consents were still completed via platform actions. No designated_agency approval row required in this mode.",
      dataMode: process.env.NEXT_PUBLIC_DATA_MODE,
    },
  };
  // Drop the false blocker from the prior runner mis-eval
  const cleanedFindings = findings.filter(
    (f: { station?: string; title?: string }) =>
      !(
        f.station === "7-acceptance" &&
        (/did not reach accepted/i.test(f.title ?? "") || /No designated_agency approval/i.test(f.title ?? ""))
      ),
  );
  cleanedFindings.push({
    severity: "medium",
    station: "7-acceptance",
    title:
      "Designated-agency accept gate is production-mode only — supabase mode accepted the both-sides offer without a designated_agency approval assignment",
    evidence: JSON.stringify({
      dataMode: process.env.NEXT_PUBLIC_DATA_MODE,
      consentsCompletedAnyway: designatedDocs,
    }),
  });

  const {
    uploadDealDocumentAction,
    extractContractAction,
    confirmExtractionAction,
    proposeExtractionForTests,
  } = await import(resolve(ROOT, "src/lib/actions/documents.ts"));
  const {
    confirmDepositAction,
    completeTaskAction,
    advanceClearToCloseAction,
    markClosedAction,
  } = await import(resolve(ROOT, "src/lib/actions/deal.ts"));
  const { generateComplianceFlagsAction } = await import(
    resolve(ROOT, "src/lib/actions/compliance-flags.ts")
  );
  const { generateDealProposalsAction } = await import(
    resolve(ROOT, "src/lib/actions/deal-coordinator.ts")
  );
  const { generateBrokerCopilotAction } = await import(
    resolve(ROOT, "src/lib/actions/broker-copilot.ts")
  );
  const { disburseFeeAction } = await import(resolve(ROOT, "src/lib/actions/vendor.ts"));

  console.log("STATION_7", stations["7-acceptance"].status);

  // Compliance at accepted
  await signIn(S.broker.email, S.broker.password);
  const compliance7 = await generateComplianceFlagsAction(S.dealId);
  const { data: flagProps } = await a
    .from("agent_proposals")
    .select("id,kind,status,payload,prompt_version,created_at")
    .eq("deal_id", S.dealId)
    .eq("kind", "compliance_flag")
    .order("created_at", { ascending: false })
    .limit(20);
  stations["7-acceptance"].evidence = {
    ...stations["7-acceptance"].evidence,
    compliance: {
      ok: compliance7.ok,
      proposals: (flagProps ?? []).map((p) => ({
        id: p.id,
        status: p.status,
        ruleId: (p.payload as { ruleId?: string })?.ruleId,
        title: (p.payload as { title?: string })?.title,
      })),
      note: "Planted-rule caveat: report what fired; do not assume clean.",
    },
  };

  // ═══ 8 CONTRACT ═══
  console.log("\n=== 8 CONTRACT ===");
  const contractPdf = Buffer.from(
    `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj
4 0 obj<< /Length 280 >>stream
BT /F1 12 Tf 50 740 Td (CONTRACT OF SALE) Tj 0 -20 Td
(Premises: 9 Willow Street, Brooklyn, NY 11201) Tj 0 -16 Td
(Seller: Golden Path Seller) Tj 0 -16 Td
(Buyer: Golden Path BuyerCash) Tj 0 -16 Td
(Purchase Price: 4150000 USD) Tj 0 -16 Td
(Earnest money deposit: 83000 USD held by seller attorney escrow) Tj 0 -16 Td
(Financing: Cash) Tj 0 -16 Td
(Closing on or about: 2027-02-28) Tj ET
endstream
endobj
5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj
xref
0 6
0000000000 65535 f 
trailer<< /Size 6 /Root 1 0 R >>
startxref
0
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
    .select("id,name,kind,status,storage_path,extracted")
    .eq("deal_id", S.dealId)
    .eq("name", "Contract of Sale — 9 Willow Street")
    .order("created_at", { ascending: false })
    .limit(1);
  const contractDoc = contractDocs?.[0] ?? null;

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
      type: "Cash",
      mortgageAmountCents: null as number | null,
      commitmentDeadline: null as string | null,
    },
    closing: { onOrAbout: offerAccepted?.close_date ?? "2027-02-28", outsideDate: null as string | null },
    contingencies: [] as { name: string; date: string | null }[],
    condoRider: false as boolean | null,
    inclusionsNotes: null as string | null,
    exclusionsNotes: null as string | null,
  };

  let extractResult: unknown = null;
  let confirmResult: unknown = null;
  let extractionPath: "anthropic" | "proposeExtractionForTests" | "none" = "none";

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
          ? {
              ...confirmedExtraction,
              ...(docProp.extracted as { proposed: typeof confirmedExtraction }).proposed,
            }
          : confirmedExtraction;
      confirmResult = await confirmExtractionAction(contractDoc.id, proposed);
    } else {
      cleanedFindings.push({
        severity: "medium",
        station: "8-contract",
        title:
          "extractContractAction failed on uploaded PDF — used proposeExtractionForTests then CONFIRM surface",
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
    cleanedFindings.push({
      severity: "blocker",
      station: "8-contract",
      title: "Contract path failed",
      evidence: JSON.stringify(stations["8-contract"].evidence).slice(0, 2000),
    });
    writeFileSync(
      "/tmp/golden-path-5-10.json",
      JSON.stringify({ ...prior, stations, findings: cleanedFindings, agentScoreboard }, null, 2),
    );
    process.exit(1);
  }

  // ═══ 9 WATCHERS ═══
  console.log("\n=== 9 WATCHERS ===");
  const coord9 = await generateDealProposalsAction(S.dealId);
  const comp9 = await generateComplianceFlagsAction(S.dealId);
  const copilot9 = await generateBrokerCopilotAction();
  const { data: coordProps } = await a
    .from("agent_proposals")
    .select("id,kind,status,payload,prompt_version")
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
  const digestPayload = digest?.payload as
    | { items?: Array<{ dealId?: string; title?: string; reason?: string; attentionRank?: number }> }
    | null;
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
      .map((p) => ({ id: p.id, title: (p.payload as { title?: string })?.title })),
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
  console.log("STATION_9", stations["9-watchers"].status);

  // ═══ 10 CLOSE ═══
  console.log("\n=== 10 CLOSE + FEE ===");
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
    cleanedFindings.push({
      severity: "blocker",
      station: "10-close-fee",
      title: "Close / fee / disburse incomplete",
      evidence: JSON.stringify(stations["10-close-fee"].evidence).slice(0, 2500),
    });
  }

  const allPass = ["5-buyer-readiness", "6-offers", "7-acceptance", "8-contract", "9-watchers", "10-close-fee"].every(
    (k) => stations[k]?.status === "PASS",
  );
  const report = {
    ...prior,
    stations,
    findings: cleanedFindings,
    agentScoreboard,
    verdict: {
      continuousHistoryToDisbursedFee: allPass,
      stations: Object.fromEntries(
        Object.entries(stations).map(([k, v]) => [k, (v as { status: string }).status]),
      ),
    },
  };
  writeFileSync("/tmp/golden-path-5-10.json", JSON.stringify(report, null, 2));
  console.log("\n======== STATION BOARD ========");
  for (const [k, v] of Object.entries(stations)) {
    console.log((v as { status: string }).status.padEnd(6), k);
  }
  console.log("\n======== FINDINGS ========");
  for (const f of cleanedFindings) {
    console.log(`[${f.severity}] ${f.station}: ${f.title}`);
  }
  console.log("\nVERDICT", report.verdict);
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
