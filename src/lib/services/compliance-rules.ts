/**
 * Deterministic compliance rules over a deal record.
 * Code decides whether a flag exists; the model only explains it later.
 */
import {
  isAcknowledgedDocument,
  isBothSidesOpportunity,
  isDesignatedConsentDoc,
} from "@/lib/compliance/gates";
import { listingAgreementFullyExecuted } from "@/lib/documents/esign-meta";
import type { Json, Tables } from "@/lib/database.types";

export type ComplianceSeverity = "low" | "medium" | "high" | "critical";

export type ComplianceFinding = {
  ruleId: string;
  severity: ComplianceSeverity;
  finding: string;
  evidence: string[];
  remediationHint: string;
};

export type ComplianceDealRecord = {
  dealId: string;
  state: Tables<"deals">["state"];
  parties: Tables<"deal_parties">[];
  documents: Pick<
    Tables<"documents">,
    "id" | "name" | "kind" | "status" | "extracted" | "uploader_id"
  >[];
  offers: Tables<"offers">[];
  tasks: Pick<Tables<"tasks">, "id" | "title" | "status" | "due_date">[];
  listing: { id: string; buyer_agent_offered: boolean } | null;
  property: { id: string; year_built: number | null; address_line: string | null } | null;
  verificationsByUserId: Record<
    string,
    Pick<
      Tables<"verifications">,
      | "user_id"
      | "funds_status"
      | "preapproval_status"
      | "tier"
      | "id_status"
      | "method"
    >
  >;
  moneyEvents: Pick<Tables<"money_events">, "id" | "kind" | "status" | "note">[];
};

const DEAL_ORDER: Tables<"deals">["state"][] = [
  "intake",
  "prep",
  "live",
  "tours_offers",
  "accepted",
  "contract",
  "in_contract",
  "diligence",
  "clear_to_close",
  "closing",
  "post_close",
];

export function dealStateAtLeast(
  state: Tables<"deals">["state"],
  min: Tables<"deals">["state"],
): boolean {
  if (state === "fell_through") return false;
  return DEAL_ORDER.indexOf(state) >= DEAL_ORDER.indexOf(min);
}

function asRecord(value: Json | null | undefined): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function isListingAgreementDoc(doc: { name: string; kind?: string | null }) {
  return /listing agreement/i.test(doc.name);
}

function hasDocMatching(
  docs: ComplianceDealRecord["documents"],
  re: RegExp,
): { present: boolean; id?: string; status?: string | null } {
  const hit = docs.find((d) => re.test(d.name));
  if (!hit) return { present: false };
  return { present: true, id: hit.id, status: hit.status };
}

function designatedConsentsFromDocs(docs: ComplianceDealRecord["documents"]) {
  const sellerDoc = docs.find((d) => isDesignatedConsentDoc(d, "seller")) ?? null;
  const buyerDoc = docs.find((d) => isDesignatedConsentDoc(d, "buyer")) ?? null;
  const combined =
    docs.find((d) => /dual \/ designated agency consent/i.test(d.name)) ?? null;
  if (sellerDoc || buyerDoc) {
    return {
      seller: sellerDoc ? isAcknowledgedDocument(sellerDoc) : false,
      buyer: buyerDoc ? isAcknowledgedDocument(buyerDoc) : false,
      sellerDocId: sellerDoc?.id ?? null,
      buyerDocId: buyerDoc?.id ?? null,
    };
  }
  if (combined) {
    const extra = asRecord(combined.extracted);
    return {
      seller: Boolean(extra.seller_acknowledged_at),
      buyer: Boolean(extra.buyer_acknowledged_at),
      sellerDocId: combined.id,
      buyerDocId: combined.id,
    };
  }
  return { seller: false, buyer: false, sellerDocId: null, buyerDocId: null };
}

/** rule_id → versioned id used in payloads and precision queries. */
export const COMPLIANCE_RULES = {
  listingAgreementExecution: "listing_agreement_execution.v1",
  designatedAgencyConsent: "designated_agency_consent.v1",
  leadPaintDisclosure: "lead_paint_disclosure.v1",
  propertyConditionDisclosure: "property_condition_disclosure.v1",
  verificationIntegrity: "verification_integrity.v1",
  cobrokeInconsistency: "cobroke_inconsistency.v1",
  contractDateCoverage: "contract_date_coverage.v1",
  platformHoldsFunds: "platform_holds_funds.v1",
} as const;

