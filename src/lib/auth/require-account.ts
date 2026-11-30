"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAppData } from "@/lib/data/use-app-data";

/** Run `action` if signed in; otherwise send the user to create account. */
export function useRequireAccount() {
  const signedIn = useAppData((s) => s.user.signedIn);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  return function requireAccount(action?: () => void): boolean {
    if (signedIn) {
      action?.();
      return true;
    }
    const qs = searchParams.toString();
    const next = qs ? `${pathname}?${qs}` : pathname || "/buy";
    router.push(`/auth?mode=signup&next=${encodeURIComponent(next)}`);
    return false;
  };
}
