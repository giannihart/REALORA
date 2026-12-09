/** Last /buy search URL — restores filters when returning from a listing. */
export const BUY_SEARCH_STORAGE_KEY = "realora:buy-search";

export function rememberBuySearchHref(href: string) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(BUY_SEARCH_STORAGE_KEY, href);
  } catch {
    /* private mode / quota */
  }
}

export function readRememberedBuySearchHref(): string {
  if (typeof window === "undefined") return "/buy";
  try {
    const raw = window.sessionStorage.getItem(BUY_SEARCH_STORAGE_KEY)?.trim();
    if (raw && raw.startsWith("/buy")) return raw;
  } catch {
    /* private mode */
  }
  return "/buy";
}
