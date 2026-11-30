"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  SAVINGS_FAQ,
  SAVINGS_FAQ_ASK_PLACEHOLDER,
} from "@/components/savings/copy";
import { FaqSection } from "@/components/shared/FaqSection";
import { NetSheetCalculator } from "@/components/sell/NetSheetCalculator";

function SavingsInner() {
  const params = useSearchParams();
  const address = params.get("address") ?? "";

  return (
    <div id="main" className="min-h-[calc(100svh-3.5rem)]">
      <div className="mx-auto max-w-xl scroll-mt-20 px-4 py-12">
        <div>
          <h1 className="font-sans text-3xl font-semibold tracking-tight">
            Calculate your savings.
          </h1>
          <p className="mt-2 text-sm text-muted">
            Compare Realora&apos;s 1% with a traditional ~5.5% fee, plus estimated
            NYC seller closing costs.
          </p>
          {address ? (
            <p className="mt-4 text-sm">
              Address on file: <span className="font-medium">{address}</span>
            </p>
          ) : null}
          <div className="mt-8">
            <NetSheetCalculator address={address} showPlanCta showAskingPrice={false} />
          </div>
          <FaqSection
            className="mt-14"
            items={SAVINGS_FAQ}
            askPlaceholder={SAVINGS_FAQ_ASK_PLACEHOLDER}
          />
        </div>
      </div>
    </div>
  );
}

export default function SavingsPage() {
  return (
    <Suspense>
      <SavingsInner />
    </Suspense>
  );
}
