"use client";

import { Bike, Bus, Footprints } from "lucide-react";
import type { Listing } from "@/lib/types";

/** Placeholder scores until WALKSCORE_API_KEY is wired. */
const MOCK_SCORES = [
  {
    key: "walk",
    label: "Walk Score®",
    icon: Footprints,
    score: 100,
  },
  {
    key: "transit",
    label: "Transit Score®",
    icon: Bus,
    score: 100,
  },
  {
    key: "bike",
    label: "Bike Score®",
    icon: Bike,
    score: 96,
  },
] as const;

function walkScoreUrl(listing: Listing) {
  const address = [listing.address, listing.city, listing.state, listing.zip]
    .filter(Boolean)
    .join(" ");
  const slug = encodeURIComponent(address.replace(/,/g, "").replace(/\s+/g, "-"));
  return `https://www.walkscore.com/score/${slug}/`;
}

export function GettingAround({ listing }: { listing: Listing }) {
  const detailHref = walkScoreUrl(listing);
  const helpHref = "https://www.walkscore.com/how-it-works/";

  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold tracking-tight text-forest">
        Getting around
      </h2>

      <ul className="mt-5 grid gap-6 sm:grid-cols-3">
        {MOCK_SCORES.map((row) => {
          const Icon = row.icon;
          return (
            <li key={row.key} className="flex items-start gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-forest text-lime">
                <Icon size={24} strokeWidth={2} aria-hidden />
              </span>
              <div className="min-w-0 pt-0.5">
                <a
                  href={helpHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-semibold text-forest underline decoration-forest/30 underline-offset-4 hover:decoration-forest"
                >
                  {row.label}
                </a>
                <p className="mt-1.5 text-xl text-forest">
                  <span className="text-xl font-semibold tabular-nums tracking-tight text-forest">
                    {row.score}
                  </span>
                  <span className="text-forest/70"> / 100</span>
                </p>
              </div>
            </li>
          );
        })}
      </ul>

      <p className="mt-4 text-sm text-muted">
        <a
          href={detailHref}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-forest/20 underline-offset-2 hover:decoration-forest/50"
        >
          Powered by Walk Score®
        </a>
      </p>
    </section>
  );
}
