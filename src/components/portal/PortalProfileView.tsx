"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DisclosureChevron } from "@/components/ui/DisclosureChevron";
import { useAppData } from "@/lib/data/use-app-data";
import { formatPersonName } from "@/lib/format";
import {
  clearProfilePhoto,
  readProfilePhoto,
  writeProfilePhoto,
} from "@/lib/profile-photo";
import type { Role } from "@/lib/types";

function ProfileRow({
  label,
  children,
  wide,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className={
        wide
          ? "grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-x-4 sm:grid-cols-[10rem_minmax(0,1fr)]"
          : "grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
      }
    >
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="justify-self-end text-right text-sm font-medium text-forest">
        {children}
      </dd>
    </div>
  );
}

export function PortalProfileView({ role }: { role: Role | "broker" }) {
  const setRole = useAppData((s) => s.setRole);
  const user = useAppData((s) => s.user);
  const appRole = useAppData((s) => s.appRole);
  const brokerage = useAppData((s) => s.brokerage);
  const fileRef = useRef<HTMLInputElement>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);

  const displayName = user.name ? formatPersonName(user.name) : "Your profile";
  const roleLabel =
    role === "broker"
      ? appRole === "admin"
        ? "Admin"
        : "Broker"
      : role === "buyer"
        ? "Buyer"
        : "Seller";
  const showSwitch = role !== "broker";
  const switchTo = role === "buyer" ? "seller" : "buyer";
  const switchHref = role === "buyer" ? "/sell" : "/portal/buyer";
  const switchLabel =
    role === "buyer" ? "Switch to seller portal" : "Switch to buyer portal";

  useEffect(() => {
    setPhotoUrl(readProfilePhoto(user.id, user.email));
  }, [user.id, user.email]);

  function onPickPhoto(file: File | null) {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const next = typeof reader.result === "string" ? reader.result : null;
      if (!next) return;
      setPhotoUrl(next);
      writeProfilePhoto(next, user.id, user.email);
    };
    reader.readAsDataURL(file);
  }

  function clearPhoto() {
    setPhotoUrl(null);
    clearProfilePhoto(user.id, user.email);
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-sans text-2xl font-semibold tracking-tight text-forest">
          Profile
        </h1>
        <p className="mt-1 text-sm text-muted">
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(15rem,17rem)_minmax(0,1fr)] lg:items-stretch">
        <section className="relative flex h-full flex-col overflow-visible rounded-2xl border border-line bg-white">
          <div className="absolute left-4 top-4 z-10">
            <Badge tone="lime">{roleLabel}</Badge>
          </div>
          <div className="flex flex-1 flex-col items-center justify-center px-5 pb-5 pt-14 text-center sm:px-6">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => {
                onPickPhoto(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            {photoUrl ? (
              <div className="grid h-28 w-28 place-items-center overflow-hidden rounded-full border border-line bg-warm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photoUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label="Add profile photo"
                className="group relative grid h-28 w-28 place-items-center overflow-hidden rounded-full border border-line bg-warm transition hover:border-forest/25 hover:bg-sand"
              >
                <UserRound
                  size={40}
                  strokeWidth={1.5}
                  className="text-forest transition group-hover:opacity-0"
                />
                <Plus
                  size={32}
                  strokeWidth={1.75}
                  className="pointer-events-none absolute text-forest opacity-0 transition group-hover:opacity-100"
                />
              </button>
            )}
            <h2 className="mt-3 text-lg font-semibold tracking-tight text-forest">
              {displayName}
            </h2>
          </div>
          <div className="flex justify-end rounded-b-2xl border-t border-line bg-warm/40 px-5 py-3.5 sm:px-6">
            <div className="relative">
              <button
                type="button"
                aria-expanded={optionsOpen}
                aria-haspopup="menu"
                onClick={() => setOptionsOpen((open) => !open)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-4 text-sm font-medium text-forest transition hover:bg-warm"
              >
                Options
                <DisclosureChevron open={optionsOpen} size={14} />
              </button>
              {optionsOpen ? (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-30 cursor-default"
                    aria-label="Close options"
                    onClick={() => setOptionsOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-40 mt-1.5 w-max min-w-[12rem] rounded-2xl border border-line bg-white p-1.5 shadow-xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={Boolean(photoUrl)}
                      className="flex w-full whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm font-medium text-forest transition hover:bg-warm disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => {
                        if (photoUrl) return;
                        setOptionsOpen(false);
                        fileRef.current?.click();
                      }}
                    >
                      Add image
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!photoUrl}
                      className="flex w-full whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm font-medium text-forest transition hover:bg-warm disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => {
                        if (!photoUrl) return;
                        setOptionsOpen(false);
                        fileRef.current?.click();
                      }}
                    >
                      Change image
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!photoUrl}
                      className="flex w-full whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm font-medium text-forest transition hover:bg-warm disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => {
                        if (!photoUrl) return;
                        setOptionsOpen(false);
                        clearPhoto();
                      }}
                    >
                      Delete image
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </section>

        <section className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-white">
          <div className="flex-1 px-5 py-5 sm:px-6 sm:py-6">
            <h2 className="text-base font-semibold tracking-tight text-forest">
              Account details
            </h2>
            <dl className="mt-6 space-y-4">
              <ProfileRow label="Name" wide={role === "broker"}>
                {user.name ? formatPersonName(user.name) : "—"}
              </ProfileRow>
              <ProfileRow label="Email" wide={role === "broker"}>
                {user.email || "—"}
              </ProfileRow>
              {role !== "broker" ? (
                <ProfileRow label="Phone">
                  {user.phone?.trim() || "—"}
                </ProfileRow>
              ) : null}
              {role === "broker" ? (
                <>
                  <ProfileRow label="Role" wide>
                    {roleLabel}
                  </ProfileRow>
                  <ProfileRow label="Brokerage" wide>
                    {brokerage?.legalName || "—"}
                  </ProfileRow>
                  <ProfileRow label="License" wide>
                    {brokerage?.licenseNumber || "—"}
                  </ProfileRow>
                </>
              ) : null}
              {role !== "broker" ? (
                <ProfileRow label="Identity">
                  <Badge tone={user.verifiedId ? "good" : "neutral"}>
                    {user.verifiedId ? "Verified" : "Not verified"}
                  </Badge>
                </ProfileRow>
              ) : null}
              {role === "seller" ? (
                <ProfileRow label="Ownership">
                  <Badge tone={user.verifiedOwnership ? "good" : "neutral"}>
                    {user.verifiedOwnership ? "Verified" : "Not verified"}
                  </Badge>
                </ProfileRow>
              ) : null}
            </dl>
          </div>
          {showSwitch ? (
            <div className="flex justify-end rounded-b-2xl border-t border-line bg-warm/40 px-5 py-3.5 sm:px-6">
              <Button
                href={switchHref}
                variant="outline"
                className="h-9 shrink-0 rounded-full px-4"
                onClick={() => setRole(switchTo)}
              >
                {switchLabel}
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
