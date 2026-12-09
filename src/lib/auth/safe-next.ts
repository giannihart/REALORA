/** Relative in-app paths only. Rejects protocol-relative and absolute URLs. */
export function safeNextPath(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//")) return fallback;
  if (trimmed.includes("://")) return fallback;
  return trimmed;
}

export function isSellerPortalPath(path: string): boolean {
  return path === "/portal/seller" || path.startsWith("/portal/seller/");
}

export function isBrokerPortalPath(path: string): string | null {
  if (path === "/portal/broker" || path.startsWith("/portal/broker/")) return path;
  return null;
}

export type AppRoleHint = "user" | "broker" | "admin";

export function isStaffAppRole(appRole: string | null | undefined): boolean {
  return appRole === "broker" || appRole === "admin";
}

export function portalHomeForIntent(
  intent: string | null | undefined,
  roleHint?: "buyer" | "seller",
  appRole?: AppRoleHint | null,
): string {
  // Staff landing is profile-backed, not form intent.
  if (isStaffAppRole(appRole)) return "/portal/broker";
  // New sellers (and buyers entering the seller portal) start on the sell flow.
  if (intent === "selling" || roleHint === "seller") return "/sell";
  if (intent === "buying" || intent === "offer" || roleHint === "buyer") return "/portal/buyer";
  return "/portal";
}

/**
 * Auth redirect after sign-in/up.
 * When profiles.app_role is broker|admin, land on the broker console
 * (unless next already points under /portal/broker). Buyer/seller paths unchanged.
 */
export function resolveAuthDestination(
  nextRaw: string | null | undefined,
  intent: string | null | undefined,
  roleHint?: "buyer" | "seller",
  appRole?: AppRoleHint | null,
): string {
  if (isStaffAppRole(appRole)) {
    const next = nextRaw ? safeNextPath(nextRaw, "/portal/broker") : "/portal/broker";
    return isBrokerPortalPath(next) ?? "/portal/broker";
  }

  const fallback = portalHomeForIntent(intent, roleHint, appRole);
  const dest = safeNextPath(nextRaw, fallback);
  if (isSellerPortalPath(dest)) return "/sell";
  return dest;
}
