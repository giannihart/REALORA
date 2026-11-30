"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DisclosureChevron } from "@/components/ui/DisclosureChevron";
import { BuyingPowerCard } from "@/components/portal/BuyingPowerCard";
import { Timeline } from "@/components/portal/Timeline";
import { LenderQuestionnaire } from "@/components/mortgage/LenderQuestionnaire";
import { MortgageCalculator } from "@/components/property/MortgageCalculator";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { getLenderPacketAction } from "@/lib/actions/lender-packet";
import {
  activeBuyerOffer,
  depositStatus,
  financingStagesFor,
  fundsLeadStatus,
  isCashPath,
  nextFinancingMilestone,
  preapprovalLeadStatus,
  sellerBadgeLine,
  sellerRaiseLine,
  verifiedDateLabel,
} from "@/lib/buyer-financing";
import { atLeast } from "@/lib/deal-machine";
import { mocksAllowed } from "@/lib/data/mode";
import { useAppData } from "@/lib/data/use-app-data";
import { formatMoney } from "@/lib/format";
import { roleLabel } from "@/lib/invite-roles";
import type { LenderPacketBuyerStatus } from "@/lib/lender-packet/types";
import type { DocumentItem, Offer } from "@/lib/types";

/** Demo/screenshot previews only, never available in production. */
function previewOffer(base: Offer | undefined, preview: string | null): Offer | undefined {
  if (!base || !mocksAllowed() || !preview) return base;
  if (preview === "financed" || preview === "financed-review") {
    return {
      ...base,
      financing: "Jumbo",
      downPercent: 30,
      verifiedFunds: false,
      verificationTier: "self_reported",
    };
  }
  if (preview === "cash-review") {
    return {
      ...base,
      financing: "Cash",
      downPercent: 100,
      verifiedFunds: false,
      verificationTier: "self_reported",
    };
  }
  return base;
}

function previewDocs(
  docs: DocumentItem[],
  preview: string | null,
): DocumentItem[] {
  if (!mocksAllowed() || !preview) return docs;
  if (preview === "cash-review") {
    return [
      ...docs,
      {
        id: "preview-pof",
        name: "Proof of funds",
        group: "Closing",
        uploadedBy: "You",
        date: "2026-11-03",
        status: "For review",
        body: "",
        role: "buyer",
        visibility: "buyer_side",
      },
    ];
  }
  if (preview === "financed-review") {
    return [
      ...docs,
      {
        id: "preview-pre",
        name: "Pre-approval letter",
        group: "Closing",
        uploadedBy: "You",
        date: "2026-11-03",
        status: "For review",
        body: "",
        role: "buyer",
        visibility: "buyer_side",
      },
    ];
  }
  return docs;
}

