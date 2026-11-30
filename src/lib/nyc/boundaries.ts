import {
  isUnsupportedPlaceName,
  locationMatchTerms,
  locationPrimary,
} from "@/lib/geo/location-query";
import {
  asBoundaryGeometry,
  boundsToPolygon,
  isApproxBoundaryGeometry,
  isCitywideLocation,
  unionGeometries,
  type BoundaryGeometry,
  type PlaceBoundary,
} from "@/lib/geo/polygon";
import {
  SOCRATA_DATASETS,
  socrataGeoJsonUrl,
  socrataHeaders,
  socrataResourceUrl,
} from "@/lib/nyc/opendata";

type NtaIndexRow = { ntaname: string; boroname: string };

const CITY_DROP =
  /\b(new york city|new york|nyc|ny|usa|united states)\b/gi;
const BOROUGH_DROP = /\b(manhattan|brooklyn|queens|bronx|the bronx|staten island)\b/gi;

const BOROUGHS: { key: string; name: string }[] = [
  { key: "manhattan", name: "Manhattan" },
  { key: "brooklyn", name: "Brooklyn" },
  { key: "queens", name: "Queens" },
  { key: "bronx", name: "Bronx" },
  { key: "the bronx", name: "Bronx" },
  { key: "staten island", name: "Staten Island" },
];

/** Map common labels / nicknames onto strings that hit NYC NTA names. */
const ALIASES: Record<string, string> = {
  uws: "upper west side",
  ues: "upper east side",
  dumbo: "dumbo",
  soho: "soho",
  tribeca: "tribeca",
  "tri beca": "tribeca",
  fidi: "financial district",
  "financial district": "financial district",
  "bed-stuy": "bedford-stuyvesant",
  bedstuy: "bedford-stuyvesant",
  "bed stuy": "bedford-stuyvesant",
  "gramercy park": "gramercy",
  "hudson yards": "hudson yards",
  "hells kitchen": "hell's kitchen",
  "hell's kitchen": "hell's kitchen",
  clinton: "hell's kitchen",
  "midtown east": "murray hill",
  "silk stocking": "upper east side",
};

const DISPLAY_NAMES: Record<string, string> = {
  soho: "SoHo",
  dumbo: "DUMBO",
  tribeca: "Tribeca",
  flatiron: "Flatiron",
  "little italy": "Little Italy",
  "west village": "West Village",
  "bedford-stuyvesant": "Bedford-Stuyvesant",
  gramercy: "Gramercy",
  "hell's kitchen": "Hell's Kitchen",
  "murray hill": "Murray Hill",
  "upper east side": "Upper East Side",
  "upper west side": "Upper West Side",
  "financial district": "Financial District",
  "hudson yards": "Hudson Yards",
  "greenwich village": "Greenwich Village",
};

