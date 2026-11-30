import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Requires Street View Static API enabled on the same Google Maps key. */
function mapsKey() {
  return (
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
    ""
  ).trim();
}

function parseCoord(raw: string | null): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseSize(raw: string | null): { w: number; h: number } {
  const match = /^(\d{2,4})x(\d{2,4})$/.exec(raw ?? "");
  if (!match) return { w: 320, h: 220 };
  const w = Math.min(640, Math.max(80, Number(match[1])));
  const h = Math.min(640, Math.max(80, Number(match[2])));
  return { w, h };
}

export async function GET(req: Request) {
  const key = mapsKey();
  if (!key) {
    return NextResponse.json({ error: "Google Maps is not configured" }, { status: 503 });
  }

  const url = new URL(req.url);
  const lat = parseCoord(url.searchParams.get("lat"));
  const lng = parseCoord(url.searchParams.get("lng"));
  const pano = url.searchParams.get("pano")?.trim() || null;
  const heading = parseCoord(url.searchParams.get("heading"));
  const { w, h } = parseSize(url.searchParams.get("size"));

  if (!pano && (lat == null || lng == null)) {
    return NextResponse.json({ error: "lat/lng or pano required" }, { status: 400 });
  }
  if (lat != null && (lat < -90 || lat > 90)) {
    return NextResponse.json({ error: "invalid lat" }, { status: 400 });
  }
  if (lng != null && (lng < -180 || lng > 180)) {
    return NextResponse.json({ error: "invalid lng" }, { status: 400 });
  }

  const params = new URLSearchParams({
    size: `${w}x${h}`,
    key,
    return_error_code: "true",
  });
  if (pano) params.set("pano", pano);
  else params.set("location", `${lat},${lng}`);
  if (heading != null) params.set("heading", String(heading));
  params.set("fov", "80");
  params.set("pitch", "0");

  const upstream = await fetch(
    `https://maps.googleapis.com/maps/api/streetview?${params.toString()}`,
    { cache: "no-store" },
  );

  if (!upstream.ok) {
    return NextResponse.json(
      { error: "Street View image unavailable" },
      { status: upstream.status === 404 ? 404 : 502 },
    );
  }

  const contentType = upstream.headers.get("content-type") || "image/jpeg";
  if (!contentType.startsWith("image/")) {
    return NextResponse.json({ error: "Street View image unavailable" }, { status: 502 });
  }

  const bytes = await upstream.arrayBuffer();
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