export function BuyerFinancingBoard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preview = searchParams.get("preview");
  const deal = useAppData((s) => s.deal);
  const listings = useAppData((s) => s.listings);
  const offers = useAppData((s) => s.offers);
  const documents = useAppData((s) => s.documents);
  const dealRoster = useAppData((s) => s.dealRoster ?? []);
  const user = useAppData((s) => s.user);

  const offer = useMemo(
    () => previewOffer(activeBuyerOffer(offers), preview),
    [offers, preview],
  );
  const docs = useMemo(() => previewDocs(documents, preview), [documents, preview]);
  const cash =
    isCashPath(offer) || (!offer && user.financingPath === "cash");
  const listing = listings.find((l) => l.id === deal.listingId);
  const price = offer?.price ?? listing?.price ?? 0;
  const downPercent = offer?.downPercent ?? 20;

  const stages = useMemo(
    () => financingStagesFor(deal, offer, docs),
    [deal, offer, docs],
  );
  const nextMilestone = useMemo(
    () => nextFinancingMilestone(deal, offer, docs),
    [deal, offer, docs],
  );

  const fundsStatus = fundsLeadStatus(offer, docs);
  const preStatus = preapprovalLeadStatus(offer, docs, user.preapprovalStatus);
  const deposit = depositStatus(deal);
  const verifiedOn = verifiedDateLabel(offer, docs);

  const lender = dealRoster.find((p) => p.role === "lender");
  const [calcOpen, setCalcOpen] = useState(false);
  const [questionnaireOpen, setQuestionnaireOpen] = useState(false);
  const [packetInfo, setPacketInfo] = useState<{
    lenderName: string;
    date: string;
    status: LenderPacketBuyerStatus;
  } | null>(null);
  const offerAccepted =
    offer?.status === "Accepted" || atLeast(deal.state, "ACCEPTED");

  useEffect(() => {
    if (searchParams.get("lenderPacket") === "1") setQuestionnaireOpen(true);
  }, [searchParams]);

  useEffect(() => {
    let cancelled = false;
    void getLenderPacketAction().then((result) => {
      if (cancelled || !result.ok || !result.data.packet || !result.data.buyerStatus) {
        return;
      }
      const p = result.data.packet;
      setPacketInfo({
        lenderName: p.lenderName,
        date: (p.sentAt ?? p.createdAt).slice(0, 10),
        status: result.data.buyerStatus,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [questionnaireOpen]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-sans text-2xl font-semibold tracking-tight text-forest">Financing</h1>
      </div>

      {/* 1. Lead card */}
      <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          {cash ? (
            <>
              <h2 className="text-lg font-semibold tracking-tight text-forest">
                You&apos;re buying with cash.
              </h2>
              <dl className="mt-4 divide-y divide-line text-sm">
                <div className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
                  <dt className="shrink-0 text-muted">Funds verification</dt>
                  <dd className="text-right font-medium text-forest">
                    {fundsStatus === "Verified" ? (
                      <>
                        Verified ✓
                        {verifiedOn ? (
                          <span className="ml-1.5 font-normal text-muted">
                            {verifiedOn}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      fundsStatus
                    )}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="shrink-0 text-muted">Deposit (EMD)</dt>
                  <dd className="text-right font-medium text-forest">
                    {offer ? formatMoney(offer.emd) : "-"}
                    <span className="ml-1.5 font-normal text-muted">
                      · {deposit}
                    </span>
                  </dd>
                </div>
              </dl>
              {fundsStatus === "Not verified" ? (
                <div className="mt-4 border-t border-line pt-4">
                  <Button
                    href="/portal/buyer/documents?need=proof-of-funds"
                    variant="lime"
                    className="rounded-full"
                  >
                    Verify your funds
                  </Button>
                </div>
              ) : null}
              <p className="mt-4 text-xs leading-5 text-muted">
                Closing funds are confirmed the same way. Wire instructions never
                arrive by email — they&apos;re confirmed inside the platform.
              </p>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold tracking-tight text-forest">
                You&apos;re financing this purchase.
              </h2>
              <dl className="mt-4 divide-y divide-line text-sm">
                <div className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
                  <dt className="shrink-0 text-muted">Lender</dt>
                  <dd className="text-right font-medium text-forest">
                    {lender
                      ? `${lender.name}${lender.role ? ` · ${roleLabel(lender.role)}` : ""}`
                      : "None yet"}
                  </dd>
                </div>
                {packetInfo ? (
                  <div className="flex items-baseline justify-between gap-4 py-3">
                    <dt className="shrink-0 text-muted">Packet sent</dt>
                    <dd className="text-right font-medium text-forest">
                      {packetInfo.date}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="shrink-0 text-muted">Loan shape</dt>
                  <dd className="text-right font-medium text-forest">
                    {offer
                      ? `${formatMoney(offer.price)} · ${offer.downPercent}% down · ${offer.financing}`
                      : "—"}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="shrink-0 text-muted">Pre-approval</dt>
                  <dd className="text-right font-medium text-forest">
                    {preStatus === "Verified" ? (
                      <>
                        Verified ✓
                        {verifiedOn ? (
                          <span className="ml-1.5 font-normal text-muted">
                            {verifiedOn}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      preStatus
                    )}
                  </dd>
                </div>
                {nextMilestone ? (
                  <div className="flex items-baseline justify-between gap-4 py-3 last:pb-0">
                    <dt className="shrink-0 text-muted">Next milestone</dt>
                    <dd className="text-right font-medium text-forest">
                      {nextMilestone.title}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {preStatus === "Not verified" || preStatus === "Under review" ? (
                <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                  {preStatus !== "Under review" && !packetInfo ? (
                    <Button
                      type="button"
                      variant="lime"
                      className="rounded-full"
                      onClick={() => setQuestionnaireOpen(true)}
                    >
                      Find a lender
                    </Button>
                  ) : null}
                  <Button
                    href="/portal/buyer/documents?need=pre-approval"
                    variant={
                      packetInfo || preStatus === "Under review"
                        ? "lime"
                        : "outline"
                    }
                    className="rounded-full"
                  >
                    Upload pre-approval letter
                  </Button>
                </div>
              ) : null}
            </>
          )}
      </section>

      {/* 2. Milestones */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-forest">Financing milestones</h2>
        <Timeline stages={stages} readOnly />
      </section>

      {offer ? (
        <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <p className="text-xs font-medium text-muted">
            What sellers see
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone="dark">{sellerBadgeLine(offer)}</Badge>
          </div>
          <p className="mt-2 text-xs leading-5 text-forest/75">{sellerRaiseLine(offer)}</p>
        </section>
      ) : null}

      {/* Buying Power */}
      <BuyingPowerCard />

      {/* Calculator. Only once price/terms are known from an accepted offer */}
      {offerAccepted ? (
        <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
          <h2 className="font-semibold text-forest">Run the numbers</h2>
          {cash ? (
            <>
              <button
                type="button"
                onClick={() => setCalcOpen((o) => !o)}
                className="mt-3 flex w-full items-center justify-between gap-3 text-left text-sm text-forest/80"
              >
                <span>
                  Paying cash for this home. The calculator matters for a financed
                  purchase.
                </span>
                <DisclosureChevron open={calcOpen} />
              </button>
              <SmoothCollapse open={calcOpen}>
                <div className="mt-4">
                  <MortgageCalculator
                    price={price || 1}
                    downPercent={downPercent}
                    annualTaxes={listing?.taxes}
                    variant="deal"
                  />
                </div>
              </SmoothCollapse>
            </>
          ) : (
            <div className="mt-4">
              <MortgageCalculator
                price={price || 1}
                downPercent={downPercent}
                annualTaxes={listing?.taxes}
                variant="deal"
              />
            </div>
          )}
          <p className="mt-3 text-xs text-muted">
            Prefer the full tool?{" "}
            <Link
              href="/mortgage"
              className="font-medium text-forest underline-offset-2 hover:underline"
            >
              Get a mortgage
            </Link>
          </p>
        </section>
      ) : null}

      <LenderQuestionnaire
        open={questionnaireOpen}
        onClose={() => {
          setQuestionnaireOpen(false);
          if (searchParams.get("lenderPacket") === "1") {
            router.replace("/portal/buyer/financing");
          }
        }}
        onAlreadyPreapproved={() => {
          setQuestionnaireOpen(false);
          router.push("/portal/buyer/documents?need=pre-approval");
        }}
      />
    </div>
  );
}
