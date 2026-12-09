"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { DisclosureChevron } from "@/components/ui/DisclosureChevron";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { cn } from "@/lib/format";

export type FaqItem = {
  q: string;
  a: string;
};

type FaqSectionProps = {
  title?: string;
  items: readonly FaqItem[];
  askPlaceholder?: string;
  className?: string;
};

export function FaqSection({
  title = "Common questions",
  items,
  askPlaceholder = "Ask anything…",
  className,
}: FaqSectionProps) {
  const [open, setOpen] = useState<number | null>(0);
  const [askDraft, setAskDraft] = useState("");
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [askPending, setAskPending] = useState(false);
  const [askOpen, setAskOpen] = useState(true);
  const [honeypot, setHoneypot] = useState("");
  const formStartedAt = useRef<number>(Date.now());

  useEffect(() => {
    formStartedAt.current = Date.now();
  }, []);

  async function submitAsk() {
    const q = askDraft.trim();
    if (!q || askPending) return;
    setAskPending(true);
    setAskAnswer(null);
    setAskOpen(true);
    try {
      const res = await fetch("/api/faq-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          company: honeypot,
          formStartedAt: formStartedAt.current,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { answer?: string; error?: string }
        | null;
      if (!res.ok) {
        setAskAnswer(
          body?.error?.trim() ||
            "We couldn’t look that up just now. Try again in a moment, or email support@realora.com.",
        );
        return;
      }
      setAskAnswer(
        body?.answer?.trim() ||
          "That isn’t covered in what we publish here. Check the questions above, or email support@realora.com.",
      );
    } catch {
      setAskAnswer(
        "We couldn’t look that up just now. Try again in a moment, or email support@realora.com.",
      );
    } finally {
      setAskPending(false);
    }
  }

  return (
    <div className={cn(className)}>
      <h2 className="font-sans text-3xl font-semibold tracking-tight text-forest">{title}</h2>
      <div className="mt-6 overflow-hidden rounded-3xl border border-line bg-white">
        {items.map((item, i) => {
          const isOpen = open === i;
          return (
            <div key={item.q} className={cn(i > 0 && "border-t border-line")}>
              <button
                type="button"
                className="flex w-full items-start justify-between gap-4 px-5 py-4 text-left"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
              >
                <span className="text-sm font-semibold text-forest">{item.q}</span>
                <DisclosureChevron open={isOpen} className="mt-0.5" />
              </button>
              <SmoothCollapse open={isOpen}>
                <p className="px-5 pb-5 text-sm leading-6 text-muted">{item.a}</p>
              </SmoothCollapse>
            </div>
          );
        })}
        <div className="border-t border-line">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitAsk();
            }}
          >
            {/* Honeypot — leave empty. Hidden from people, filled by naive bots. */}
            <label className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
              Company
              <input
                type="text"
                name="company"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </label>
            <div className="flex w-full items-start justify-between gap-4 px-5 py-4">
              <input
                type="text"
                value={askDraft}
                maxLength={300}
                onChange={(e) => {
                  const next = e.target.value;
                  setAskDraft(next);
                  if (!next.trim()) {
                    setAskAnswer(null);
                    setAskOpen(true);
                  }
                }}
                placeholder={askPlaceholder}
                disabled={askPending}
                className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-forest outline-none placeholder:text-forest/40 disabled:opacity-60"
                aria-label="Ask anything"
              />
              {askAnswer && !askPending ? (
                <button
                  type="button"
                  className="shrink-0 text-muted"
                  onClick={() => setAskOpen((o) => !o)}
                  aria-expanded={askOpen}
                  aria-label={askOpen ? "Hide answer" : "Show answer"}
                >
                  <DisclosureChevron open={askOpen} className="mt-0.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="shrink-0 text-muted disabled:opacity-40"
                  disabled={askPending || !askDraft.trim()}
                  aria-label="Ask question"
                >
                  <ChevronRight className="mt-0.5 h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          </form>
          <SmoothCollapse open={askPending || Boolean(askAnswer && askOpen)}>
            {askPending ? (
              <p className="px-5 pb-5 text-sm leading-6 text-muted">Looking that up…</p>
            ) : askAnswer ? (
              <p className="px-5 pb-5 text-sm leading-6 text-muted">{askAnswer}</p>
            ) : null}
          </SmoothCollapse>
        </div>
      </div>
    </div>
  );
}
