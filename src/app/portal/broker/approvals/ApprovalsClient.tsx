"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MenuSelect } from "@/components/ui/MenuSelect";
import { SignatureCapture } from "@/components/esign/SignatureCapture";
import {
  BrokerCard,
  BrokerEmpty,
  BrokerStateBadge,
} from "@/components/portal/broker/BrokerUi";
import { decideApprovalAction } from "@/lib/actions/approvals";
import {
  executeNativeSignatureAction,
  startListingAgreementCountersignAction,
} from "@/lib/actions/documents";
import type { ApprovalPacket } from "@/lib/actions/broker";
import { formatPrice } from "@/lib/format";

export function ApprovalsClient({
  packets,
  users,
}: {
  packets: ApprovalPacket[];
  users: { id: string; name: string; email: string | null }[];
}) {
  const router = useRouter();
  const [note, setNote] = useState<Record<string, string>>({});
  const [agentSeller, setAgentSeller] = useState<Record<string, string>>({});
  const [agentBuyer, setAgentBuyer] = useState<Record<string, string>>({});
  const [countersignBusy, setCountersignBusy] = useState(false);
  const [capture, setCapture] = useState<{
    documentId: string;
    signerName: string;
  } | null>(null);

  async function decide(
    id: string,
    decision: "approved" | "rejected" | "changes_requested",
    kind: ApprovalPacket["approval"]["kind"],
  ) {
    if (kind === "listing_agreement_countersign" && decision === "approved") {
      toast("Open Countersign to complete the brokerage signature.");
      return;
    }
    const context =
      kind === "designated_agency"
        ? { agent_seller: agentSeller[id], agent_buyer: agentBuyer[id] }
        : undefined;
    const result = await decideApprovalAction(id, decision, {
      note: note[id],
      context,
    });
    if (!result.ok) {
      toast(result.message);
      return;
    }
    toast(
      decision === "approved" ? "Approved." : decision === "rejected" ? "Rejected." : "Changes requested.",
    );
    router.refresh();
  }

  async function openCountersign(packet: ApprovalPacket) {
    const ctx = packet.approval.context;
    const documentId =
      ctx && typeof ctx === "object" && !Array.isArray(ctx) && typeof (ctx as { document_id?: unknown }).document_id === "string"
        ? (ctx as { document_id: string }).document_id
        : packet.documents.find((d) => /listing agreement/i.test(d.name))?.id;
    if (!documentId) {
      toast("Listing agreement document not found.");
      return;
    }
    setCountersignBusy(true);
    try {
      const started = await startListingAgreementCountersignAction(documentId);
      if (!started.ok) {
        toast(started.message);
        return;
      }
      setCapture({
        documentId: started.data.documentId,
        signerName: started.data.signerName,
      });
    } finally {
      setCountersignBusy(false);
    }
  }

  async function submitCountersign(result: {
    pngDataUrl: string;
    method: "draw";
  }) {
    if (!capture) return;
    setCountersignBusy(true);
    try {
      const executed = await executeNativeSignatureAction({
        documentId: capture.documentId,
        roleKey: "brokerage",
        method: result.method,
        pngDataUrl: result.pngDataUrl,
      });
      if (!executed.ok) {
        toast(executed.message);
        return;
      }
      setCapture(null);
      toast("Countersignature recorded.");
      router.refresh();
    } finally {
      setCountersignBusy(false);
    }
  }

  if (!packets.length) {
    return <BrokerEmpty>No pending supervision packets.</BrokerEmpty>;
  }

  return (
    <div className="space-y-3">
      {packets.map((packet) => {
        const a = packet.approval;
        const isCountersign = a.kind === "listing_agreement_countersign";
        return (
          <BrokerCard key={a.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">{a.kind.replaceAll("_", " ")}</Badge>
                  <BrokerStateBadge state={packet.deal.state} />
                </div>
                <h3 className="mt-2 text-lg font-semibold tracking-tight text-forest">
                  {packet.address}
                </h3>
                <p className="mt-1 text-xs leading-5 text-muted">
                  Requested by {packet.requestedByName ?? "system"} · {a.status}
                </p>
              </div>
              <p className="text-sm font-medium tabular-nums text-forest">
                {formatPrice(packet.listingPriceCents / 100)}
              </p>
            </div>

            <div className="mt-4 grid gap-4 border-t border-line pt-4 md:grid-cols-2">
              <div>
                <p className="text-xs font-medium text-muted">Context</p>
                <ul className="mt-2 space-y-1.5 text-sm text-forest">
                  <li>
                    Trigger{" "}
                    <span className="text-muted">
                      {packet.triggeringEvent?.type ?? "—"}
                      {packet.triggeringEvent?.created_at
                        ? ` · ${packet.triggeringEvent.created_at}`
                        : ""}
                    </span>
                  </li>
                </ul>
                <p className="mt-3 text-xs font-medium text-muted">Documents</p>
                <ul className="mt-2 space-y-1.5">
                  {packet.documents.length === 0 ? (
                    <li className="text-sm text-muted">None attached</li>
                  ) : (
                    packet.documents.map((doc) => (
                      <li
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-sm"
                      >
                        <span className="min-w-0 truncate font-medium text-forest">
                          {doc.name}
                        </span>
                        <Badge tone="neutral">{doc.status}</Badge>
                      </li>
                    ))
                  )}
                </ul>
              </div>

              <div>
                <p className="text-xs font-medium text-muted">System recommendation</p>
                <pre className="mt-2 max-h-40 overflow-auto rounded-xl border border-line bg-warm/60 px-3 py-2 text-xs leading-5 text-forest">
                  {packet.recommendation
                    ? JSON.stringify(packet.recommendation, null, 2)
                    : "None"}
                </pre>
                {a.kind === "designated_agency" ? (
                  <div className="mt-3 grid gap-2">
                    <MenuSelect
                      label="Agent seller"
                      value={agentSeller[a.id] ?? ""}
                      placeholder="Select"
                      options={users.map((u) => ({ value: u.id, label: u.name }))}
                      onChange={(id) => setAgentSeller((s) => ({ ...s, [a.id]: id }))}
                    />
                    <MenuSelect
                      label="Agent buyer"
                      value={agentBuyer[a.id] ?? ""}
                      placeholder="Select"
                      options={users.map((u) => ({ value: u.id, label: u.name }))}
                      onChange={(id) => setAgentBuyer((s) => ({ ...s, [a.id]: id }))}
                    />
                  </div>
                ) : null}
                <label className="mt-3 block text-xs font-medium text-muted">
                  Note
                  <textarea
                    className="mt-1.5 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-forest outline-none focus:border-forest"
                    rows={2}
                    value={note[a.id] ?? ""}
                    onChange={(e) => setNote((s) => ({ ...s, [a.id]: e.target.value }))}
                  />
                </label>
                <div className="mt-3 flex flex-wrap gap-2">
                  {isCountersign ? (
                    <Button
                      variant="lime"
                      className="rounded-full px-4"
                      disabled={countersignBusy}
                      onClick={() => void openCountersign(packet)}
                    >
                      {countersignBusy ? "Opening…" : "Countersign"}
                    </Button>
                  ) : (
                    <Button
                      variant="lime"
                      className="rounded-full px-4"
                      onClick={() => void decide(a.id, "approved", a.kind)}
                    >
                      Approve
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="rounded-full px-4"
                    onClick={() => void decide(a.id, "rejected", a.kind)}
                  >
                    Reject
                  </Button>
                  <Button
                    variant="ghost"
                    className="rounded-full px-4"
                    onClick={() => void decide(a.id, "changes_requested", a.kind)}
                  >
                    Request changes
                  </Button>
                </div>
              </div>
            </div>
          </BrokerCard>
        );
      })}

      <SignatureCapture
        open={Boolean(capture)}
        title="Brokerage countersignature"
        signerName={capture?.signerName ?? "Broker of record"}
        busy={countersignBusy}
        onClose={() => setCapture(null)}
        onSign={(result) => void submitCountersign(result)}
      />
    </div>
  );
}
