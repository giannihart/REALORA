import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type WalkScorePayload = {
  status: number;
  walkscore?: number;
  description?: string;
  logo_url?: string;
  more_info_icon?: string;
  more_info_link?: string;
  ws_link?: string;
  help_link?: string;
  transit?: { score?: number; description?: string; summary?: string };
  bike?: { score?: number; description?: string };
};

function parseCoord(raw: string | null): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export async function GET(req: Request) {
  const key = (process.env.WALKSCORE_API_KEY || "").trim();
  if (!key) {
    return NextResponse.json(
      { error: "Walk Score is not configured", code: "missing_key" },
      { status: 503 },
    );
  }

  const url = new URL(req.url);
  const lat = parseCoord(url.searchParams.get("lat"));
  const lng = parseCoord(url.searchParams.get("lng"));
  const address = (url.searchParams.get("address") || "").trim();

  if (lat == null || lng == null || !address) {
    return NextResponse.json(
      { error: "lat, lng, and address are required" },
      { status: 400 },
    );
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return NextResponse.json({ error: "invalid coordinates" }, { status: 400 });
  }

  const qs = new URLSearchParams({
    format: "json",
    lat: String(lat),
    lon: String(lng),
    address,
    transit: "1",
    bike: "1",
    wsapikey: key,
  });

  let upstream: Response;
  try {
    upstream = await fetch(`https://api.walkscore.com/score?${qs.toString()}`, {
      next: { revalidate: 60 * 60 * 24 },
    });
  } catch {
    return NextResponse.json({ error: "Walk Score request failed" }, { status: 502 });
  }

  if (!upstream.ok) {
    return NextResponse.json(
      { error: "Walk Score upstream error", status: upstream.status },
      { status: 502 },
    );
  }

  const data = (await upstream.json()) as WalkScorePayload;
  if (data.status !== 1) {
    return NextResponse.json(
      {
        error: "Walk Score unavailable",
        status: data.status,
        ws_link: data.ws_link ?? null,
        help_link: data.help_link ?? null,
      },
      { status: 404 },
    );
  }

  return NextResponse.json({
    walk: {
      score: data.walkscore ?? null,
      description: data.description ?? null,
    },
    transit: {
      score: data.transit?.score ?? null,
      description: data.transit?.description ?? null,
      summary: data.transit?.summary ?? null,
    },
    bike: {
      score: data.bike?.score ?? null,
      description: data.bike?.description ?? null,
    },
    logo_url: data.logo_url ?? null,
    more_info_link: data.more_info_link ?? data.help_link ?? "https://www.walkscore.com/how-it-works/",
    help_link: data.help_link ?? "https://www.walkscore.com/how-it-works/",
    ws_link: data.ws_link ?? null,
  });
}
