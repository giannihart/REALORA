"use client";

import { useState } from "react";
import { Check, Star } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cn, formatPrice } from "@/lib/format";
import { type ServiceSnapshot } from "@/lib/services/service-state";
import type {
  OwnProviderDetails,
  ServiceVendor,
  VendorCategory,
} from "@/lib/types";

function formatWhen(date?: string, time?: string) {
  if (!date || !time) return null;
  try {
    const weekday = new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
      weekday: "long",
    });
    return `${weekday}, ${time}`;
  } catch {
    return `${date} · ${time}`;
  }
}

export function ServiceGroup({
  category,
  vendors,
  snapshot,
  interactive,
  showFee,
  onChoose,
  onSchedule,
  setupBlocked,
}: {
  category: VendorCategory;
  /** Timing hint removed from the choose header; accepted so existing callers keep compiling. */
  when?: string;
  vendors: ServiceVendor[];
  snapshot: ServiceSnapshot;
  interactive: boolean;
  showFee?: boolean;
  onChoose?: (vendorId: string) => void;
  /** Bring-my-own is hidden for now; accepted so existing callers keep compiling. */
  onSaveOwn?: (input: OwnProviderDetails) => void;
  onSchedule?: (vendorId: string, date: string, time: string) => void;
  setupBlocked?: (vendor: ServiceVendor) => boolean;
}) {
  const recommended =
    vendors.find((v) => v.recommended) ?? vendors[0] ?? null;
  const others = vendors.filter((v) => v.id !== recommended?.id);
  const [date, setDate] = useState("2026-10-24");
  const [time, setTime] = useState("10:00");

  const selectedId = snapshot.vendorId;
  const phase = snapshot.phase;
  const terminal = phase === "completed";
  const needsTime = category === "Inspector";

  function cardSelected(id: string) {
    if (!selectedId || snapshot.isOwn) return false;
    return selectedId === id;
  }

  function renderProviderCard(v: ServiceVendor, suggested: boolean) {
    const selected = cardSelected(v.id);
    const muted = Boolean(selectedId) && !selected && phase !== "none" && !snapshot.isOwn;
    const blocked = setupBlocked?.(v) ?? false;
    return (
      <div
        key={v.id}
        className={cn(
          "flex flex-col rounded-2xl border bg-white p-4 transition",
          selected && !terminal && "border-forest",
          selected && terminal && "border-line opacity-70",
          !selected && "border-line",
          muted && "opacity-50",
        )}
      >
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-forest">{v.name}</p>
            {v.rating > 0 ? (
              <p className="mt-0.5 flex items-center gap-1 text-xs leading-5 text-forest">
                <Star size={12} strokeWidth={2} className="fill-current text-forest" />
                <span className="inline-flex items-center gap-1">
                  {Number(v.rating).toFixed(1)}/5
                  {v.ratingSource === "google" ? (
                    <>
                      {" "}
                      on
                      <img
                        src="/brands/google-wordmark.png"
                        alt="Google"
                        className="relative top-px h-3.5 w-auto"
                      />
                    </>
                  ) : null}
                </span>
              </p>
            ) : null}
            {showFee ? (
              <p className="mt-1.5 text-sm font-medium text-forest">
                {formatPrice(v.price)}
              </p>
            ) : null}
          </div>
          {suggested && phase === "none" ? (
            <Badge tone="lime">Realora&apos;s pick</Badge>
          ) : null}
          {selected && phase === "chosen" ? (
            <Badge tone="lime">
              <Check size={12} strokeWidth={2.5} />
              Chosen
            </Badge>
          ) : null}
        </div>

        {selected && phase === "scheduled" ? (
          <p className="mt-3 text-sm font-medium text-forest">
            {formatWhen(snapshot.date, snapshot.time)}
          </p>
        ) : null}
        {selected && phase === "completed" ? (
          <p className="mt-3 text-xs text-muted">{snapshot.outcome}</p>
        ) : null}

        {blocked && interactive && !terminal ? (
          <p className="mt-3 text-xs text-muted">
            Vendor setup required. This vendor cannot take paid bookings yet.
          </p>
        ) : null}

        {interactive && !terminal ? (
          <div className="mt-3">
            {selected && phase === "chosen" && needsTime && onSchedule && !blocked ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="h-9 rounded-xl border border-line px-2 text-xs"
                  />
                  <input
                    type="time"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    className="h-9 rounded-xl border border-line px-2 text-xs"
                  />
                </div>
                <Button
                  variant="lime"
                  className="h-8 w-full rounded-full text-xs"
                  onClick={() => onSchedule(v.id, date, time)}
                >
                  Confirm time
                </Button>
              </div>
            ) : !selected && phase !== "scheduled" ? (
              <Button
                variant="outline"
                className="h-8 rounded-full px-3 text-xs"
                onClick={() => onChoose?.(v.id)}
              >
                Choose
              </Button>
            ) : selected && phase === "chosen" && !needsTime && !blocked ? (
              <Button
                variant="lime"
                className="h-8 rounded-full px-3 text-xs"
                onClick={() => onSchedule?.(v.id, date, time)}
              >
                Book
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <h4 className="text-sm font-semibold text-forest">Choose {category}</h4>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {recommended ? renderProviderCard(recommended, true) : null}
        {others.map((v) => renderProviderCard(v, false))}
      </div>
    </div>
  );
}
