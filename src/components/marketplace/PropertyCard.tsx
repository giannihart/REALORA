"use client";

import { useState, type MouseEvent } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Heart } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { ILLUSTRATIVE_30_YEAR_RATE } from "@/data/rates-snapshot";
import { defaultInsuranceAnnual, estimatePayment } from "@/lib/finance";
import {
  abbreviateStreetAddress,
  formatNumber,
  formatPrice,
  cn,
} from "@/lib/format";
import type { Listing } from "@/lib/types";

function cardEstPayment(listing: Listing) {
  const hoaMonthly =
    listing.type === "Condo" || listing.type === "Loft"
      ? Math.round(listing.sqft * 0.85)
      : 0;
  return estimatePayment({
    price: listing.price,
    downPaymentPct: 20,
    annualRatePct: ILLUSTRATIVE_30_YEAR_RATE,
    termYears: 30,
    annualTaxes: listing.taxes,
    insuranceAnnual: defaultInsuranceAnnual(listing.price),
    hoaMonthly,
    includePmi: true,
  }).total;
}

/** Public marketplace / listing badge. Switches when an offer is accepted until close. */
export function listingStatus(listing: Listing) {
  if (listing.status === "in_contract") return "In Contract";
  if (listing.status === "closed") return "Sold";
  return "For Sale";
}

export function PropertyCard({
  listing,
  selected,
  saved,
  onSave,
  onHighlight,
  withinBuyingPower,
  linked = true,
  photoNavClickable = true,
}: {
  listing: Listing;
  selected?: boolean;
  saved?: boolean;
  onSave?: (id: string) => void;
  onHighlight?: (id: string | null) => void;
  withinBuyingPower?: boolean;
  /** When false, the card is display-only (no listing detail links). */
  linked?: boolean;
  /** When false, photo arrows stay visible but do not cycle images. */
  photoNavClickable?: boolean;
}) {
  const sold = listing.status === "closed";
  const labels = sold ? ["Sold"] : listing.badge ? [listing.badge] : [];
  const photos = sold ? listing.photos.slice(0, 1) : listing.photos.filter(Boolean);
  const [photoIndex, setPhotoIndex] = useState(0);
  const current = photos[photoIndex] ?? photos[0];
  const canCycle = photos.length > 1;

  function stepPhoto(delta: number, event: MouseEvent) {
    if (!photoNavClickable) return;
    event.preventDefault();
    event.stopPropagation();
    setPhotoIndex((i) => (i + delta + photos.length) % photos.length);
  }

  return (
    <article
      className={cn(
        "group overflow-hidden rounded-xl border bg-white shadow-sm ring-2 transition-[border-color,box-shadow]",
        selected ? "border-forest ring-forest" : "border-line ring-transparent",
      )}
      onMouseEnter={() => onHighlight?.(listing.id)}
      onMouseLeave={() => onHighlight?.(null)}
    >
      <div className="relative aspect-[16/10] overflow-hidden bg-sand">
        {linked ? (
          <Link href={`/listing/${listing.id}`} className="absolute inset-0 block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={current}
              alt={listing.title}
              className="h-full w-full object-cover"
            />
          </Link>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={current}
            alt={listing.title}
            className="h-full w-full object-cover"
          />
        )}
        <div className="pointer-events-none absolute left-2 top-2 z-10 flex flex-wrap gap-1">
          {withinBuyingPower ? (
            <Badge tone="lime">Within your buying power</Badge>
          ) : null}
          {labels.map((l) => (
            <Badge
              key={l}
              tone={
                l === "Sold"
                  ? "sold"
                  : l === "Price Cut"
                    ? "dark"
                    : l === "New Listing"
                      ? "lime"
                      : "neutral"
              }
            >
              {l}
            </Badge>
          ))}
        </div>
        {onSave ? (
          <button
            type="button"
            className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-cream/50 text-forest shadow-sm transition hover:bg-cream"
            aria-label="Save home"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onSave(listing.id);
            }}
          >
            <Heart
              size={18}
              className={saved ? "fill-forest text-forest" : "text-forest"}
            />
          </button>
        ) : null}
        {canCycle ? (
          photoNavClickable ? (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={(event) => stepPhoto(-1, event)}
                className="absolute left-2 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-cream/50 text-forest shadow-sm transition hover:bg-cream"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                onClick={(event) => stepPhoto(1, event)}
                className="absolute right-2 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-cream/50 text-forest shadow-sm transition hover:bg-cream"
              >
                <ChevronRight size={18} />
              </button>
            </>
          ) : (
            <>
              <span
                aria-hidden
                className="pointer-events-none absolute left-2 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-cream/50 text-forest shadow-sm"
              >
                <ChevronLeft size={18} />
              </span>
              <span
                aria-hidden
                className="pointer-events-none absolute right-2 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-cream/50 text-forest shadow-sm"
              >
                <ChevronRight size={18} />
              </span>
            </>
          )
        ) : null}
      </div>
      <div className="p-3">
        {linked ? (
          <Link href={`/listing/${listing.id}`} className="block">
            <PropertyCardCopy listing={listing} />
          </Link>
        ) : (
          <PropertyCardCopy listing={listing} />
        )}
      </div>
    </article>
  );
}

function CardStat({ value, label }: { value: string; label: string }) {
  return (
    <div className="px-1.5 text-center first:pl-0 last:pr-0">
      <p className="text-sm font-semibold tracking-tight text-forest tabular-nums">
        {value}
      </p>
      <p className="mt-0.5 text-[11px] leading-none text-muted">{label}</p>
    </div>
  );
}

function PropertyCardCopy({ listing }: { listing: Listing }) {
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold tracking-tight text-forest">
            {formatPrice(listing.price)}
          </p>
          <p className="mt-0.5 text-[12px] text-muted tabular-nums">
            Est. {formatPrice(Math.round(cardEstPayment(listing)))}/mo
          </p>
        </div>
        <dl className="flex shrink-0 divide-x divide-line">
          <CardStat
            value={listing.beds ? String(listing.beds) : "--"}
            label="beds"
          />
          <CardStat
            value={listing.baths ? String(listing.baths) : "--"}
            label="baths"
          />
          <CardStat
            value={listing.sqft ? formatNumber(listing.sqft) : "--"}
            label="sqft"
          />
        </dl>
      </div>
      <p className="mt-1 text-[13px] font-medium text-forest">
        {abbreviateStreetAddress(listing.address)}, {listing.city},{" "}
        {listing.state}
        {listing.zip ? ` ${listing.zip}` : ""}
      </p>
    </div>
  );
}
