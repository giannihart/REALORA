"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import {
  acceptComplianceFlagAction,
  dismissComplianceFlagAction,
  editComplianceFlagAction,
  generateComplianceFlagsAction,
} from "@/lib/actions/compliance-flags";
import type { Tables } from "@/lib/database.types";
import type {
  ComplianceFlagProposalPayload,
  DismissCategory,
} from "@/lib/services/compliance-agent-types";

type AgentProposalRow = Tables<"agent_proposals">;

function payloadOf(row: AgentProposalRow): ComplianceFlagProposalPayload {
  const raw =
    row.status === "edited" && row.edited_payload
      ? row.edited_payload
      : row.payload;
  return raw as unknown as ComplianceFlagProposalPayload;
}

const DISMISS_OPTIONS: { value: DismissCategory; label: string }[] = [
  { value: "false_positive", label: "False positive" },
  { value: "not_applicable", label: "Not applicable" },
  { value: "accepted_risk", label: "Accepted risk" },
];

export function ComplianceFlagsPanel({
  dealId,
  initialFlags,
}: {
  dealId: string;
  initialFlags: AgentProposalRow[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState(
    initialFlags.filter((r) => r.kind === "compliance_flag"),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editExplanation, setEditExplanation] = useState("");
  const [editRemediation, setEditRemediation] = useState("");
  const [dismissCategory, setDismissCategory] = useState<
    Record<string, DismissCategory | "">
  >({});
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
      const result = await generateComplianceFlagsAction(dealId);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast(
        result.data.reusedExisting
          ? "No new flags — deal snapshot unchanged."
          : result.data.proposals.length === 0
            ? "Scan complete — 0 flags."
            : `Raised ${result.data.proposals.length} flag(s).`,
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
      const result = await acceptComplianceFlagAction(id);
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Flag accepted — remediation task created.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function startEdit(row: AgentProposalRow) {
    const p = payloadOf(row);
    setEditingId(row.id);
    setEditExplanation(p.explanation);
    setEditRemediation(p.remediation);
  }

  async function saveEdit(id: string) {
    setBusy(id);
    try {
      const result = await editComplianceFlagAction(
        id,
        editExplanation,
        editRemediation,
      );
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Flag explanation edited — remediation task created.");
      setEditingId(null);
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function dismiss(id: string) {
    const category = dismissCategory[id];
    if (!category) {
      toast("Choose a dismiss category.");
      return;
    }
    setBusy(id);
    try {
      const result = await dismissComplianceFlagAction(
        id,
        category,
        dismissReason[id],
      );
      if (!result.ok) {
        toast(result.message);
        return;
      }
      toast("Flag dismissed.");
      setRows((prev) => prev.map((r) => (r.id === id ? result.data : r)));
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function renderFlag(row: AgentProposalRow) {
    const p = payloadOf(row);
    return (
      <div className="space-y-1 text-sm">
        <p className="font-medium text-forest">{p.finding}</p>
        <p className="text-muted">{p.explanation}</p>
        <p className="text-xs text-muted">Remediation: {p.remediation}</p>
        <p className="text-xs text-muted">
          {p.ruleId} · {p.severity} · Evidence: {(p.evidence ?? []).join("; ")}
        </p>
      </div>
    );
  }

  return (
    <section className="no-print rounded-2xl border border-amber-700/30 bg-amber-50/40 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-forest">Compliance flags</h2>
          <p className="mt-1 text-sm text-muted">
            Open flags: {open.length}. Flags only — absence of flags is not a clearance.
          </p>
        </div>
        <Button
          className="rounded-xl"
          disabled={busy === "generate"}
          onClick={() => void generate()}
        >
          {busy === "generate" ? "Scanning…" : "Scan for flags"}
        </Button>
      </div>

      <div className="mt-5 space-y-4">
        <h3 className="text-sm font-semibold text-forest">Open ({open.length})</h3>
        {open.length === 0 ? (
          <p className="text-sm text-muted">0 open flags.</p>
        ) : (
          open.map((row) => (
            <div
              key={row.id}
              className="rounded-xl border border-amber-800/20 bg-white p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-amber-900/70">
                  Compliance flag · proposed
                </p>
                <p className="text-xs text-muted">{row.created_at}</p>
              </div>
              <div className="mt-2">
                {editingId === row.id ? (
                  <div className="space-y-2">
                    <label className="block text-xs text-muted">
                      Explanation (editable)
                      <textarea
                        className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-sm"
                        rows={3}
                        value={editExplanation}
                        onChange={(e) => setEditExplanation(e.target.value)}
                      />
                    </label>
                    <label className="block text-xs text-muted">
                      Remediation (editable)
                      <textarea
                        className="mt-1 w-full rounded-xl border border-line px-3 py-2 text-sm"
                        rows={2}
                        value={editRemediation}
                        onChange={(e) => setEditRemediation(e.target.value)}
                      />
                    </label>
                    <p className="text-xs text-muted">
                      Finding and evidence stay locked to the rules engine.
                    </p>
                  </div>
                ) : (
                  renderFlag(row)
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
                    <select
                      className="rounded-xl border border-line px-3 py-2 text-sm"
                      value={dismissCategory[row.id] ?? ""}
                      onChange={(e) =>
                        setDismissCategory((prev) => ({
                          ...prev,
                          [row.id]: e.target.value as DismissCategory | "",
                        }))
                      }
                    >
                      <option value="">Dismiss category…</option>
                      {DISMISS_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <input
                      className="min-w-[10rem] flex-1 rounded-xl border border-line px-3 py-2 text-sm"
                      placeholder="Dismiss note (optional)"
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
          <h3 className="text-sm font-semibold text-forest">
            Decided ({decided.length})
          </h3>
          {decided.map((row) => (
            <div
              key={row.id}
              className="rounded-xl border border-line bg-white/70 p-4"
            >
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                Compliance flag · {row.status}
                {row.dismiss_category ? ` · ${row.dismiss_category}` : ""}
              </p>
              <div className="mt-2">{renderFlag(row)}</div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
