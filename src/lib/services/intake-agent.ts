/**
 * Intake Agent — triage drafts only.
 * Facts carry provenance (intake_record | acris). Nothing is invented.
 * No price opinion. No tour/showing language.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { Actor } from "@/lib/actions/actor";
import type { Json, Tables } from "@/lib/database.types";
import { listingAgreementFullyExecuted } from "@/lib/documents/esign-meta";
import { formatMoney } from "@/lib/format";
import type { PropertyRecord } from "@/lib/services/acris-types";
import {
  INTAKE_AGENT_PROMPT_VERSION,
  type IntakeDiscrepancy,
  type IntakeFlowStage,
  type IntakeMissingItem,
  type IntakeProvenanceFact,
  type IntakeSummaryProposalPayload,
} from "@/lib/services/intake-agent-types";
import type {
  CommsDraftProposalPayload,
  TaskProposalPayload,
} from "@/lib/services/deal-coordinator-types";
import { completeCapability } from "@/lib/services/model-router";

export {
  INTAKE_AGENT_PROMPT_VERSION,
  type IntakeDiscrepancy,
  type IntakeFlowStage,
  type IntakeMissingItem,
  type IntakeProvenanceFact,
  type IntakeSummaryProposalPayload,
} from "@/lib/services/intake-agent-types";

type Admin = Actor["admin"];

export type IntakeAcrisFacts = {
  bbl: string | null;
  address: string | null;
  borough: string | null;
  propertyType: string | null;
  ownersOfRecord: string[];
  lastSaleDate: string | null;
  lastSaleAmountCents: number | null;
  lastDeedType: string | null;
  lastDeedDate: string | null;
  documentCount: number | null;
  openViolations: number | null;
};

export type IntakeRecord = {
  intakeId: string;
  dealId: string;
  dealState: Tables<"deals">["state"];
  listingId: string;
  listingStatus: string;
  address: string;
  neighborhood: string | null;
  city: string | null;
  borough: string | null;
  zip: string | null;
  priceCents: number;
  buyerAgentOffered: boolean;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  propertyType: string | null;
  description: string | null;
  mediaCount: number;
  mediaDate: string | null;
  mediaScheduledLabel: boolean;
  seller: {
    userId: string | null;
    name: string | null;
    email: string | null;
  };
  listingAgreement: {
    present: boolean;
    docId: string | null;
    status: string | null;
    fullyExecuted: boolean;
  };
  acris: IntakeAcrisFacts | null;
  acrisFetchedAt: string | null;
};

export type IntakeProposal =
  | { kind: "intake_summary"; payload: IntakeSummaryProposalPayload }
  | { kind: "task"; payload: TaskProposalPayload }
  | { kind: "comms_draft"; payload: CommsDraftProposalPayload };

export type IntakeGenerateResult = {
  record: IntakeRecord;
  snapshotHash: string;
  proposals: IntakeProposal[];
  reusedExisting: boolean;
  modelId: string | null;
  inputHash: string | null;
  existing: Tables<"agent_proposals">[];
};

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function hashIntakeSnapshot(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isListingAgreementDoc(doc: { name: string; kind?: string | null }) {
  return /listing agreement/i.test(doc.name);
}

export function acrisFactsFromPropertyRecord(record: PropertyRecord): IntakeAcrisFacts {
  return {
    bbl: record.bbl,
    address: record.normalizedAddress,
    borough: record.borough,
    propertyType: record.propertyType,
    ownersOfRecord: [...record.ownersOfRecord],
    lastSaleDate: record.lastSale?.date ?? null,
    lastSaleAmountCents: record.lastSale?.amountCents ?? null,
    lastDeedType: record.lastDeed?.type ?? null,
    lastDeedDate: record.lastDeed?.date ?? null,
    documentCount: record.documentCount,
    openViolations: record.openViolations,
  };
}

export function acrisFactsFromPayload(payload: Json | null | undefined): IntakeAcrisFacts | null {
  const extra = asRecord(payload);
  const bbl = typeof extra.bbl === "string" ? extra.bbl : null;
  const owners = Array.isArray(extra.ownersOfRecord)
    ? extra.ownersOfRecord.filter((v): v is string => typeof v === "string")
    : [];
  const lastSale =
    extra.lastSale && typeof extra.lastSale === "object" && !Array.isArray(extra.lastSale)
      ? (extra.lastSale as Record<string, unknown>)
      : null;
  const lastDeed =
    extra.lastDeed && typeof extra.lastDeed === "object" && !Array.isArray(extra.lastDeed)
      ? (extra.lastDeed as Record<string, unknown>)
      : null;
  if (!bbl && !owners.length && !lastSale && !lastDeed) return null;
  return {
    bbl,
    address: typeof extra.normalizedAddress === "string" ? extra.normalizedAddress : null,
    borough: typeof extra.borough === "string" ? extra.borough : null,
    propertyType: typeof extra.propertyType === "string" ? extra.propertyType : null,
    ownersOfRecord: owners,
    lastSaleDate: typeof lastSale?.date === "string" ? lastSale.date : null,
    lastSaleAmountCents:
      typeof lastSale?.amountCents === "number" ? lastSale.amountCents : null,
    lastDeedType: typeof lastDeed?.type === "string" ? lastDeed.type : null,
    lastDeedDate: typeof lastDeed?.date === "string" ? lastDeed.date : null,
    documentCount: typeof extra.documentCount === "number" ? extra.documentCount : null,
    openViolations: typeof extra.openViolations === "number" ? extra.openViolations : null,
  };
}

export function deriveIntakeStage(record: IntakeRecord): IntakeFlowStage {
  if (record.listingAgreement.fullyExecuted && record.mediaDate) {
    return "media_scheduled";
  }
  if (record.listingAgreement.fullyExecuted) return "agreement_executed";
  if (
    record.listingAgreement.present &&
    /awaiting|pending|seller.?signed|partial/i.test(record.listingAgreement.status ?? "")
  ) {
    return "agreement_signed_awaiting_countersign";
  }
  if (record.listingAgreement.present) return "awaiting_agreement";
  if (record.address.trim()) return "address_captured";
  return "address_captured";
}

export function evaluateIntakeGaps(record: IntakeRecord): {
  facts: IntakeProvenanceFact[];
  missing: IntakeMissingItem[];
  discrepancies: IntakeDiscrepancy[];
  stage: IntakeFlowStage;
} {
  const facts: IntakeProvenanceFact[] = [];
  const missing: IntakeMissingItem[] = [];
  const discrepancies: IntakeDiscrepancy[] = [];
  const stage = deriveIntakeStage(record);

  const pushIntake = (
    field: string,
    claim: string,
    value: string | number | boolean | null,
  ) => {
    facts.push({ claim, source: "intake_record", field, value });
  };
  const pushAcris = (
    field: string,
    claim: string,
    value: string | number | boolean | null,
  ) => {
    facts.push({ claim, source: "acris", field, value });
  };

  pushIntake("seller.name", `Seller name: ${record.seller.name ?? "missing"}`, record.seller.name);
  pushIntake(
    "seller.email",
    `Seller email: ${record.seller.email ?? "missing"}`,
    record.seller.email,
  );
  pushIntake("property.address", `Property address: ${record.address}`, record.address);
  pushIntake("deal.state", `Deal state: ${record.dealState}`, record.dealState);
  pushIntake("listing.status", `Listing status: ${record.listingStatus}`, record.listingStatus);
  pushIntake("intake.stage", `Intake flow stage: ${stage}`, stage);
  pushIntake(
    "listing.price_cents",
    record.priceCents > 0
      ? `Asking price on intake: ${formatMoney(record.priceCents / 100)}`
      : "Asking price on intake: missing",
    record.priceCents > 0 ? record.priceCents : null,
  );
  pushIntake(
    "listing.buyer_agent_offered",
    `Optional +1% co-broke elected: ${record.buyerAgentOffered ? "yes" : "no"}`,
    record.buyerAgentOffered,
  );
  pushIntake(
    "property.beds",
    record.beds != null ? `Beds on intake: ${record.beds}` : "Beds on intake: missing",
    record.beds,
  );
  pushIntake(
    "property.baths",
    record.baths != null ? `Baths on intake: ${record.baths}` : "Baths on intake: missing",
    record.baths,
  );
  pushIntake(
    "property.sqft",
    record.sqft != null && record.sqft > 0
      ? `Sqft on intake: ${record.sqft}`
      : "Sqft on intake: missing",
    record.sqft,
  );
  pushIntake(
    "property.year_built",
    record.yearBuilt != null
      ? `Year built on intake: ${record.yearBuilt}`
      : "Year built on intake: missing",
    record.yearBuilt,
  );
  pushIntake(
    "property.property_type",
    record.propertyType
      ? `Property type on intake: ${record.propertyType}`
      : "Property type on intake: missing",
    record.propertyType,
  );
  pushIntake(
    "documents.listing_agreement",
    record.listingAgreement.present
      ? `Listing agreement status: ${record.listingAgreement.status ?? "unknown"}`
      : "Listing agreement: missing",
    record.listingAgreement.status,
  );
  pushIntake(
    "listing.mediaDate",
    record.mediaDate
      ? `Realora-scheduled media date: ${record.mediaDate}`
      : "Realora-scheduled media date: missing",
    record.mediaDate,
  );
  pushIntake("listing.media_count", `Photos on file: ${record.mediaCount}`, record.mediaCount);

  if (record.acris) {
    if (record.acris.bbl) pushAcris("acris.bbl", `ACRIS BBL: ${record.acris.bbl}`, record.acris.bbl);
    if (record.acris.address) {
      pushAcris(
        "acris.address",
        `ACRIS normalized address: ${record.acris.address}`,
        record.acris.address,
      );
    }
    if (record.acris.borough) {
      pushAcris("acris.borough", `ACRIS borough: ${record.acris.borough}`, record.acris.borough);
    }
    if (record.acris.propertyType) {
      pushAcris(
        "acris.propertyType",
        `ACRIS property type: ${record.acris.propertyType}`,
        record.acris.propertyType,
      );
    }
    if (record.acris.ownersOfRecord.length) {
      pushAcris(
        "acris.ownersOfRecord",
        `ACRIS owners of record: ${record.acris.ownersOfRecord.join(", ")}`,
        record.acris.ownersOfRecord.join(", "),
      );
    }
    if (record.acris.lastSaleDate) {
      pushAcris(
        "acris.lastSale.date",
        `ACRIS last sale date: ${record.acris.lastSaleDate}`,
        record.acris.lastSaleDate,
      );
    }
    if (record.acris.lastSaleAmountCents != null) {
      pushAcris(
        "acris.lastSale.amountCents",
        `ACRIS last sale amount: ${formatMoney(record.acris.lastSaleAmountCents / 100)}`,
        record.acris.lastSaleAmountCents,
      );
    }
    if (record.acris.lastDeedType) {
      pushAcris(
        "acris.lastDeed.type",
        `ACRIS last deed type: ${record.acris.lastDeedType}`,
        record.acris.lastDeedType,
      );
    }
    if (record.acris.lastDeedDate) {
      pushAcris(
        "acris.lastDeed.date",
        `ACRIS last deed date: ${record.acris.lastDeedDate}`,
        record.acris.lastDeedDate,
      );
    }
  }

  if (!record.seller.name?.trim()) {
    missing.push({
      field: "seller.name",
      label: "Seller full name",
      why: "Profile name is blank on the intake party record.",
    });
  }
  if (!record.seller.email?.trim()) {
    missing.push({
      field: "seller.email",
      label: "Seller email",
      why: "Profile email is blank on the intake party record.",
    });
  }
  if (!(record.priceCents > 0)) {
    missing.push({
      field: "listing.price_cents",
      label: "Asking price",
      why: "No asking price is set on the draft listing (required before publish).",
    });
  }
  if (record.yearBuilt == null || record.yearBuilt <= 0) {
    missing.push({
      field: "property.year_built",
      label: "Year built",
      why: "Year built is missing from the intake property record.",
    });
  }
  if (record.sqft == null || record.sqft <= 0) {
    missing.push({
      field: "property.sqft",
      label: "Square footage",
      why: "Square footage is missing from the intake property record.",
    });
  }
  if (!record.propertyType?.trim()) {
    missing.push({
      field: "property.property_type",
      label: "Property type",
      why: "Property type is missing from the intake property record.",
    });
  }
  if (!record.listingAgreement.fullyExecuted) {
    missing.push({
      field: "documents.listing_agreement",
      label: "Listing agreement fully executed",
      why: record.listingAgreement.present
        ? `Agreement is present but status is ${record.listingAgreement.status ?? "unknown"}.`
        : "No listing agreement document is on file yet.",
    });
  }
  if (!record.mediaDate && !record.mediaScheduledLabel) {
    missing.push({
      field: "listing.mediaDate",
      label: "Realora-scheduled media date",
      why: "No Realora-scheduled media date is recorded on the intake.",
    });
  }
  if (record.mediaCount <= 0 && record.listingAgreement.fullyExecuted) {
    missing.push({
      field: "listing.media",
      label: "Listing photos",
      why: "Agreement is executed but no photos are on the draft listing yet.",
    });
  }

  if (record.acris?.address && record.address) {
    const intakeNorm = record.address.toLowerCase().replace(/\s+/g, " ").trim();
    const acrisNorm = record.acris.address.toLowerCase().replace(/\s+/g, " ").trim();
    if (intakeNorm && acrisNorm && !intakeNorm.includes(acrisNorm.split(",")[0] ?? "") && !acrisNorm.includes(intakeNorm.split(",")[0] ?? "")) {
      discrepancies.push({
        field: "property.address",
        intakeValue: record.address,
        acrisValue: record.acris.address,
      });
    }
  }
  if (record.acris?.borough && record.borough) {
    if (record.acris.borough.toLowerCase() !== record.borough.toLowerCase()) {
      discrepancies.push({
        field: "property.borough",
        intakeValue: record.borough,
        acrisValue: record.acris.borough,
      });
    }
  }
  if (record.acris?.propertyType && record.propertyType) {
    if (
      !record.acris.propertyType.toLowerCase().includes(record.propertyType.toLowerCase()) &&
      !record.propertyType.toLowerCase().includes(record.acris.propertyType.toLowerCase())
    ) {
      discrepancies.push({
        field: "property.property_type",
        intakeValue: record.propertyType,
        acrisValue: record.acris.propertyType,
      });
    }
  }
  if (record.acris?.ownersOfRecord.length && record.seller.name) {
    const seller = record.seller.name.toLowerCase();
    const ownerHit = record.acris.ownersOfRecord.some((owner) => {
      const o = owner.toLowerCase();
      return o.includes(seller) || seller.includes(o.split(" ")[0] ?? "");
    });
    if (!ownerHit) {
      discrepancies.push({
        field: "seller.name_vs_acris_owners",
        intakeValue: record.seller.name,
        acrisValue: record.acris.ownersOfRecord.join(", "),
      });
    }
  }

  return { facts, missing, discrepancies, stage };
}

function fallbackSummary(
  record: IntakeRecord,
  evaluated: ReturnType<typeof evaluateIntakeGaps>,
): string {
  const present = evaluated.facts
    .filter((f) => f.value != null && f.value !== "" && f.value !== false)
    .slice(0, 8)
    .map((f) => f.claim)
    .join(" ");
  const missing =
    evaluated.missing.length === 0
      ? "No chase-able fields are missing on this intake."
      : `Missing: ${evaluated.missing.map((m) => m.label).join("; ")}.`;
  const disc =
    evaluated.discrepancies.length === 0
      ? ""
      : ` Discrepancies flagged (not resolved): ${evaluated.discrepancies
          .map((d) => `${d.field} intake=${d.intakeValue} acris=${d.acrisValue}`)
          .join("; ")}.`;
  return `Intake triage for ${record.address}. Stage: ${evaluated.stage}. ${present} ${missing}${disc}`;
}

function fallbackComms(
  record: IntakeRecord,
  missing: IntakeMissingItem[],
): string {
  const name = record.seller.name?.trim() ? ` ${record.seller.name.trim()}` : "";
  const next =
    "Next step in the Realora flow is the listing agreement, then the seller portal, then Realora-scheduled media.";
  if (!missing.length) {
    return `Hi${name}, thanks for submitting ${record.address}. We have what we need on file for this pass. ${next}`;
  }
  const asks = missing.map((m) => m.label).join(", ");
  return `Hi${name}, thanks for submitting ${record.address}. ${next} To keep prep moving, please send: ${asks}.`;
}

async function draftIntakeCopy(
  record: IntakeRecord,
  evaluated: ReturnType<typeof evaluateIntakeGaps>,
): Promise<{
  summary: string | null;
  firstResponse: string | null;
  modelId: string | null;
  inputHash: string | null;
}> {
  const system = `You draft AE-facing intake triage copy and a seller first-response draft.
Return ONLY JSON: { "summary": string, "firstResponse": string }.
Rules:
- Use only FACTS, MISSING, DISCREPANCIES, and STAGE supplied. Do not invent dollar figures, dates, owners, beds, baths, sqft, or addresses.
- Every factual claim in the summary must come from FACTS.
- If MISSING is empty, the firstResponse asks for nothing extra.
- If MISSING has items, ask only for those labels.
- Always name the real next step in the firstResponse: listing agreement → seller portal → Realora-scheduled media (photography/media). Do not invent other steps.
- Never give a price opinion or suggest a list/asking price.
- Never mention a tour, showing, walkthrough visit, open house, or scheduling a visit. Media is Realora-scheduled photography/media only.
- Summaries and drafts state facts and requests only — never mention the agent's own constraints, rules, or instructions.
- Keep summary under 180 words and firstResponse under 120 words.`;

  const user = `ADDRESS: ${record.address}
STAGE: ${evaluated.stage}
FACTS:
${JSON.stringify(evaluated.facts, null, 2)}
MISSING:
${JSON.stringify(evaluated.missing, null, 2)}
DISCREPANCIES:
${JSON.stringify(evaluated.discrepancies, null, 2)}`;

  try {
    const completed = await completeCapability({
      capability: "draft",
      promptVersion: INTAKE_AGENT_PROMPT_VERSION,
      system,
      user,
      maxTokens: 1600,
      meta: { role: "intake-agent", dealId: record.dealId, intakeId: record.intakeId },
    });
    const parsed = parseJsonObject(completed.text);
    return {
      summary:
        parsed && typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : null,
      firstResponse:
        parsed && typeof parsed.firstResponse === "string" && parsed.firstResponse.trim()
          ? parsed.firstResponse.trim()
          : null,
      modelId: completed.modelId,
      inputHash: completed.inputHash,
    };
  } catch {
    return { summary: null, firstResponse: null, modelId: null, inputHash: null };
  }
}

export async function composeIntakeForRecord(
  record: IntakeRecord,
): Promise<{ proposals: IntakeProposal[]; modelId: string | null; inputHash: string | null }> {
  const evaluated = evaluateIntakeGaps(record);
  const drafted = await draftIntakeCopy(record, evaluated);
  const summaryNarrative = drafted.summary ?? fallbackSummary(record, evaluated);
  const firstResponse = drafted.firstResponse ?? fallbackComms(record, evaluated.missing);

  const proposals: IntakeProposal[] = [
    {
      kind: "intake_summary",
      payload: {
        shape: "intake_summary",
        narrative: summaryNarrative,
        stage: evaluated.stage,
        facts: evaluated.facts,
        missing: evaluated.missing,
        discrepancies: evaluated.discrepancies,
      },
    },
  ];

  for (const item of evaluated.missing) {
    proposals.push({
      kind: "task",
      payload: {
        title: `Intake: chase ${item.label}`,
        why: item.why,
        dueContext: null,
        ownerRole: "broker_of_record",
        evidence: [
          `intake.id=${record.intakeId}`,
          `missing.field=${item.field}`,
          `deal.state=${record.dealState}`,
          `address=${record.address}`,
        ],
      },
    });
  }

  proposals.push({
    kind: "comms_draft",
    payload: {
      recipientRole: "seller",
      recipientUserId: record.seller.userId,
      recipientName: record.seller.name,
      channel: "portal_message",
      threadKey: "seller",
      subject: null,
      body: firstResponse,
      evidence: [
        `intake.id=${record.intakeId}`,
        `missing.count=${evaluated.missing.length}`,
        `stage=${evaluated.stage}`,
        `address=${record.address}`,
      ],
    },
  });

  return {
    proposals,
    modelId: drafted.modelId,
    inputHash: drafted.inputHash,
  };
}

export async function loadIntakeRecord(
  admin: Admin,
  intakeId: string,
): Promise<{ record: IntakeRecord; snapshotHash: string }> {
  const { data: deal } = await admin.from("deals").select("*").eq("id", intakeId).maybeSingle();
  if (!deal) throw new Error(`Intake deal not found: ${intakeId}`);

  const { data: listing } = await admin
    .from("listings")
    .select("*")
    .eq("id", deal.listing_id)
    .maybeSingle();
  if (!listing) throw new Error(`Listing not found for intake ${intakeId}`);

  const { data: property } = await admin
    .from("properties")
    .select("*")
    .eq("id", listing.property_id)
    .maybeSingle();
  if (!property) throw new Error(`Property not found for intake ${intakeId}`);

  const [{ data: parties }, { data: documents }] = await Promise.all([
    admin.from("deal_parties").select("*").eq("deal_id", deal.id),
    admin
      .from("documents")
      .select("id, name, kind, status, extracted")
      .eq("deal_id", deal.id)
      .neq("status", "deleted"),
  ]);

  const sellerParty =
    (parties ?? []).find((p) => p.role === "seller" || p.role === "co_seller") ?? null;
  const { data: sellerProfile } = sellerParty
    ? await admin
        .from("profiles")
        .select("id, full_name, email")
        .eq("id", sellerParty.user_id)
        .maybeSingle()
    : { data: null };

  const agreement =
    (documents ?? []).find(isListingAgreementDoc) ?? null;
  const extra = asRecord(property.acris_payload);
  const mediaDate = typeof extra.mediaDate === "string" ? extra.mediaDate : null;
  const stagingLabels = Array.isArray(extra.stagingLabels)
    ? extra.stagingLabels.filter((v): v is string => typeof v === "string")
    : [];
  const media = Array.isArray(listing.media) ? listing.media : [];

  // Reuse the platform ACRIS result already stored on the property — do not
  // re-fetch during generation (lookupProperty can write cache; generation
  // must not mutate outside proposals + events).
  const acris = acrisFactsFromPayload(property.acris_payload);

  const record: IntakeRecord = {
    intakeId: deal.id,
    dealId: deal.id,
    dealState: deal.state,
    listingId: listing.id,
    listingStatus: listing.status,
    address: property.address_line,
    neighborhood: typeof extra.neighborhood === "string" ? extra.neighborhood : null,
    city: property.city,
    borough: property.borough,
    zip: property.zip,
    priceCents: Number(listing.price_cents ?? 0),
    buyerAgentOffered: Boolean(listing.buyer_agent_offered),
    beds: property.beds,
    baths: property.baths != null ? Number(property.baths) : null,
    sqft: property.sqft,
    yearBuilt: property.year_built,
    propertyType: property.property_type,
    description: listing.description,
    mediaCount: media.length,
    mediaDate,
    mediaScheduledLabel: stagingLabels.some((label) => /media scheduled/i.test(label)),
    seller: {
      userId: sellerParty?.user_id ?? listing.seller_id ?? null,
      name: sellerProfile?.full_name ?? null,
      email: sellerProfile?.email ?? null,
    },
    listingAgreement: {
      present: Boolean(agreement),
      docId: agreement?.id ?? null,
      status: agreement?.status ?? null,
      fullyExecuted: listingAgreementFullyExecuted(agreement?.status),
    },
    acris,
    acrisFetchedAt: property.acris_fetched_at,
  };

  const snapshotHash = hashIntakeSnapshot({
    dealState: record.dealState,
    listingStatus: record.listingStatus,
    priceCents: record.priceCents,
    buyerAgentOffered: record.buyerAgentOffered,
    address: record.address,
    beds: record.beds,
    baths: record.baths,
    sqft: record.sqft,
    yearBuilt: record.yearBuilt,
    propertyType: record.propertyType,
    mediaCount: record.mediaCount,
    mediaDate: record.mediaDate,
    agreement: record.listingAgreement,
    seller: record.seller,
    acris: record.acris,
  });

  return { record, snapshotHash };
}

export async function composeIntakeProposals(
  admin: Admin,
  intakeId: string,
): Promise<IntakeGenerateResult> {
  const { record, snapshotHash } = await loadIntakeRecord(admin, intakeId);

  const { data: existingOpen, error: existingErr } = await admin
    .from("agent_proposals")
    .select("*")
    .eq("deal_id", record.dealId)
    .eq("status", "proposed")
    .eq("snapshot_hash", snapshotHash)
    .eq("prompt_version", INTAKE_AGENT_PROMPT_VERSION);

  if (!existingErr && existingOpen && existingOpen.length > 0) {
    return {
      record,
      snapshotHash,
      proposals: existingOpen.map((row) => ({
        kind: row.kind as IntakeProposal["kind"],
        payload: row.payload as never,
      })),
      reusedExisting: true,
      modelId: existingOpen[0]?.model_id ?? null,
      inputHash: existingOpen[0]?.input_hash ?? null,
      existing: existingOpen,
    };
  }

  const composed = await composeIntakeForRecord(record);
  return {
    record,
    snapshotHash,
    proposals: composed.proposals,
    reusedExisting: false,
    modelId: composed.modelId,
    inputHash: composed.inputHash,
    existing: [],
  };
}

export function intakePayloadToJson(
  payload: IntakeSummaryProposalPayload | TaskProposalPayload | CommsDraftProposalPayload,
): Json {
  return JSON.parse(JSON.stringify(payload)) as Json;
}
