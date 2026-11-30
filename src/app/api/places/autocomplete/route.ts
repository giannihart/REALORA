import { NextResponse } from "next/server";
import type { PlaceSuggestion } from "@/lib/google-maps/places";
import { isUnsupportedPlaceName } from "@/lib/geo/location-query";
import { suggestNeighborhoods } from "@/lib/nyc/boundaries";
import { geosearchAutocomplete } from "@/lib/nyc/geosearch";

export const dynamic = "force-dynamic";

const ALLOWED = new Set([
  "street_address",
  "premise",
  "subpremise",
  "route",
  "intersection",
  "neighborhood",
  "sublocality",
  "sublocality_level_1",
  "sublocality_level_2",
  "sublocality_level_3",
  "locality",
]);

type PlacePrediction = {
  placeId?: string;
  types?: string[];
  text?: { text?: string };
  structuredFormat?: {
    mainText?: { text?: string };
    secondaryText?: { text?: string };
  };
};

function mapsKey() {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
}

function formatLabel(main: string, secondary: string) {
  const place = secondary.replace(/,?\s*USA$/i, "").trim();
  return place ? `${main}, ${place}` : main;
}

function fromPrediction(prediction: PlacePrediction): PlaceSuggestion | null {
  const types = prediction.types ?? [];
  if (!types.some((type) => ALLOWED.has(type))) return null;
  const main = prediction.structuredFormat?.mainText?.text?.trim() || "";
  const secondary = prediction.structuredFormat?.secondaryText?.text?.trim() || "";
  const label = formatLabel(main || prediction.text?.text || "", secondary);
  if (!label) return null;
  if (isUnsupportedPlaceName(main || label)) return null;
  return {
    id: prediction.placeId || label,
    label,
    main: main || label,
    secondary: secondary.replace(/,?\s*USA$/i, "").trim(),
  };
}

async function googleSuggestions(input: string, types?: string[]): Promise<PlacePrediction[]> {
  const key = mapsKey();
  if (!key) return [];
  const body: Record<string, unknown> = {
    input,
    includedRegionCodes: ["us"],
  };
  if (types?.length) body.includedPrimaryTypes = types;
  try {
    const res = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "suggestions.placePrediction.placeId,suggestions.placePrediction.types,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.text",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      suggestions?: Array<{ placePrediction?: PlacePrediction }>;
    };
    return (payload.suggestions ?? [])
      .map((row) => row.placePrediction)
      .filter((row): row is PlacePrediction => row != null);
  } catch {
    return [];
  }
}

function suggestionKey(place: PlaceSuggestion) {
  return place.main
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\./g, "")
    .replace(/[^a-z0-9'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function secondaryRank(secondary: string) {
  // Prefer borough-qualified subtitles over bare "New York, NY".
  const s = secondary.toLowerCase();
  if (/(manhattan|brooklyn|queens|bronx|staten island)/.test(s)) return 2;
  if (/new york/.test(s)) return 1;
  return 0;
}

function dedupePush(hits: PlaceSuggestion[], place: PlaceSuggestion, _limit: number) {
  const key = suggestionKey(place);
  if (!key) return;
  const existing = hits.findIndex((row) => suggestionKey(row) === key);
  if (existing >= 0) {
    const current = hits[existing]!;
    if (secondaryRank(place.secondary) > secondaryRank(current.secondary)) {
      hits[existing] = place;
    }
    return;
  }
  hits.push(place);
}

async function nycFallbackSuggestions(query: string, looksLikeAddress: boolean): Promise<PlaceSuggestion[]> {
  const hits: PlaceSuggestion[] = [];

  if (!looksLikeAddress) {
    const neighborhoods = await suggestNeighborhoods(query, 8).catch(() => []);
    for (const row of neighborhoods) {
      dedupePush(hits, row, 8);
      if (hits.length >= 8) return hits;
    }
    // Neighborhood hits are enough — skip noisy street autocomplete.
    if (hits.length > 0) return hits;
  }

  const geoHits = await geosearchAutocomplete(query, 8).catch(() => []);
  for (const hit of geoHits) {
    const main = hit.address || hit.neighborhood || hit.label;
    const secondary = [hit.borough || hit.city, hit.state || "NY"].filter(Boolean).join(", ");
    const label = secondary ? `${main}, ${secondary}` : main;
    dedupePush(
      hits,
      {
        id: `geo:${hit.bbl || hit.label}`,
        label,
        main,
        secondary,
      },
      8,
    );
    if (hits.length >= 8) break;
  }

  return hits;
}

export async function GET(request: Request) {
  const text = new URL(request.url).searchParams.get("text") ?? "";
  const query = text.trim();
  if (query.length < 2) return NextResponse.json([] satisfies PlaceSuggestion[]);

  const looksLikeAddress = /^\d/.test(query);
  // Slang areas (NoHo, NoMad, …) are not searchable map neighborhoods.
  if (!looksLikeAddress && isUnsupportedPlaceName(query)) {
    return NextResponse.json([] satisfies PlaceSuggestion[]);
  }
  const groups = looksLikeAddress
    ? [googleSuggestions(query, ["street_address", "premise", "route"])]
    : [googleSuggestions(query, ["locality", "neighborhood", "sublocality"])];

  const batches = await Promise.all(groups);
  const hits: PlaceSuggestion[] = [];
  for (const prediction of batches.flat()) {
    const place = fromPrediction(prediction);
    if (!place) continue;
    dedupePush(hits, place, 8);
    if (hits.length >= 8) break;
  }

  const nycHits = hits.filter((place) =>
    /new york|\bny\b|manhattan|brooklyn|queens|bronx|staten island/i.test(
      `${place.label} ${place.secondary}`,
    ),
  );
  if (nycHits.length > 0) {
    return NextResponse.json(nycHits);
  }

  // Google quota / outage / empty / non-NYC → local NYC neighborhoods + geosearch.
  const fallback = await nycFallbackSuggestions(query, looksLikeAddress);
  return NextResponse.json(fallback);
}
