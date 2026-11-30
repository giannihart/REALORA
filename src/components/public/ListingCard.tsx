"use client";

import Image from "next/image";
import Link from "next/link";
import { Heart } from "lucide-react";
import { StatusPill } from "@/components/shared/StatusPill";
import { ILLUSTRATIVE_30_YEAR_RATE } from "@/data/rates-snapshot";
import { defaultInsuranceAnnual, estimatePayment } from "@/lib/finance";
import { PHOTO_BLUR } from "@/lib/media";
import { abbreviateStreetAddress, formatMoney, formatNumber } from "@/lib/format";
import type { Listing } from "@/lib/types";
import { cn } from "@/lib/utils";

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

export function ListingCard({
  listing,
  saved,
  selected,
  onHover,
  onSave,
  priority = false,
}: {
  listing: Listing;
  saved: boolean;
  selected?: boolean;
  onHover?: (id: string | null) => void;
  onSave: (id: string) => void;
  priority?: boolean;
}) {
  const baths = listing.baths % 1 === 0 ? String(listing.baths) : listing.baths.toFixed(1);
  return (
    <article
      onMouseEnter={() => onHover?.(listing.id)}
      onMouseLeave={() => onHover?.(null)}
      className={cn(
        "card-clickable overflow-hidden rounded-[20px] border bg-white shadow-card",
        selected ? "border-lime ring-2 ring-lime" : "border-line",
      )}
    >
      <Link href={`/listing/${listing.id}`} className="photo-grade relative block aspect-[4/3]">
        <Image
          src={listing.photos[0]}
          alt={`${listing.address} in ${listing.neighborhood}`}
          fill
          className="object-cover"
          sizes="(max-width: 768px) 100vw, (max-width: 1280px) 40vw, 320px"
          priority={priority}
          placeholder="blur"
          blurDataURL={PHOTO_BLUR}
          style={{ objectPosition: listing.objectPosition ?? "50% 50%" }}
        />
        {listing.badge ? (
          <span className="absolute top-3 left-3 z-[2]">
            <StatusPill label={listing.badge} />
          </span>
        ) : null}
        <button
          type="button"
          aria-label={saved ? "Remove from saved" : "Save listing"}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onSave(listing.id);
          }}
          className="ctrl heart-pop absolute right-3 top-3 z-[2] flex h-8 w-8 items-center justify-center rounded-full bg-cream/50 text-lime shadow-sm transition hover:bg-cream"
        >
          <Heart
            className={cn("h-5 w-5", saved ? "fill-lime text-lime" : "text-lime")}
            strokeWidth={1.75}
          />
        </button>
      </Link>
      <div className="p-6">
        <Link href={`/listing/${listing.id}`} className="block">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="nums text-xl font-semibold tracking-tight tabular-nums text-forest">
                {formatMoney(listing.price)}
              </p>
              <p className="mt-0.5 text-[12px] text-muted tabular-nums">
                Est. {formatMoney(Math.round(cardEstPayment(listing)))}/mo
              </p>
            </div>
            <dl className="flex shrink-0 divide-x divide-line">
              <div className="px-1.5 text-center first:pl-0 last:pr-0">
                <p className="text-sm font-semibold tracking-tight text-forest tabular-nums">
                  {listing.beds || "--"}
                </p>
                <p className="mt-0.5 text-[10px] leading-none text-muted">beds</p>
              </div>
              <div className="px-1.5 text-center first:pl-0 last:pr-0">
                <p className="text-sm font-semibold tracking-tight text-forest tabular-nums">
                  {baths}
                </p>
                <p className="mt-0.5 text-[10px] leading-none text-muted">baths</p>
              </div>
              <div className="px-1.5 text-center first:pl-0 last:pr-0">
                <p className="text-sm font-semibold tracking-tight text-forest tabular-nums">
                  {listing.sqft ? formatNumber(listing.sqft) : "--"}
                </p>
                <p className="mt-0.5 text-[10px] leading-none text-muted">sqft</p>
              </div>
            </dl>
          </div>
          <p className="mt-1 text-[13px] font-medium text-forest">
            {abbreviateStreetAddress(listing.address)}, {listing.neighborhood},
            New York, NY
          </p>
        </Link>
      </div>
    </article>
  );
}
