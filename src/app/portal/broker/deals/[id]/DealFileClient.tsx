"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { BrokerFeePanel } from "@/components/portal/BrokerFeePanel";
import { BrokerListingEditor } from "@/components/portal/BrokerListingEditor";
import { ComplianceFlagsPanel } from "@/components/portal/ComplianceFlagsPanel";
import { DealCoordinatorPanel } from "@/components/portal/DealCoordinatorPanel";
import { IntakeAgentPanel } from "@/components/portal/IntakeAgentPanel";
import { OfferAnalystPanel } from "@/components/portal/OfferAnalystPanel";
import {
  BrokerCard,
  BrokerEmpty,
  BrokerListRow,
  BrokerPageHeader,
  BrokerSection,
  BrokerStateBadge,
} from "@/components/portal/broker/BrokerUi";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  addSupervisionNoteAction,
  pauseDealAction,
  unpauseDealAction,
  type SupervisionFile,
} from "@/lib/actions/broker";
import type { Tables } from "@/lib/database.types";
import { INTAKE_AGENT_PROMPT_VERSION } from "@/lib/services/intake-agent-types";

function isIntakeAgentProposal(row: Tables<"agent_proposals">) {
  return (
    row.kind === "intake_summary" || row.prompt_version === INTAKE_AGENT_PROMPT_VERSION
  );
}

export function DealFileClient({
  file,
  proposals = [],
}: {
  file: SupervisionFile;
  proposals?: Tables<"agent_proposals">[];
}) {
  const router = useRouter();
  const [reason, setReason] = useState(file.pausedReason ?? "");
  const [note, setNote] = useState("");

  async function pause() {
    const result = await pauseDealAction(file.deal.id, reason);
    if (!result.ok) {
      toast(result.message);
      return;
    }
    toast("Deal paused.");
    router.refresh();
  }

  async function unpause() {
    const result = await unpauseDealAction(file.deal.id);
    if (!result.ok) {
      toast(result.message);
      return;
    }
    toast("Deal unpaused.");
    router.refresh();
  }

  async function saveNote() {
    const result = await addSupervisionNoteAction(file.deal.id, note);
    if (!result.ok) {
      toast(result.message);
      return;
    }
    setNote("");
    toast("Supervision note recorded.");
    router.refresh();
  }

  return (
    <div className="print-file space-y-5">
      <div className="no-print">
        <p className="mb-3">
          <Link
            href="/portal/broker/deals"
            className="text-sm font-medium text-forest underline-offset-2 hover:underline"
          >
            ← Deals
          </Link>
        </p>
        <BrokerPageHeader
          title={file.address}
          subtitle={
            <span className="inline-flex flex-wrap items-center gap-2">
              <BrokerStateBadge state={file.deal.state} />
              {file.paused ? (
                <Badge tone="warn">Paused · {file.pausedReason || "no reason"}</Badge>
              ) : null}
            </span>
          }
          action={
            <Button
              variant="outline"
              className="rounded-full px-4"
              onClick={() => window.print()}
            >
              Print file
            </Button>
          }
        />
      </div>

      <IntakeAgentPanel
        intakeId={file.deal.id}
        initialRows={proposals.filter(isIntakeAgentProposal)}
      />

      <DealCoordinatorPanel
        dealId={file.deal.id}
        initialProposals={proposals.filter(
          (p) =>
            p.kind !== "compliance_flag" &&
            p.kind !== "offer_analysis" &&
            p.kind !== "broker_digest" &&
            p.kind !== "broker_decision_brief" &&
            !isIntakeAgentProposal(p),
        )}
      />

      <ComplianceFlagsPanel
        dealId={file.deal.id}
        initialFlags={proposals.filter((p) => p.kind === "compliance_flag")}
      />

      <OfferAnalystPanel
        dealId={file.deal.id}
        initialRows={proposals.filter((p) => p.kind === "offer_analysis")}
      />

      <BrokerFeePanel
        dealId={file.deal.id}
        dealState={file.deal.state}
        moneyEvents={file.moneyEvents}
        documents={file.documents}
      />

      <BrokerSection title="Interventions" className="no-print">
        <BrokerCard>
          {file.paused ? (
            <Button
              variant="lime"
              className="rounded-full px-4"
              onClick={() => void unpause()}
            >
              Unpause deal
            </Button>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-muted">
                Pause reason
                <textarea
                  className="mt-1.5 w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest"
                  rows={2}
                  placeholder="Why this deal is paused"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <Button className="rounded-full px-4" onClick={() => void pause()}>
                Pause deal
              </Button>
            </div>
          )}
          <div className="mt-4 space-y-2 border-t border-line pt-4">
            <label className="block text-xs font-medium text-muted">
              Supervision note
              <textarea
                className="mt-1.5 w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest"
                rows={2}
                placeholder="Add a note to the file"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              className="rounded-full px-4"
              onClick={() => void saveNote()}
            >
              Add note
            </Button>
          </div>
        </BrokerCard>
      </BrokerSection>

      {file.listing ? (
        <BrokerListingEditor listingId={file.listing.id} listing={file.listing} />
      ) : null}

      <BrokerSection title="Parties">
        {file.parties.length === 0 ? (
          <BrokerEmpty>No parties on this deal.</BrokerEmpty>
        ) : (
          <ul className="space-y-1.5">
            {file.parties.map((p) => (
              <li key={`${p.user_id}-${p.role}`}>
                <BrokerListRow
                  title={p.name || p.email || p.user_id}
                  detail={`${p.role} · ${p.side}`}
                />
              </li>
            ))}
          </ul>
        )}
      </BrokerSection>

      <BrokerSection title="Events">
        {file.events.length === 0 ? (
          <BrokerEmpty>No events yet.</BrokerEmpty>
        ) : (
          <BrokerCard padded={false}>
            <ol className="divide-y divide-line">
              {file.events.map((ev) => (
                <li key={ev.id} className="px-4 py-3 text-sm">
                  <p className="font-medium text-forest">{ev.type}</p>
                  <p className="mt-0.5 text-xs text-muted">{ev.created_at}</p>
                  {Object.keys(ev.payload ?? {}).length ? (
                    <pre className="mt-2 overflow-auto rounded-xl border border-line bg-warm/60 px-3 py-2 text-xs leading-5">
                      {JSON.stringify(ev.payload, null, 2)}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ol>
          </BrokerCard>
        )}
      </BrokerSection>

      <BrokerSection title="Documents">
        {file.documents.length === 0 ? (
          <BrokerEmpty>No documents yet.</BrokerEmpty>
        ) : (
          <ul className="space-y-1.5">
            {file.documents.map((doc) => (
              <li key={doc.id}>
                <BrokerListRow
                  title={doc.name}
                  detail={doc.kind}
                  badge={<Badge tone="neutral">{doc.status}</Badge>}
                />
              </li>
            ))}
          </ul>
        )}
      </BrokerSection>

      <BrokerSection title="Messages">
        {file.messages.length === 0 ? (
          <BrokerEmpty>No messages yet.</BrokerEmpty>
        ) : (
          <ul className="space-y-1.5">
            {file.messages.map((m) => (
              <li key={m.id}>
                <BrokerListRow
                  title={m.thread_key}
                  detail={
                    <>
                      <span className="text-muted">{m.created_at}</span>
                      <span className="mt-0.5 block text-forest">{m.body}</span>
                    </>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </BrokerSection>
    </div>
  );
}