function titleCasePlace(value: string) {
  const key = normalizeName(value);
  if (DISPLAY_NAMES[key]) return DISPLAY_NAMES[key];
  return value.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const NOMINATIM_PLACE_TYPES = new Set([
  "neighbourhood",
  "neighborhood",
  "suburb",
  "quarter",
  "city_district",
  "borough",
  "city",
  "town",
  "administrative",
  "political",
]);

/** Reject POI pin boxes; keep neighborhood-scale outlines. */
const MIN_BBOX_SPAN = 0.003;

let indexPromise: Promise<NtaIndexRow[]> | null = null;
const geomCache = new Map<string, BoundaryGeometry>();

function mapsKey() {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
}

function normalizeName(value: string) {
  return value
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\./g, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function applyAlias(value: string) {
  return ALIASES[value] ?? value;
}

function neighborhoodQuery(query: string) {
  return applyAlias(
    normalizeName(query.replace(CITY_DROP, " ").replace(BOROUGH_DROP, " ").replace(/,/g, " ")),
  );
}

function fullQuery(query: string) {
  return applyAlias(normalizeName(query.replace(CITY_DROP, " ").replace(/,/g, " ")));
}

function ntaParts(name: string) {
  return normalizeName(name)
    .split("-")
    .map((part) => part.trim())
    .filter(Boolean);
}

function closeAffix(a: string, b: string) {
  if (!a.startsWith(b) && !b.startsWith(a)) return false;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;
  // Avoid "green" matching "greenwich".
  return shorter.length >= 4 && shorter.length / longer.length >= 0.72;
}

function scoreNta(query: string, ntaname: string) {
  const n = normalizeName(ntaname);
  if (!query || !n) return 0;
  if (n === query) return 100;
  if (closeAffix(n, query)) return 90;
  const parts = ntaParts(ntaname);
  if (parts.some((part) => part === query)) return 85;
  if (parts.some((part) => closeAffix(part, query))) return 70;
  if (
    query.length >= 5 &&
    parts.some((part) => part.length >= 5 && (part.includes(query) || query.includes(part)))
  ) {
    return 65;
  }
  if (n.includes(query) && query.length >= 5) return 55;
  return 0;
}

function bestNtaScore(query: string, ntaname: string) {
  const seeds = new Set<string>();
  const primary = neighborhoodQuery(query);
  if (primary) seeds.add(primary);
  for (const term of locationMatchTerms(query)) {
    const aliased = applyAlias(normalizeName(term));
    if (aliased) seeds.add(aliased);
  }
  let best = 0;
  for (const seed of seeds) {
    best = Math.max(best, scoreNta(seed, ntaname));
  }
  return best;
}

function matchedBorough(query: string) {
  const q = fullQuery(query);
  return BOROUGHS.find((row) => row.key === q)?.name ?? null;
}

async function loadNtaIndex() {
  if (!indexPromise) {
    indexPromise = (async () => {
      const url = new URL(socrataResourceUrl(SOCRATA_DATASETS.nta2020));
      url.searchParams.set("$select", "ntaname,boroname");
      url.searchParams.set("$limit", "400");
      const res = await fetch(url, { headers: socrataHeaders(), cache: "force-cache" });
      if (!res.ok) throw new Error("nta-index");
      const rows = (await res.json()) as NtaIndexRow[];
      return rows.filter((row) => row.ntaname);
    })().catch((error) => {
      indexPromise = null;
      throw error;
    });
  }
  return indexPromise;
}

async function fetchNtaGeometries(names: string[]) {
  const missing = names.filter((name) => !geomCache.has(name));
  if (missing.length) {
    const quoted = missing.map((name) => `'${name.replace(/'/g, "''")}'`).join(",");
    const url = new URL(socrataGeoJsonUrl(SOCRATA_DATASETS.nta2020));
    url.searchParams.set("$where", `ntaname in (${quoted})`);
    url.searchParams.set("$limit", "80");
    const res = await fetch(url, { headers: socrataHeaders(), cache: "force-cache" });
    if (!res.ok) throw new Error("nta-geom");
    const payload = (await res.json()) as {
      features?: Array<{ properties?: { ntaname?: string }; geometry?: unknown }>;
    };
    for (const feature of payload.features ?? []) {
      const name = feature.properties?.ntaname;
      const geometry = asBoundaryGeometry(feature.geometry);
      if (name && geometry) geomCache.set(name, geometry);
    }
  }
  return names
    .map((name) => geomCache.get(name))
    .filter((geom): geom is BoundaryGeometry => geom != null);
}

function pickNtas(query: string, rows: NtaIndexRow[]) {
  if (!neighborhoodQuery(query) && !locationPrimary(query)) return [];
  const scored = rows
    .map((row) => ({ row, score: bestNtaScore(query, row.ntaname) }))
    .filter((row) => row.score >= 55)
    .sort((a, b) => b.score - a.score);
  const best = scored[0]?.score;
  if (!best) return [];
  const floor = best >= 90 ? 85 : best >= 70 ? 65 : best;
  return scored.filter((row) => row.score >= floor).map((row) => row.row);
}

function nominatimBboxPolygon(bbox: unknown): BoundaryGeometry | null {
  if (!Array.isArray(bbox) || bbox.length < 4) return null;
  const south = Number(bbox[0]);
  const north = Number(bbox[1]);
  const west = Number(bbox[2]);
  const east = Number(bbox[3]);
  if (![south, north, west, east].every(Number.isFinite)) return null;
  if (north - south < MIN_BBOX_SPAN && east - west < MIN_BBOX_SPAN) return null;
  return boundsToPolygon(south, north, west, east);
}

function hitGeometry(hit: {
  geojson?: unknown;
  boundingbox?: unknown;
  type?: string;
  class?: string;
}): { geometry: BoundaryGeometry; precision: "exact" | "approx" } | null {
  const fromGeo = asBoundaryGeometry(hit.geojson);
  if (fromGeo) {
    return {
      geometry: fromGeo,
      precision: isApproxBoundaryGeometry(fromGeo) ? "approx" : "exact",
    };
  }
  const fromBbox = nominatimBboxPolygon(hit.boundingbox);
  return fromBbox ? { geometry: fromBbox, precision: "approx" } : null;
}

function hitRank(hit: { type?: string; class?: string; geojson?: { type?: string } }) {
  const type = (hit.type || "").toLowerCase();
  const cls = (hit.class || "").toLowerCase();
  let score = 0;
  if (NOMINATIM_PLACE_TYPES.has(type) || cls === "boundary" || cls === "place") score += 40;
  if (hit.geojson?.type === "Polygon" || hit.geojson?.type === "MultiPolygon") score += 30;
  if (type === "neighbourhood" || type === "neighborhood" || type === "suburb" || type === "quarter") {
    score += 20;
  }
  return score;
}

async function nominatimSearch(query: string): Promise<PlaceBoundary | null> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("polygon_geojson", "1");
  url.searchParams.set("limit", "8");
  url.searchParams.set("countrycodes", "us");
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "REALORA/1.0 (map-boundaries)" },
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;
  const hits = (await res.json()) as Array<{
    display_name?: string;
    name?: string;
    geojson?: { type?: string };
    class?: string;
    type?: string;
    boundingbox?: unknown;
  }>;
  const ranked = [...hits].sort((a, b) => hitRank(b) - hitRank(a));
  for (const hit of ranked) {
    const parsed = hitGeometry(hit);
    if (!parsed) continue;
    // Skip obvious POIs when a better place-type isn't present.
    const type = (hit.type || "").toLowerCase();
    const cls = (hit.class || "").toLowerCase();
    if (
      (cls === "amenity" || cls === "shop" || cls === "tourism" || cls === "leisure") &&
      !NOMINATIM_PLACE_TYPES.has(type)
    ) {
      continue;
    }
    const name = hit.name || hit.display_name?.split(",")[0] || query;
    return { name, geometry: parsed.geometry, precision: parsed.precision };
  }
  return null;
}

