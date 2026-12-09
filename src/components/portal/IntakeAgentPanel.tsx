"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import {
  acceptIntakeProposalAction,
  dismissIntakeProposalAction,
  editIntakeProposalAction,
  generateIntakeTriageAction,
} from "@/lib/actions/intake-agent";
import { sendAcceptedCommsDraftAction } from "@/lib/actions/deal-coordinator";
import type { Tables } from "@/lib/database.types";
import { INTAKE_AGENT_PROMPT_VERSION } from "@/lib/services/intake-agent-types";
import type { IntakeSummaryProposalPayload } from "@/lib/services/intake-agent-types";
import type {
  CommsDraftProposalPayload,
  TaskProposalPayload,
} from "@/lib/services/deal-coordinator-types";

type AgentProposalRow = Tables<"agent_proposals">;

function isIntakeRow(row: AgentProposalRow) {
  return (
    row.kind === "intake_summary" || row.prompt_version === INTAKE_AGENT_PROMPT_VERSION
  );
}

function effectivePayload(row: AgentProposalRow): unknown {
  return row.status === "edited" && row.edited_payload ? row.edited_payload : row.payload;
}

export function IntakeAgentPanel({
  intakeId,
  initialRows,
}: {
  intakeId: string;
  initialRows: AgentProposalRow[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows.filter(isIntakeRow));
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [dismissReason, setDismissReason] = useState<Record<string, string>>({});

  const open = useMemo(() => rows.filter((r) => r.status === "proposed"), [rows]);
  const decided = useMemo(() => rows.filter((r) => r.status !== "proposed"), [rows]);

  async function generate() {
    setBusy("generate");
    try {
      const result = await generateIntakeTriageAction(intakeId);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast(
        result.data.reusedExisting
          ? "No new triage — intake snapshot unchanged."
          : `Generated ${result.data.proposals.length} intake draft(s).`,
      );
      router.refresh();
      setRows((prev) => {
        const byId = new Map(prev.map((r) => [r.id, r]));
        for (const row of result.data.proposals) byId.set(row.id, row);
        return [...byId.values()]
          .filter(isIntakeRow)
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
      });
    } finally {
      setBusy(null);
    }
  }

  async function accept(id: string) {
    setBusy(id);
    try {
      const result = await acceptIntakeProposalAction(id);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast(
        result.data.kind === "task"
          ? "Chase task created."
          : result.data.kind === "comms_draft"
            ? "Draft accepted — send when ready."
            : "Intake summary accepted.",
      );
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function startEdit(row: AgentProposalRow) {
    setEditingId(row.id);
    const payload = effectivePayload(row) as Record<string, unknown>;
    if (row.kind === "comms_draft") {
      setEditText(typeof payload.body === "string" ? payload.body : "");
    } else if (row.kind === "task") {
      setEditText(typeof payload.title === "string" ? payload.title : "");
    } else {
      setEditText(typeof payload.narrative === "string" ? payload.narrative : "");
    }
  }

  async function saveEdit(row: AgentProposalRow) {
    setBusy(row.id);
    try {
      const result = await editIntakeProposalAction(
        row.id,
        row.kind === "comms_draft"
          ? { body: editText }
          : row.kind === "task"
            ? { title: editText }
            : { narrative: editText },
      );
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Proposal edited.");
      setEditingId(null);
      setRows((prev) => prev.map((r) => (r.id === row.id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function dismiss(id: string) {
    setBusy(id);
    try {
      const result = await dismissIntakeProposalAction(id, dismissReason[id]);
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
      toast("First response sent as AE-initiated message.");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function renderRow(row: AgentProposalRow) {
    const payload = effectivePayload(row);

    if (row.kind === "intake_summary") {
      const p = payload as IntakeSummaryProposalPayload;
      return (
        <div className="space-y-2 text-sm">
          <pre className="whitespace-pre-wrap rounded-lg bg-warm p-3 text-sm text-forest">
            {p.narrative}
          </pre>
          <p className="text-xs text-muted">Stage: {p.stage}</p>
          <div className="space-y-1">
            {(p.facts ?? []).map((fact) => (
              <p key={`${fact.source}:${fact.field}:${fact.claim}`} className="text-xs text-muted">
                <span className="font-medium text-forest">[{fact.source}]</span> {fact.field}:{" "}
                {fact.claim}
              </p>
            ))}
          </div>
          {p.missing?.length ? (
            <p className="text-xs text-muted">
              Missing: {p.missing.map((m) => m.label).join("; ")}
            </p>
          ) : (
            <p className="text-xs text-muted">Missing: none</p>
          )}
          {p.discrepancies?.length ? (
            <p className="text-xs text-amber-800">
              Discrepancies flagged:{" "}
              {p.discrepancies
                .map((d) => `${d.field} (intake=${d.intakeValue} / acris=${d.acrisValue})`)
                .join("; ")}
            </p>
          ) : null}
        </div>
      );
    }

    if (row.kind === "task") {
      const p = payload as TaskProposalPayload;
      return (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-forest">{p.title}</p>
          <p className="text-muted">{p.why}</p>
          <p className="text-xs text-muted">Evidence: {(p.evidence ?? []).join("; ")}</p>
        </div>
      );
    }

    const p = payload as CommsDraftProposalPayload;
    return (
      <div className="space-y-1 text-sm">
        <p className="text-xs text-muted">
          To {p.recipientRole}
          {p.recipientName ? ` · ${p.recipientName}` : ""} · {p.channel}
        </p>
        <pre className="whitespace-pre-wrap rounded-lg bg-warm p-3 text-sm text-forest">
          {p.body}
        </pre>
      </div>
    );
  }

  function kindLabel(kind: string) {
    if (kind === "intake_summary") return "Intake summary";
    if (kind === "task") return "Chase task";
    if (kind === "comms_draft") return "First-response draft";
    return kind;
  }

  return (
    <section className="no-print rounded-2xl border border-teal-800/20 bg-teal-50/30 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-forest">Intake Agent</h2>
          <p className="mt-1 text-sm text-muted">
            Triage drafts only. Facts carry provenance. Nothing is sent until you accept and send.
          </p>
        </div>
        <Button
          className="rounded-xl"
          disabled={busy === "generate"}
          onClick={() => void generate()}
        >
          {busy === "generate" ? "Drafting…" : "Draft intake triage"}
        </Button>
      </div>

      <div className="mt-5 space-y-4">
        <h3 className="text-sm font-semibold text-forest">Open ({open.length})</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted">No open intake drafts.</p>
        ) : (
          open.map((row) => (
            <div key={row.id} className="rounded-xl border border-teal-900/15 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-teal-900/70">
                  {kindLabel(row.kind)} · proposed
                </p>
                <p className="text-xs text-muted">{row.created_at}</p>
              </div>
              <div className="mt-2">
                {editingId === row.id ? (
                  <textarea
                    className="w-full rounded-xl border border-line px-3 py-2 text-sm"
                    rows={row.kind === "task" ? 2 : 8}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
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
                      onClick={() => void saveEdit(row)}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">
                  {kindLabel(row.kind)} · {row.status}
                </p>
                {row.kind === "comms_draft" &&
                (row.status === "accepted" || row.status === "edited") ? (
                  <Button
                    className="rounded-xl"
                    disabled={busy === row.id}
                    onClick={() => void sendComms(row.id)}
                  >
                    Send to seller
                  </Button>
                ) : null}
              </div>
              <div className="mt-2">{renderRow(row)}</div>
              {row.dismiss_reason ? (
                <p className="mt-2 text-xs text-muted">Dismissed: {row.dismiss_reason}</p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
