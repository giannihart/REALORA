/** Remembers the last buyer/seller portal used for the /portal chooser default. */

export type LastPortal = "buyer" | "seller";

const KEY = "realora-last-portal";

export function getLastPortal(): LastPortal | null {
  if (typeof window === "undefined") return null;
  const value = window.localStorage.getItem(KEY);
  return value === "buyer" || value === "seller" ? value : null;
}

export function setLastPortal(portal: LastPortal) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEY, portal);
}