async function nominatimBoundary(query: string): Promise<PlaceBoundary | null> {
  const primary = locationPrimary(query) || neighborhoodQuery(query);
  const variants = [
    query.trim(),
    primary ? `${primary}, New York, NY` : "",
    primary ? `${primary}, Manhattan, New York, NY` : "",
    primary ? `${primary} neighborhood, New York, NY` : "",
  ].filter((value, index, all) => value && all.indexOf(value) === index);

  for (const variant of variants) {
    const hit = await nominatimSearch(variant).catch(() => null);
    if (hit) return hit;
  }
  return null;
}

function inflateBounds(
  south: number,
  north: number,
  west: number,
  east: number,
  minSpan = MIN_BBOX_SPAN * 2,
): BoundaryGeometry | null {
  let s = south;
  let n = north;
  let w = west;
  let e = east;
  if (n - s < minSpan) {
    const mid = (n + s) / 2;
    s = mid - minSpan / 2;
    n = mid + minSpan / 2;
  }
  if (e - w < minSpan) {
    const mid = (e + w) / 2;
    w = mid - minSpan / 2;
    e = mid + minSpan / 2;
  }
  return boundsToPolygon(s, n, w, e);
}

async function googleViewportBoundary(query: string): Promise<PlaceBoundary | null> {
  const key = mapsKey();
  if (!key) return null;
  const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
  url.searchParams.set("address", query);
  url.searchParams.set("components", "country:US|administrative_area:NY");
  url.searchParams.set("key", key);
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;
  const payload = (await res.json()) as {
    results?: Array<{
      formatted_address?: string;
      address_components?: Array<{ long_name?: string; types?: string[] }>;
      geometry?: {
        location?: { lat?: number; lng?: number };
        viewport?: {
          northeast?: { lat?: number; lng?: number };
          southwest?: { lat?: number; lng?: number };
        };
        bounds?: {
          northeast?: { lat?: number; lng?: number };
          southwest?: { lat?: number; lng?: number };
        };
      };
    }>;
  };
  for (const result of payload.results ?? []) {
    const box = result.geometry?.bounds ?? result.geometry?.viewport;
    let south = box?.southwest?.lat;
    let north = box?.northeast?.lat;
    let west = box?.southwest?.lng;
    let east = box?.northeast?.lng;
    if (
      south == null ||
      north == null ||
      west == null ||
      east == null
    ) {
      const loc = result.geometry?.location;
      if (loc?.lat == null || loc.lng == null) continue;
      south = north = loc.lat;
      west = east = loc.lng;
    }
    const latSpan = Math.abs(north - south);
    const lngSpan = Math.abs(east - west);
    // Skip citywide boxes that dwarf a neighborhood search.
    if (latSpan > 0.35 || lngSpan > 0.35) continue;
    const geometry = inflateBounds(south, north, west, east);
    if (!geometry) continue;
    const neighborhood = result.address_components?.find((part) =>
      part.types?.some(
        (type) =>
          type === "neighborhood" ||
          type === "sublocality" ||
          type === "sublocality_level_1",
      ),
    )?.long_name;
    const name = neighborhood || locationPrimary(query) || result.formatted_address || query;
    return { name, geometry, precision: "approx" };
  }
  return null;
}

