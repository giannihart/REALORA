"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/format";
import { geocodeListing, type MappableListing } from "@/lib/google-maps/geocode";
import { loadGoogleMaps, MapsConfigError } from "@/lib/google-maps/load";

type PanoHit = {
  pano: string;
  heading: number;
};

function headingToward(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const φ1 = (from.lat * Math.PI) / 180;
  const φ2 = (to.lat * Math.PI) / 180;
  const Δλ = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function mountPanorama(
  maps: typeof google.maps,
  host: HTMLElement,
  hit: PanoHit,
  mode: "thumb" | "full",
) {
  return new maps.StreetViewPanorama(host, {
    pano: hit.pano,
    pov: { heading: hit.heading, pitch: 0 },
    zoom: mode === "thumb" ? 0 : 1,
    visible: true,
    addressControl: false,
    fullscreenControl: false,
    motionTracking: false,
    motionTrackingControl: false,
    enableCloseButton: false,
    linksControl: mode === "full",
    panControl: mode === "full",
    zoomControl: mode === "full",
    clickToGo: mode === "full",
    scrollwheel: mode === "full",
    disableDefaultUI: mode === "thumb",
    showRoadLabels: mode === "full",
  });
}

/**
 * Resolves the listing address to a lat/lng (NYC geosearch → Google Geocoder → stored coords),
 * then loads the nearest Street View panorama aimed at that point.
 */
export function StreetViewPeek({
  listing,
  className,
}: {
  listing: MappableListing;
  className?: string;
}) {
  const [hit, setHit] = useState<PanoHit | null>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const thumbHost = useRef<HTMLDivElement>(null);
  const panoramaHost = useRef<HTMLDivElement>(null);

  const addressKey = [
    listing.id,
    listing.address,
    listing.borough,
    listing.city,
    listing.state,
    listing.zip,
    listing.lat,
    listing.lng,
  ].join("|");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHit(null);

    loadGoogleMaps()
      .then(async (maps) => {
        if (cancelled || !maps.StreetViewService) return;
        const coord = await geocodeListing(maps, listing);
        if (cancelled || !coord) {
          setHit(null);
          return;
        }

        const service = new maps.StreetViewService();
        service.getPanorama(
          { location: coord, radius: 120, source: "outdoor" },
          (data, status) => {
            if (cancelled) return;
            const ok = status === "OK" || status === maps.StreetViewStatus?.OK;
            if (!ok || !data?.location?.pano) {
              setHit(null);
              return;
            }
            const panoLat = data.location.latLng?.lat() ?? coord.lat;
            const panoLng = data.location.latLng?.lng() ?? coord.lng;
            setHit({
              pano: data.location.pano,
              heading: headingToward({ lat: panoLat, lng: panoLng }, coord),
            });
          },
        );
      })
      .catch((error) => {
        if (cancelled) return;
        if (!(error instanceof MapsConfigError)) setHit(null);
      });

    return () => {
      cancelled = true;
    };
    // Resolve from the listing address, not only stored lat/lng.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressKey]);

  useEffect(() => {
    if (!hit || open) return;
    const host = thumbHost.current;
    if (!host) return;
    let cancelled = false;

    loadGoogleMaps().then((maps) => {
      if (cancelled || !thumbHost.current) return;
      thumbHost.current.replaceChildren();
      mountPanorama(maps, thumbHost.current, hit, "thumb");
    });

    return () => {
      cancelled = true;
      host.replaceChildren();
    };
  }, [hit, open]);

  useLayoutEffect(() => {
    if (!open || !hit) return;
    const host = panoramaHost.current;
    if (!host) return;
    let cancelled = false;

    loadGoogleMaps().then((maps) => {
      if (cancelled || !panoramaHost.current) return;
      panoramaHost.current.replaceChildren();
      mountPanorama(maps, panoramaHost.current, hit, "full");
    });

    return () => {
      cancelled = true;
      host.replaceChildren();
    };
  }, [open, hit]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!hit) return null;

  const lightbox =
    open && mounted
      ? createPortal(
          <div
            className="fixed inset-0 z-[80] overflow-hidden bg-cream"
            role="dialog"
            aria-modal="true"
            aria-label="Street view"
          >
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="absolute right-4 top-4 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white text-forest shadow-sm transition hover:bg-warm"
              aria-label="Close street view"
            >
              <X size={18} />
            </button>
            <div ref={panoramaHost} className="absolute inset-0" />
            <p className="pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-full bg-cream/90 px-3 py-1 text-sm font-medium text-forest">
              Street View
            </p>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <div className={cn("pointer-events-none absolute inset-0 z-[2]", className)}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open street view"
          className="group pointer-events-auto absolute left-3 top-3 h-[92px] w-[128px] overflow-hidden rounded-xl border border-line bg-sand shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-forest sm:left-4 sm:top-4"
        >
          <div
            ref={thumbHost}
            className="pointer-events-none absolute inset-0 [&_.gm-style-cc]:!hidden [&_a[href*='maps']]:!hidden"
            aria-hidden
          />
          <span className="pointer-events-none absolute inset-0 z-[1] bg-forest/0 transition-colors group-hover:bg-forest/20 group-focus-visible:bg-forest/20" />
          <span className="absolute bottom-2 left-1/2 z-[2] -translate-x-1/2 whitespace-nowrap rounded-full bg-cream/95 px-3 py-1 text-xs font-medium text-forest shadow-sm">
            Street View
          </span>
        </button>
      </div>
      {lightbox}
    </>
  );
}
