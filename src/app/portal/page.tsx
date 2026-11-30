"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { NycSkylineMark } from "@/components/brand/NycSkylineMark";
import { TermsAcceptLine } from "@/components/shared/TermsAcceptLine";
import { Button } from "@/components/ui/Button";
import { useAppData } from "@/lib/data/use-app-data";
import { cn } from "@/lib/format";
import { getLastPortal, setLastPortal } from "@/lib/portal-last";

const PORTALS = [
  {
    key: "buyer" as const,
    title: "Buyer Portal",
    href: "/portal/buyer",
    intent: "buying" as const,
  },
  {
    key: "seller" as const,
    title: "Seller Portal",
    href: "/portal/seller",
    intent: "selling" as const,
  },
] as const;

export default function PortalOverview() {
  const setRole = useAppData((s) => s.setRole);
  const isBroker = useAppData((s) => s.isBroker);
  const signedIn = useAppData((s) => s.user.signedIn);
  const currentRole = useAppData((s) => s.user.role);
  const deal = useAppData((s) => s.deal);
  const listings = useAppData((s) => s.listings);
  const myDeals = useAppData((s) => s.myDeals ?? []);
  const partyRoles = useAppData((s) => s.partyRoles ?? []);
  const router = useRouter();
  const [choice, setChoice] = useState<"buyer" | "seller">(
    currentRole === "seller" ? "seller" : "buyer",
  );

  useEffect(() => {
    const last = getLastPortal();
    if (last) setChoice(last);
  }, []);

  const selected = PORTALS.find((p) => p.key === choice) ?? PORTALS[0];

  function sellerDestination() {
    const hasSellerListing =
      Boolean(listings.find((l) => l.id === deal.listingId)) &&
      (currentRole === "seller" ||
        partyRoles.some((r) => r === "seller" || r.includes("seller")) ||
        myDeals.some((d) => d.role === "seller" || d.role.includes("seller")));
    return hasSellerListing ? "/portal/seller" : "/sell";
  }

  function continueToPortal() {
    setLastPortal(choice);
    setRole(choice);
    if (choice === "seller") {
      const dest = sellerDestination();
      if (!signedIn) {
        const q = new URLSearchParams({
          intent: "selling",
          next: dest,
        });
        router.push(`/auth?${q.toString()}`);
        return;
      }
      router.push(dest);
      return;
    }
    if (!signedIn) {
      const q = new URLSearchParams({
        intent: selected.intent,
        next: selected.href,
      });
      router.push(`/auth?${q.toString()}`);
      return;
    }
    router.push(selected.href);
  }

  return (
    <div className="relative flex min-h-[calc(100svh-3.5rem)] flex-col overflow-x-hidden">
      <div className="relative z-10 mx-auto w-full max-w-xl flex-1 px-4 pb-16 pt-12">
        <h1 className="font-sans text-3xl font-semibold tracking-tight text-forest">
          Choose your portal
        </h1>

        <div className="mt-8 space-y-4 rounded-3xl border border-line bg-white p-6">
          <div className="space-y-2">
            {PORTALS.map((portal) => {
              const active = choice === portal.key;
              return (
                <button
                  key={portal.key}
                  type="button"
                  onClick={() => setChoice(portal.key)}
                  className={cn(
                    "w-full rounded-xl border px-4 py-3.5 text-left transition",
                    active
                      ? "border-forest bg-forest text-cream"
                      : "border-line bg-white text-forest hover:bg-warm",
                  )}
                >
                  <p className="text-sm font-medium">{portal.title}</p>
                </button>
              );
            })}
          </div>

          <Button variant="lime" className="w-full" onClick={continueToPortal}>
            Continue to {choice === "buyer" ? "buyer" : "seller"} portal
          </Button>

          {isBroker ? (
            <p className="text-center text-sm text-muted">
              Broker of record?{" "}
              <Link
                href="/portal/broker"
                className="font-medium text-forest underline-offset-2 hover:underline"
              >
                Open console
              </Link>
            </p>
          ) : null}
        </div>

        <div className="mt-6">
          <TermsAcceptLine action="continuing" />
        </div>
      </div>

      <div aria-hidden className="pointer-events-none relative mt-auto w-full overflow-hidden">
        <NycSkylineMark className="block aspect-[1850/332] w-full text-forest/15" />
      </div>
    </div>
  );
}
