"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  BrokerCard,
  BrokerEmpty,
  BrokerSection,
} from "@/components/portal/broker/BrokerUi";
import {
  acceptBrokerCopilotProposalAction,
  dismissBrokerCopilotProposalAction,
  editBrokerCopilotProposalAction,
  generateBrokerCopilotAction,
} from "@/lib/actions/broker-copilot";
import type { Tables } from "@/lib/database.types";
import type {
  BrokerDecisionBriefPayload,
  BrokerDigestProposalPayload,
} from "@/lib/services/broker-copilot-types";

type AgentProposalRow = Tables<"agent_proposals">;

function effectivePayload(row: AgentProposalRow): unknown {
  return row.status === "edited" && row.edited_payload ? row.edited_payload : row.payload;
}

export function BrokerCopilotPanel({
  initialRows,
}: {
  initialRows: AgentProposalRow[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(
    initialRows.filter(
      (r) => r.kind === "broker_digest" || r.kind === "broker_decision_brief",
    ),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [narrative, setNarrative] = useState("");
  const [dismissReason, setDismissReason] = useState<Record<string, string>>({});

  const open = useMemo(() => rows.filter((r) => r.status === "proposed"), [rows]);
  const decided = useMemo(() => rows.filter((r) => r.status !== "proposed"), [rows]);

  async function generate() {
    setBusy("generate");
    try {
      const result = await generateBrokerCopilotAction();
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast(
        result.data.reusedExisting
          ? "No new briefs — portfolio snapshot unchanged."
          : `Generated ${result.data.proposals.length} supervision draft(s).`,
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
      const result = await acceptBrokerCopilotProposalAction(id);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Kept on record — no approval or flag state changed.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function startEdit(row: AgentProposalRow) {
    setEditingId(row.id);
    const payload = effectivePayload(row) as { narrative?: string };
    setNarrative(typeof payload.narrative === "string" ? payload.narrative : "");
  }

  async function saveEdit(id: string) {
    setBusy(id);
    try {
      const result = await editBrokerCopilotProposalAction(id, narrative);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Brief edited and kept on record.");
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
      const result = await dismissBrokerCopilotProposalAction(id, dismissReason[id]);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Proposal dismissed.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function renderRow(row: AgentProposalRow) {
    const payload = effectivePayload(row);
    if (row.kind === "broker_digest") {
      const p = payload as BrokerDigestProposalPayload;
      return (
        <div className="space-y-2 text-sm">
          <pre className="whitespace-pre-wrap rounded-xl border border-line bg-warm/60 px-3 py-2.5 text-sm leading-6 text-forest">
            {p.narrative}
          </pre>
          <p className="text-xs text-muted">
            Attention {p.attentionVersion} · {p.items?.length ?? 0} item(s) · as of {p.asOf}
          </p>
          <ul className="space-y-1 text-xs text-muted">
            {(p.items ?? []).map((item) => (
              <li key={item.id}>
                Tier {item.tier} · {item.category} ·{" "}
                <Link href={`/portal/broker/deals/${item.dealId}`} className="underline">
                  {item.address}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      );
    }

    const p = payload as BrokerDecisionBriefPayload;
    return (
      <div className="space-y-2 text-sm">
        <p className="text-xs text-muted">
          {p.approvalKind.replaceAll("_", " ")} ·{" "}
          <Link href={`/portal/broker/deals/${p.dealId}`} className="underline">
            {p.address}
          </Link>
        </p>
        <pre className="whitespace-pre-wrap rounded-xl border border-line bg-warm/60 px-3 py-2.5 text-sm leading-6 text-forest">
          {p.narrative}
        </pre>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
          {(p.checks ?? []).map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
      </div>
    );
  }

  function kindLabel(kind: string) {
    if (kind === "broker_digest") return "Supervision digest";
    if (kind === "broker_decision_brief") return "Decision brief";
    return kind;
  }

  return (
    <BrokerSection
      title="Broker Copilot"
      description="Supervision digest and decision briefs. Assembles the record — never decides for you."
      action={
        <Button
          variant="lime"
          className="rounded-full px-4"
          disabled={busy === "generate"}
          onClick={() => void generate()}
        >
          {busy === "generate" ? "Drafting…" : "Draft supervision digest"}
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-xs font-medium text-muted">Open · {open.length}</p>
        {open.length === 0 ? (
          <BrokerEmpty>No open digests or briefs.</BrokerEmpty>
        ) : (
          open.map((row) => (
            <BrokerCard key={row.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone="dark">
                  {kindLabel(row.kind)} · proposed
                </Badge>
                <p className="text-xs text-muted">{row.created_at}</p>
              </div>
              <div className="mt-3">
                {editingId === row.id ? (
                  <textarea
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest"
                    rows={8}
                    value={narrative}
                    onChange={(e) => setNarrative(e.target.value)}
                  />
                ) : (
                  renderRow(row)
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {editingId === row.id ? (
                  <>
                    <Button
                      variant="lime"
                      className="rounded-full px-4"
                      disabled={busy === row.id}
                      onClick={() => void saveEdit(row.id)}
                    >
                      Save edit
                    </Button>
                    <Button
                      variant="outline"
                      className="rounded-full px-4"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="lime"
                      className="rounded-full px-4"
                      disabled={busy === row.id}
                      onClick={() => void accept(row.id)}
                    >
                      Accept (keep on record)
                    </Button>
                    <Button
                      variant="outline"
                      className="rounded-full px-4"
                      disabled={busy === row.id}
                      onClick={() => startEdit(row)}
                    >
                      Edit
                    </Button>
                    <input
                      className="min-w-[10rem] flex-1 rounded-xl border border-line px-3 py-2 text-sm outline-none focus:border-forest"
                      placeholder="Dismiss reason (optional)"
                      value={dismissReason[row.id] ?? ""}
                      onChange={(e) =>
                        setDismissReason((prev) => ({ ...prev, [row.id]: e.target.value }))
                      }
                    />
                    <Button
                      variant="outline"
                      className="rounded-full px-4"
                      disabled={busy === row.id}
                      onClick={() => void dismiss(row.id)}
                    >
                      Dismiss
                    </Button>
                  </>
                )}
              </div>
            </BrokerCard>
          ))
        )}
      </div>

      {decided.length ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs font-medium text-muted">Decided · {decided.length}</p>
          {decided.map((row) => (
            <BrokerCard key={row.id} className="opacity-80">
              <Badge tone="neutral">
                {kindLabel(row.kind)} · {row.status}
              </Badge>
              <div className="mt-3">{renderRow(row)}</div>
            </BrokerCard>
          ))}
        </div>
      ) : null}
    </BrokerSection>
  );
}