export function evaluateComplianceRules(
  record: ComplianceDealRecord,
): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];
  const address = record.property?.address_line ?? record.dealId.slice(0, 8);

  // 1) Listing agreement not fully executed past intake
  if (dealStateAtLeast(record.state, "prep")) {
    const agreements = record.documents.filter(isListingAgreementDoc);
    const fully = agreements.find((d) => listingAgreementFullyExecuted(d.status));
    if (!fully) {
      const statuses = agreements.map((d) => `${d.id}:${d.status ?? "null"}`).join(",") || "none";
      findings.push({
        ruleId: COMPLIANCE_RULES.listingAgreementExecution,
        severity: "high",
        finding: `Listing agreement is not fully executed while deal is past intake (${record.state}).`,
        evidence: [
          `deal.state=${record.state}`,
          `address=${address}`,
          `listing_agreement_docs=${statuses}`,
        ],
        remediationHint: "Complete brokerage countersign so status is Fully executed.",
      });
    }
  }

  // 2) Both-sides without designated-agency consent
  const acceptedOrOpen = record.offers.find((o) =>
    ["accepted", "new", "under_review", "countered"].includes(o.status),
  );
  const bothSides = isBothSidesOpportunity(record.parties, acceptedOrOpen ?? null);
  if (bothSides && dealStateAtLeast(record.state, "accepted")) {
    const consents = designatedConsentsFromDocs(record.documents);
    if (!consents.seller || !consents.buyer) {
      findings.push({
        ruleId: COMPLIANCE_RULES.designatedAgencyConsent,
        severity: "high",
        finding:
          "Both-sides (Realora buyer) deal lacks designated-agency consent from seller and/or buyer.",
        evidence: [
          `deal.state=${record.state}`,
          `both_sides=true`,
          `consent.seller=${consents.seller}`,
          `consent.buyer=${consents.buyer}`,
          `seller_doc=${consents.sellerDocId ?? "missing"}`,
          `buyer_doc=${consents.buyerDocId ?? "missing"}`,
        ],
        remediationHint: "Collect and acknowledge seller and buyer designated-agency consents.",
      });
    }
  }

  // 3) Lead-based paint (pre-1978) once accepted+
  const yearBuilt = record.property?.year_built ?? null;
  if (
    yearBuilt != null &&
    yearBuilt > 0 &&
    yearBuilt < 1978 &&
    dealStateAtLeast(record.state, "accepted")
  ) {
    const lead = hasDocMatching(record.documents, /lead[- ]based paint/i);
    if (!lead.present) {
      findings.push({
        ruleId: COMPLIANCE_RULES.leadPaintDisclosure,
        severity: "high",
        finding: `Lead-based paint disclosure missing for pre-1978 property (year_built=${yearBuilt}).`,
        evidence: [
          `deal.state=${record.state}`,
          `property.year_built=${yearBuilt}`,
          `lead_doc=missing`,
        ],
        remediationHint: "Upload / acknowledge the lead-based paint disclosure in the vault.",
      });
    }
  }

  // 4) Property condition disclosure once accepted+
  if (dealStateAtLeast(record.state, "accepted")) {
    const pcd = hasDocMatching(record.documents, /property condition disclosure/i);
    if (!pcd.present) {
      findings.push({
        ruleId: COMPLIANCE_RULES.propertyConditionDisclosure,
        severity: "medium",
        finding: "Property Condition Disclosure Statement missing from the vault.",
        evidence: [`deal.state=${record.state}`, `pcd_doc=missing`],
        remediationHint: "Add the Property Condition Disclosure Statement to Documents.",
      });
    }
  }

  // 5) Verification integrity — surface claim without backing record
  for (const offer of record.offers) {
    const extra = asRecord(offer.contingencies);
    const tier =
      typeof extra.verification_tier === "string"
        ? extra.verification_tier
        : typeof extra.verification_tier === "number"
          ? String(extra.verification_tier)
          : null;
    const claimsVerified =
      offer.verified_funds === true ||
      (tier != null && tier !== "0" && tier.toLowerCase() !== "self_reported");
    if (!claimsVerified) continue;
    const buyerId = offer.buyer_id;
    const ver = buyerId ? record.verificationsByUserId[buyerId] : undefined;
    const fundsOk =
      ver?.funds_status === "verified" || ver?.funds_status === "confirmed";
    const preOk = ver?.preapproval_status === "verified";
    const backed = Boolean(ver && (fundsOk || preOk));
    if (!backed) {
      findings.push({
        ruleId: COMPLIANCE_RULES.verificationIntegrity,
        severity: "critical",
        finding:
          "Offer shows a verification claim (badge/funds) without a backing verifications record.",
        evidence: [
          `offer.id=${offer.id}`,
          `offer.verified_funds=${offer.verified_funds}`,
          `offer.verification_tier=${tier ?? "null"}`,
          `buyer_id=${buyerId ?? "null"}`,
          `verifications.funds_status=${ver?.funds_status ?? "missing"}`,
          `verifications.preapproval_status=${ver?.preapproval_status ?? "missing"}`,
        ],
        remediationHint:
          "Clear the offer claim or complete AE funds/pre-approval confirmation for this buyer.",
      });
    }
  }

  // 6) Co-broke inconsistency
  if (record.listing) {
    const offered = Boolean(record.listing.buyer_agent_offered);
    for (const offer of record.offers) {
      const extra = asRecord(offer.contingencies);
      const hasAgent = extra.has_agent === true;
      const cobrokeInTerms =
        extra.cobroke_pct === 1 ||
        extra.cobroke_offered === true ||
        extra.buyer_agent_fee_pct === 1;
      if (hasAgent && !offered) {
        findings.push({
          ruleId: COMPLIANCE_RULES.cobrokeInconsistency,
          severity: "medium",
          finding:
            "Offer carries a buyer's agent but the seller listing did not elect the optional +1% co-broke.",
          evidence: [
            `listing.id=${record.listing.id}`,
            `listing.buyer_agent_offered=${offered}`,
            `offer.id=${offer.id}`,
            `offer.has_agent=true`,
            `offer.status=${offer.status}`,
          ],
          remediationHint:
            "Align listing co-broke election with the offer's buyer-agent attachment, or correct the offer.",
        });
      } else if (
        offered &&
        offer.status === "accepted" &&
        hasAgent &&
        !cobrokeInTerms
      ) {
        findings.push({
          ruleId: COMPLIANCE_RULES.cobrokeInconsistency,
          severity: "medium",
          finding:
            "Seller elected the optional +1% co-broke, but the accepted offer's terms do not reflect it.",
          evidence: [
            `listing.id=${record.listing.id}`,
            `listing.buyer_agent_offered=true`,
            `offer.id=${offer.id}`,
            `offer.status=accepted`,
            `offer.has_agent=true`,
            `offer.cobroke_in_terms=false`,
          ],
          remediationHint:
            "Record the elected co-broke on the accepted offer terms (cobroke_pct=1) or correct the election.",
        });
      }
    }
  }

  // 7) Contract-date exposure without task coverage
  for (const doc of record.documents) {
    const root = asRecord(doc.extracted);
    if (root.status !== "confirmed") continue;
    const confirmed =
      root.confirmed && typeof root.confirmed === "object" && !Array.isArray(root.confirmed)
        ? asRecord(root.confirmed as Json)
        : null;
    if (!confirmed) continue;
    const financing = asRecord(confirmed.financing as Json | undefined);
    const closing = asRecord(confirmed.closing as Json | undefined);
    const commitment =
      typeof financing.commitmentDeadline === "string" ? financing.commitmentDeadline : null;
    const onOrAbout = typeof closing.onOrAbout === "string" ? closing.onOrAbout : null;
    const outside = typeof closing.outsideDate === "string" ? closing.outsideDate : null;
    const needed: { label: string; date: string; match: RegExp }[] = [];
    if (commitment) {
      needed.push({
        label: "mortgage commitment",
        date: commitment,
        match: /mortgage commitment/i,
      });
    }
    if (onOrAbout || outside) {
      needed.push({
        label: "closing",
        date: outside ?? onOrAbout!,
        match: /closing/i,
      });
    }
    for (const need of needed) {
      const covered = record.tasks.some(
        (t) => need.match.test(t.title) && t.status !== "skipped",
      );
      if (!covered) {
        findings.push({
          ruleId: COMPLIANCE_RULES.contractDateCoverage,
          severity: "medium",
          finding: `Extracted ${need.label} date ${need.date} has no corresponding open/covered task.`,
          evidence: [
            `document.id=${doc.id}`,
            `extracted.${need.label}=${need.date}`,
            `tasks.matching=none`,
          ],
          remediationHint: `Add a task covering the ${need.label} deadline ${need.date}.`,
        });
      }
    }
  }

  // 8) Platform holds client funds — must be impossible; firing = data bug
  for (const ev of record.moneyEvents) {
    const note = (ev.note ?? "").toLowerCase();
    const claimsPlatformHold =
      /(realora|platform).{0,40}(hold|holds|holding|escrow|custody)/i.test(ev.note ?? "") ||
      (ev.kind === "emd" &&
        /held by realora|realora escrow|platform escrow/i.test(ev.note ?? ""));
    if (claimsPlatformHold) {
      findings.push({
        ruleId: COMPLIANCE_RULES.platformHoldsFunds,
        severity: "critical",
        finding:
          "Data bug: a money_events row implies the platform holds client/escrow funds. That must be impossible.",
        evidence: [
          `money_event.id=${ev.id}`,
          `money_event.kind=${ev.kind}`,
          `money_event.status=${ev.status}`,
          `money_event.note=${ev.note ?? ""}`,
        ],
        remediationHint:
          "Correct the money_events note/status. Deposits are held by the seller's attorney's escrow only.",
      });
    }
    void note;
  }

  return findings;
}
