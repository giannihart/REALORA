"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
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
          <pre className="whitespace-pre-wrap rounded-lg bg-warm p-3 text-sm text-forest">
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
        <pre className="whitespace-pre-wrap rounded-lg bg-warm p-3 text-sm text-forest">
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
    <section className="rounded-2xl border border-forest/20 bg-forest/[0.03] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-forest">Broker Copilot</h2>
          <p className="mt-1 text-sm text-muted">
            Supervision digest and decision briefs. Assembles the record — never decides for you.
          </p>
        </div>
        <Button
          className="rounded-xl"
          disabled={busy === "generate"}
          onClick={() => void generate()}
        >
          {busy === "generate" ? "Drafting…" : "Draft supervision digest"}
        </Button>
      </div>

      <div className="mt-5 space-y-4">
        <h3 className="text-sm font-semibold text-forest">Open ({open.length})</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted">No open digests or briefs.</p>
        ) : (
          open.map((row) => (
            <div key={row.id} className="rounded-xl border border-forest/15 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-forest/70">
                  {kindLabel(row.kind)} · proposed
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
                  renderRow(row)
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
                      Accept (keep on record)
                    </Button>
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      disabled={busy === row.id}
                      onClick={() => startEdit(row)}
                    >
                      Edit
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
                {kindLabel(row.kind)} · {row.status}
              </p>
              <div className="mt-2">{renderRow(row)}</div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
