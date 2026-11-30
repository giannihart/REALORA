export {};

declare global {
  namespace google.maps {
    type MapTypeStyle = {
      featureType?: string;
      elementType?: string;
      stylers?: Array<Record<string, string | number | boolean>>;
    };

    type LatLngLiteral = { lat: number; lng: number };

    type Padding = { top?: number; right?: number; bottom?: number; left?: number };

    type MapOptions = {
      center?: LatLngLiteral;
      zoom?: number;
      disableDefaultUI?: boolean;
      clickableIcons?: boolean;
      gestureHandling?: string;
      styles?: MapTypeStyle[];
      backgroundColor?: string;
      minZoom?: number;
      maxZoom?: number;
    };

    class LatLng {
      constructor(lat: number, lng: number);
      lat(): number;
      lng(): number;
    }

    class LatLngBounds {
      constructor(sw?: LatLng | LatLngLiteral, ne?: LatLng | LatLngLiteral);
      extend(point: LatLng | LatLngLiteral): LatLngBounds;
      isEmpty(): boolean;
    }

    class Map {
      constructor(element: HTMLElement, opts?: MapOptions);
      data: Data;
      setZoom(zoom: number): void;
      getZoom(): number | undefined;
      panTo(latLng: LatLng | LatLngLiteral): void;
      fitBounds(bounds: LatLngBounds, padding?: number | Padding): void;
    }

    namespace Data {
      type StyleOptions = {
        fillColor?: string;
        fillOpacity?: number;
        strokeColor?: string;
        strokeOpacity?: number;
        strokeWeight?: number;
        clickable?: boolean;
        visible?: boolean;
        zIndex?: number;
      };
      class Feature {}
    }

    class Data {
      addGeoJson(geoJson: object): Data.Feature[];
      forEach(callback: (feature: Data.Feature) => void): void;
      remove(feature: Data.Feature): void;
      setStyle(style: Data.StyleOptions): void;
    }

    interface MapPanes {
      overlayMouseTarget: Element;
    }

    interface MapCanvasProjection {
      fromLatLngToDivPixel(latLng: LatLng | LatLngLiteral | null): { x: number; y: number } | null;
    }

    class OverlayView {
      setMap(map: Map | null): void;
      getPanes(): MapPanes | null;
      getProjection(): MapCanvasProjection;
      onAdd(): void;
      draw(): void;
      onRemove(): void;
      static preventMapHitsAndGesturesFrom(element: Element): void;
    }

    type GeocoderRequest = {
      address?: string;
      region?: string;
      bounds?: LatLngBounds;
      componentRestrictions?: {
        country?: string;
        administrativeArea?: string;
        locality?: string;
        postalCode?: string;
      };
    };

    type GeocoderResult = {
      formatted_address: string;
      geometry: { location: LatLng };
    };

    class Geocoder {
      geocode(
        request: GeocoderRequest,
        callback: (results: GeocoderResult[] | null, status: string) => void,
      ): void;
    }

    enum StreetViewPreference {
      BEST = "best",
      NEAREST = "nearest",
    }

    enum StreetViewStatus {
      OK = "OK",
      ZERO_RESULTS = "ZERO_RESULTS",
      UNKNOWN_ERROR = "UNKNOWN_ERROR",
    }

    type StreetViewPov = { heading?: number; pitch?: number };

    type StreetViewLocationRequest = {
      location?: LatLng | LatLngLiteral;
      pano?: string;
      radius?: number;
      preference?: StreetViewPreference;
      /** Prefer outdoor / street panoramas when set to "outdoor". */
      source?: string | "outdoor" | "default";
    };

    type StreetViewLocationData = {
      description?: string;
      latLng?: LatLng;
      pano?: string;
      shortDescription?: string;
    };

    type StreetViewPanoramaData = {
      location?: StreetViewLocationData;
      links?: Array<{ description?: string; heading?: number; pano?: string }>;
      tiles?: object;
    };

    type StreetViewPanoramaOptions = {
      pano?: string;
      position?: LatLng | LatLngLiteral;
      pov?: StreetViewPov;
      zoom?: number;
      addressControl?: boolean;
      fullscreenControl?: boolean;
      motionTracking?: boolean;
      motionTrackingControl?: boolean;
      enableCloseButton?: boolean;
      linksControl?: boolean;
      panControl?: boolean;
      zoomControl?: boolean;
      visible?: boolean;
      clickToGo?: boolean;
      scrollwheel?: boolean;
      disableDefaultUI?: boolean;
      showRoadLabels?: boolean;
    };

    class StreetViewService {
      getPanorama(
        request: StreetViewLocationRequest,
        callback: (
          data: StreetViewPanoramaData | null,
          status: StreetViewStatus | string,
        ) => void,
      ): void;
    }

    class StreetViewPanorama {
      constructor(container: HTMLElement, opts?: StreetViewPanoramaOptions);
      setPano(pano: string): void;
      setPov(pov: StreetViewPov): void;
      setVisible(visible: boolean): void;
    }
  }

  interface Window {
    google?: { maps: typeof google.maps };
  }
}
