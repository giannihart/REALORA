import { isCitywideLocation } from "@/lib/geo/polygon";

/** Trailing place-name noise from autocomplete labels ("Gramercy Park" -> "Gramercy"). */
const TRAILING_SUFFIXES = new Set([
  "park",
  "heights",
  "hills",
  "square",
  "village",
  "beach",
  "gardens",
  "place",
  "district",
  "city",
  "side",
]);

/**
 * Marketing / slang labels that are not stable map neighborhoods.
 * Keep these out of search suggestions and boundary lookup — use the real area
 * (e.g. Greenwich Village) instead of NoHo / NoMad / Nolita / etc.
 */
const UNSUPPORTED_PLACE_NAMES = new Set([
  "noho",
  "no ho",
  "nomad",
  "no mad",
  "nolita",
  "no lita",
  "noita",
  "meatpacking",
  "meatpacking district",
  "meat packing",
  "meat packing district",
]);

export function locationPrimary(query: string) {
  return query.trim().toLowerCase().split(",")[0]?.trim() ?? "";
}

export function isUnsupportedPlaceName(query: string) {
  const primary = locationPrimary(query)
    .replace(/[’']/g, "'")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!primary) return false;
  if (UNSUPPORTED_PLACE_NAMES.has(primary)) return true;
  // Strip trailing "district" etc. once more for "Meatpacking District".
  const stripped = primary
    .split(/\s+/)
    .filter((part) => !TRAILING_SUFFIXES.has(part))
    .join(" ")
    .trim();
  return Boolean(stripped) && UNSUPPORTED_PLACE_NAMES.has(stripped);
}

/**
 * Soft match terms for a place autocomplete label.
 * "Gramercy Park, Manhattan, New York, NY" -> ["gramercy park", "gramercy"]
 */
export function locationMatchTerms(query: string): string[] {
  const primary = locationPrimary(query);
  if (!primary) return [];
  const terms = new Set<string>([primary]);
  const parts = primary.split(/[\s/|]+/).filter(Boolean);
  if (parts.length > 1) {
    const trimmed = [...parts];
    while (trimmed.length > 1 && TRAILING_SUFFIXES.has(trimmed[trimmed.length - 1]!)) {
      trimmed.pop();
    }
    const shortened = trimmed.join(" ").trim();
    // Skip tiny leftovers like "east" from "East Village".
    if (shortened && (shortened.includes(" ") || shortened.length >= 5)) {
      terms.add(shortened);
    }
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

export function matchesLocationFields(
  query: string,
  fields: {
    city: string;
    neighborhood: string;
    address: string;
    borough?: string;
  },
) {
  if (isCitywideLocation(query)) return true;
  const hay = `${fields.city} ${fields.neighborhood} ${fields.address} ${fields.borough ?? ""}`.toLowerCase();
  const terms = locationMatchTerms(query);
  if (terms.some((term) => hay.includes(term))) return true;
  const neighborhood = fields.neighborhood.trim().toLowerCase();
  if (neighborhood && terms.some((term) => term.includes(neighborhood) || neighborhood.includes(term))) {
    return true;
  }
  return false;
}
