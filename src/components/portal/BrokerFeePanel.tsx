"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { disburseFeeAction } from "@/lib/actions/vendor";
import { markClosedAction } from "@/lib/actions/deal";
import type { Tables } from "@/lib/database.types";
import { formatMoney } from "@/lib/format";

const FEE_KINDS = new Set(["platform_fee", "buyer_agent_fee"]);

export function BrokerFeePanel({
  dealId,
  dealState,
  moneyEvents,
  documents,
}: {
  dealId: string;
  dealState: Tables<"deals">["state"];
  moneyEvents: Tables<"money_events">[];
  documents: Tables<"documents">[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  const fees = useMemo(
    () => moneyEvents.filter((m) => FEE_KINDS.has(m.kind)),
    [moneyEvents],
  );
  const invoiceDocs = useMemo(
    () => documents.filter((d) => d.kind === "fee_invoice"),
    [documents],
  );
  const platformFee = fees.find((f) => f.kind === "platform_fee");
  const buyerAgentFee = fees.find((f) => f.kind === "buyer_agent_fee");
  const canClose = dealState === "clear_to_close" || dealState === "closing";
  const canDisburse =
    dealState === "post_close" && fees.some((f) => f.status === "due");
  const allDisbursed = fees.length > 0 && fees.every((f) => f.status === "disbursed");

  async function closeDeal() {
    setBusy("close");
    try {
      const result = await markClosedAction(dealId);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Deal closed — fee invoice and ledger row created.");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function disburse() {
    setBusy("disburse");
    try {
      const result = await disburseFeeAction(dealId);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Fee marked disbursed.");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  if (!canClose && fees.length === 0 && invoiceDocs.length === 0) {
    return null;
  }

  return (
    <section className="no-print rounded-2xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold text-forest">Closing fees</h2>
      <p className="mt-1 text-sm text-muted">
        Realora 1% is invoiced on the closing statement — not collected by card.
      </p>

      <ul className="mt-4 space-y-2 text-sm">
        {platformFee ? (
          <li>
            Platform fee (1%):{" "}
            <span className="font-medium">
              {formatMoney(Number(platformFee.amount_cents) / 100)}
            </span>{" "}
            · status <span className="font-medium">{platformFee.status ?? "—"}</span>
          </li>
        ) : (
          <li className="text-muted">No platform_fee ledger row yet.</li>
        )}
        {buyerAgentFee ? (
          <li>
            Buyer-agent (+1%):{" "}
            <span className="font-medium">
              {formatMoney(Number(buyerAgentFee.amount_cents) / 100)}
            </span>{" "}
            · status <span className="font-medium">{buyerAgentFee.status ?? "—"}</span>
          </li>
        ) : null}
        {invoiceDocs.map((doc) => (
          <li key={doc.id} className="text-muted">
            Invoice doc: {doc.name} · {doc.status}
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap gap-2">
        {canClose ? (
          <Button
            className="rounded-xl"
            disabled={busy === "close"}
            onClick={() => void closeDeal()}
          >
            {busy === "close" ? "Closing…" : "Mark closed (mint fee invoice)"}
          </Button>
        ) : null}
        {canDisburse ? (
          <Button
            className="rounded-xl"
            disabled={busy === "disburse"}
            onClick={() => void disburse()}
          >
            {busy === "disburse" ? "Updating…" : "Mark fee disbursed"}
          </Button>
        ) : null}
        {allDisbursed ? (
          <p className="text-sm text-muted self-center">Fees disbursed — no further action.</p>
        ) : null}
      </div>
    </section>
  );
}
