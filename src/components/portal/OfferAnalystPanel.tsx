"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import {
  acceptOfferAnalysisAction,
  dismissOfferAnalysisAction,
  editOfferAnalysisAction,
  generateOfferAnalysisAction,
} from "@/lib/actions/offer-analyst";
import type { Tables } from "@/lib/database.types";
import type { OfferAnalysisProposalPayload } from "@/lib/services/offer-analyst-types";

type AgentProposalRow = Tables<"agent_proposals">;

function payloadOf(row: AgentProposalRow): OfferAnalysisProposalPayload {
  const raw = row.status === "edited" && row.edited_payload ? row.edited_payload : row.payload;
  return raw as unknown as OfferAnalysisProposalPayload;
}

export function OfferAnalystPanel({
  dealId,
  initialRows,
}: {
  dealId: string;
  initialRows: AgentProposalRow[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows.filter((r) => r.kind === "offer_analysis"));
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [narrative, setNarrative] = useState("");
  const [dismissReason, setDismissReason] = useState<Record<string, string>>({});

  const open = useMemo(() => rows.filter((r) => r.status === "proposed"), [rows]);
  const decided = useMemo(() => rows.filter((r) => r.status !== "proposed"), [rows]);

  async function generate() {
    setBusy("generate");
    try {
      const result = await generateOfferAnalysisAction(dealId);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast(
        result.data.reusedExisting
          ? "No new analyses — offer snapshot unchanged."
          : result.data.proposals.length === 0
            ? "No offers to analyze."
            : `Generated ${result.data.proposals.length} analysis draft(s).`,
      );
      router.refresh();
      setRows((prev) => {
        const byId = new Map(prev.map((r) => [r.id, r]));
        for (const row of result.data.proposals) byId.set(row.id, row);
        return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
      });
    } finally {
      setBusy(null);
    }
  }

  async function accept(id: string) {
    setBusy(id);
    try {
      const result = await acceptOfferAnalysisAction(id);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Narrative accepted and attached to the seller Offers surface.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function startEdit(row: AgentProposalRow) {
    setEditingId(row.id);
    setNarrative(payloadOf(row).narrative);
  }

  async function saveEdit(id: string) {
    setBusy(id);
    try {
      const result = await editOfferAnalysisAction(id, narrative);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Narrative edited and attached to the seller Offers surface.");
      setEditingId(null);
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function dismiss(id: string) {
    setBusy(id);
    try {
      const result = await dismissOfferAnalysisAction(id, dismissReason[id]);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Analysis dismissed.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function renderPayload(row: AgentProposalRow) {
    const payload = payloadOf(row);
    return (
      <div className="space-y-2 text-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">
          {payload.shape === "comparison"
            ? "Comparison narrative"
            : `${payload.facts[0]?.offerLabel ?? "Offer"} narrative`}
        </p>
        <pre className="whitespace-pre-wrap rounded-lg bg-warm p-3 text-sm text-forest">
          {payload.narrative}
        </pre>
        <div className="space-y-1">
          {payload.facts.map((fact) => (
            <p key={`${payload.shape}-${fact.offerId}`} className="text-xs text-muted">
              {fact.offerLabel} · price {(fact.priceCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} ·
              net {(fact.netCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} ·
              {` ${fact.financing} · ${fact.verificationBadge}`} ·
              {` close ${fact.closeDate ?? "TBD"}`} · contingencies {fact.contingencies.join(", ")}
            </p>
          ))}
        </div>
      </div>
    );
  }

  return (
    <section className="no-print rounded-2xl border border-sky-700/20 bg-sky-50/40 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-forest">Offer Analyst</h2>
          <p className="mt-1 text-sm text-muted">
            Narrative drafts only. Math, rank, and seller choice stay outside the model.
          </p>
        </div>
        <Button
          className="rounded-xl"
          disabled={busy === "generate"}
          onClick={() => void generate()}
        >
          {busy === "generate" ? "Drafting…" : "Draft offer narratives"}
        </Button>
      </div>

      <div className="mt-5 space-y-4">
        <h3 className="text-sm font-semibold text-forest">Open ({open.length})</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted">No open analysis drafts.</p>
        ) : (
          open.map((row) => (
            <div key={row.id} className="rounded-xl border border-sky-800/15 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-sky-900/70">
                  Offer analysis · proposed
                </p>
                <p className="text-xs text-muted">{row.created_at}</p>
              </div>
              <div className="mt-2">
                {editingId === row.id ? (
                  <textarea
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                    rows={8}
                    value={narrative}
                    onChange={(e) => setNarrative(e.target.value)}
                  />
                ) : (
                  renderPayload(row)
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {editingId === row.id ? (
                  <>
                    <Button
                      className="rounded-xl"
                      disabled={busy === row.id}
                      onClick={() => void saveEdit(row.id)}
                    >
                      Save edit
                    </Button>
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      className="rounded-xl"
                      disabled={busy === row.id}
                      onClick={() => void accept(row.id)}
                    >
                      Accept
                    </Button>
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      disabled={busy === row.id}
                      onClick={() => startEdit(row)}
                    >
                      Edit text
                    </Button>
                    <input
                      className="min-w-[10rem] flex-1 rounded-xl border border-line px-3 py-2 text-sm"
                      placeholder="Dismiss reason (optional)"
                      value={dismissReason[row.id] ?? ""}
                      onChange={(e) =>
                        setDismissReason((prev) => ({ ...prev, [row.id]: e.target.value }))
                      }
                    />
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      disabled={busy === row.id}
                      onClick={() => void dismiss(row.id)}
                    >
                      Dismiss
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {decided.length ? (
        <div className="mt-6 space-y-3">
          <h3 className="text-sm font-semibold text-forest">Decided ({decided.length})</h3>
          {decided.map((row) => (
            <div key={row.id} className="rounded-xl border border-line bg-white/70 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                Offer analysis · {row.status}
              </p>
              <div className="mt-2">{renderPayload(row)}</div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