export type NeighborhoodSuggestion = {
  id: string;
  label: string;
  main: string;
  secondary: string;
};

/** Local NYC neighborhood suggestions (NTA index + aliases) when Google Places is down. */
export async function suggestNeighborhoods(
  query: string,
  limit = 8,
): Promise<NeighborhoodSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2 || isCitywideLocation(trimmed)) return [];
  // Don't invent slang areas (NoHo, NoMad, …) as searchable places.
  if (isUnsupportedPlaceName(trimmed)) return [];

  let ntaHits: Array<NeighborhoodSuggestion & { score: number }> = [];
  try {
    const index = await loadNtaIndex();
    ntaHits = index
      .map((row) => {
        const score = bestNtaScore(trimmed, row.ntaname);
        if (score < 55) return null;
        // Prefer a readable primary (first hyphen segment when query matches it).
        const parts = ntaParts(row.ntaname);
        const matchedPart =
          parts.find((part) => part === neighborhoodQuery(trimmed) || part.startsWith(neighborhoodQuery(trimmed))) ??
          parts[0] ??
          row.ntaname;
        const main = titleCasePlace(matchedPart);
        const secondary = `${row.boroname}, New York, NY`;
        return {
          id: `nta:${row.ntaname}`,
          label: `${main}, ${secondary}`,
          main,
          secondary,
          score,
        };
      })
      .filter((row): row is NeighborhoodSuggestion & { score: number } => row != null);
  } catch {
    ntaHits = [];
  }

  const seen = new Set<string>();
  return ntaHits
    .sort((a, b) => b.score - a.score || a.main.localeCompare(b.main))
    .filter((row) => {
      const key = normalizeName(row.main);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map(({ id, label, main, secondary }) => ({ id, label, main, secondary }));
}

export async function lookupPlaceBoundary(query: string): Promise<PlaceBoundary | null> {
  const trimmed = query.trim();
  if (isCitywideLocation(trimmed)) return null;
  // Slang / niche labels are not map neighborhoods — no outline, no invented box.
  if (isUnsupportedPlaceName(trimmed)) return null;

  const borough = matchedBorough(trimmed);
  if (borough) {
    const fromOsm = await nominatimBoundary(`${borough}, New York, NY`).catch(() => null);
    if (fromOsm) return { ...fromOsm, name: borough, precision: fromOsm.precision ?? "approx" };
    const fromGoogle = await googleViewportBoundary(`${borough}, New York, NY`).catch(() => null);
    if (fromGoogle) return { ...fromGoogle, name: borough, precision: "approx" };
  }

  try {
    const index = await loadNtaIndex();
    const matches = pickNtas(trimmed, index);
    if (matches.length) {
      const geometries = await fetchNtaGeometries(matches.map((row) => row.ntaname));
      const geometry = unionGeometries(geometries);
      if (geometry) {
        const name = matches.length === 1 ? matches[0]!.ntaname : neighborhoodQuery(trimmed);
        return { name, geometry, precision: "exact" };
      }
    }
  } catch {
    // Fall through to OpenStreetMap / Google.
  }

  const fromOsm = await nominatimBoundary(trimmed).catch(() => null);
  if (fromOsm) {
    return {
      ...fromOsm,
      precision: fromOsm.precision ?? (isApproxBoundaryGeometry(fromOsm.geometry) ? "approx" : "exact"),
    };
  }

  const fromGoogle = await googleViewportBoundary(trimmed).catch(() => null);
  return fromGoogle ? { ...fromGoogle, precision: "approx" } : null;
}
