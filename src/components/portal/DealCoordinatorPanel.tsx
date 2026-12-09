"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import {
  acceptDealProposalAction,
  dismissDealProposalAction,
  editDealProposalAction,
  generateDealProposalsAction,
  sendAcceptedCommsDraftAction,
} from "@/lib/actions/deal-coordinator";
import type { Tables } from "@/lib/database.types";
import type {
  CommsDraftProposalPayload,
  ProposalPayload,
  RiskFlagProposalPayload,
  TaskProposalPayload,
} from "@/lib/services/deal-coordinator-types";
import { INTAKE_AGENT_PROMPT_VERSION } from "@/lib/services/intake-agent-types";

type AgentProposalRow = Tables<"agent_proposals">;

function isCoordinatorRow(row: AgentProposalRow) {
  return (
    row.kind !== "compliance_flag" &&
    row.kind !== "offer_analysis" &&
    row.kind !== "intake_summary" &&
    row.kind !== "broker_digest" &&
    row.kind !== "broker_decision_brief" &&
    row.prompt_version !== INTAKE_AGENT_PROMPT_VERSION
  );
}

function payloadOf(row: AgentProposalRow): ProposalPayload {
  const raw =
    row.status === "edited" && row.edited_payload
      ? row.edited_payload
      : row.payload;
  return raw as unknown as ProposalPayload;
}

function kindLabel(kind: string) {
  if (kind === "task") return "Task";
  if (kind === "comms_draft") return "Comms draft";
  if (kind === "risk_flag") return "Risk flag";
  return kind;
}

export function DealCoordinatorPanel({
  dealId,
  initialProposals,
}: {
  dealId: string;
  initialProposals: AgentProposalRow[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialProposals.filter(isCoordinatorRow));
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  const [dismissReason, setDismissReason] = useState<Record<string, string>>({});

  const open = useMemo(
    () => rows.filter((r) => r.status === "proposed"),
    [rows],
  );
  const decided = useMemo(
    () => rows.filter((r) => r.status !== "proposed"),
    [rows],
  );

  async function generate() {
    setBusy("generate");
    try {
      const result = await generateDealProposalsAction(dealId);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast(
        result.data.reusedExisting
          ? "No new proposals — deal snapshot unchanged."
          : `Generated ${result.data.proposals.length} proposal(s).`,
      );
      router.refresh();
      setRows((prev) => {
        const byId = new Map(prev.map((r) => [r.id, r]));
        for (const row of result.data.proposals) byId.set(row.id, row);
        return [...byId.values()].sort((a, b) =>
          b.created_at.localeCompare(a.created_at),
        );
      });
    } finally {
      setBusy(null);
    }
  }

  async function accept(id: string) {
    setBusy(id);
    try {
      const result = await acceptDealProposalAction(id);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Proposal accepted.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function startEdit(row: AgentProposalRow) {
    setEditingId(row.id);
    setDraftText(JSON.stringify(payloadOf(row), null, 2));
  }

  async function saveEdit(id: string) {
    setBusy(id);
    try {
      let parsed: ProposalPayload;
      try {
        parsed = JSON.parse(draftText) as ProposalPayload;
      } catch {
        toast("Edited payload must be valid JSON.");
        return;
      }
      const result = await editDealProposalAction(id, parsed);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Proposal edited and applied.");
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
      const result = await dismissDealProposalAction(id, dismissReason[id]);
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

  async function sendComms(id: string) {
    setBusy(id);
    try {
      const result = await sendAcceptedCommsDraftAction(id);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Message sent.");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function renderPayload(row: AgentProposalRow) {
    const p = payloadOf(row);
    if (row.kind === "task") {
      const t = p as TaskProposalPayload;
      return (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-forest">{t.title}</p>
          <p className="text-muted">{t.why}</p>
          <p className="text-xs text-muted">
            Due context: {t.dueContext ?? "—"} · Owner role: {t.ownerRole ?? "—"}
          </p>
        </div>
      );
    }
    if (row.kind === "comms_draft") {
      const c = p as CommsDraftProposalPayload;
      return (
        <div className="space-y-1 text-sm">
          <p className="text-muted">
            To {c.recipientName || c.recipientRole} · {c.channel} · thread {c.threadKey}
          </p>
          <pre className="whitespace-pre-wrap rounded-lg bg-warm p-3 text-sm text-forest">
            {c.body}
          </pre>
        </div>
      );
    }
    const r = p as RiskFlagProposalPayload;
    return (
      <div className="space-y-1 text-sm">
        <p className="font-medium text-forest">{r.what}</p>
        <p className="text-xs text-muted">When: {r.when ?? "—"}</p>
        <p className="text-xs text-muted">Evidence: {(r.evidence ?? []).join("; ")}</p>
      </div>
    );
  }

  return (
    <section className="no-print rounded-2xl border border-line bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-forest">Deal Coordinator</h2>
          <p className="mt-1 text-sm text-muted">
            Shadow proposals only. Nothing sends or creates a task until you accept
            (comms still need Send after accept).
          </p>
        </div>
        <Button
          className="rounded-xl"
          disabled={busy === "generate"}
          onClick={() => void generate()}
        >
          {busy === "generate" ? "Generating…" : "Generate proposals"}
        </Button>
      </div>

      <div className="mt-5 space-y-4">
        <h3 className="text-sm font-semibold text-forest">Open ({open.length})</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted">No open proposals.</p>
        ) : (
          open.map((row) => (
            <div key={row.id} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">
                  {kindLabel(row.kind)} · proposed
                </p>
                <p className="text-xs text-muted">{row.created_at}</p>
              </div>
              <div className="mt-2">
                {editingId === row.id ? (
                  <textarea
                    className="mt-1 w-full rounded-xl border border-line px-3 py-2 font-mono text-xs"
                    rows={10}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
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
                      Edit
                    </Button>
                    <input
                      className="min-w-[10rem] flex-1 rounded-xl border border-line px-3 py-2 text-sm"
                      placeholder="Dismiss reason (optional)"
                      value={dismissReason[row.id] ?? ""}
                      onChange={(e) =>
                        setDismissReason((prev) => ({
                          ...prev,
                          [row.id]: e.target.value,
                        }))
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
            <div key={row.id} className="rounded-xl border border-line bg-warm/40 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                {kindLabel(row.kind)} · {row.status}
              </p>
              <div className="mt-2">{renderPayload(row)}</div>
              {row.kind === "comms_draft" &&
              (row.status === "accepted" || row.status === "edited") ? (
                <Button
                  className="mt-3 rounded-xl"
                  disabled={busy === row.id}
                  onClick={() => void sendComms(row.id)}
                >
                  Send message
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
