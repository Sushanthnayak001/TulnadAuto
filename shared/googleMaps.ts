// Google Maps JavaScript API loader shared by the Customer and Captain websites.
// Each app passes its own key (both read VITE_GOOGLE_MAPS_API_KEY from Customer/.env).

export type LatLngLiteral = { lat: number; lng: number };

declare global {
  interface Window {
    google?: any;
    gm_authFailure?: () => void;
  }
}

export const DEFAULT_CENTER: LatLngLiteral = { lat: 12.9141, lng: 74.856 }; // Mangaluru

let loaderPromise: Promise<any> | null = null;

export function loadGoogleMapsWithKey(apiKey: string): Promise<any> {
  if (!apiKey) return Promise.reject(new Error("Google Maps API key is not configured (VITE_GOOGLE_MAPS_API_KEY)."));
  if (window.google?.maps?.places) return Promise.resolve(window.google);
  if (loaderPromise) return loaderPromise;

  loaderPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-tulnad-gmaps="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window.google));
      existing.addEventListener("error", () => reject(new Error("Failed to load Google Maps JavaScript API.")));
      return;
    }
    window.gm_authFailure = () => {
      loaderPromise = null;
      reject(new Error("Google Maps authentication failed. Check API key restrictions and billing."));
    };
    const script = document.createElement("script");
    script.dataset.tulnadGmaps = "true";
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places&region=IN`;
    script.onload = () => {
      if (window.google?.maps) resolve(window.google);
      else {
        loaderPromise = null;
        reject(new Error("Google Maps loaded without maps namespace."));
      }
    };
    script.onerror = () => {
      loaderPromise = null;
      reject(new Error("Network error while loading Google Maps JavaScript API."));
    };
    document.head.appendChild(script);
  });
  return loaderPromise;
}

export const TULNAD_MAP_STYLES = [
  { elementType: "geometry", stylers: [{ color: "#eff5f2" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#2d4c48" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#ffffff" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#bde0e8" }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: "#e4f0e8" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#d5eadb" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#fdf8e6" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#e5d7b7" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road.local", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
];

/** TULNAD marker colours: captain blue, pickup emerald, destination red, stops gold. */
export const MARKER_COLORS = { captain: "#2563EB", pickup: "#079B79", destination: "#DC3030", stop: "#F4B942" } as const;

/** A crisp SVG pin (or a dot, for the captain) as a Google Maps icon. */
export function markerIcon(google: any, kind: keyof typeof MARKER_COLORS, label = "") {
  const color = MARKER_COLORS[kind];
  if (kind === "captain") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44"><circle cx="22" cy="22" r="20" fill="${color}" fill-opacity=".18"/><circle cx="22" cy="22" r="10" fill="${color}" stroke="#fff" stroke-width="4"/></svg>`;
    return { url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, scaledSize: new google.maps.Size(44, 44), anchor: new google.maps.Point(22, 22) };
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="48" viewBox="0 0 36 48"><path d="M18 47s15-16.2 15-28A15 15 0 0 0 3 19c0 11.8 15 28 15 28z" fill="${color}" stroke="#fff" stroke-width="3"/><circle cx="18" cy="19" r="6" fill="#fff"/>${label ? `<text x="18" y="23" font-family="Arial" font-size="10" font-weight="700" text-anchor="middle" fill="${color}">${label}</text>` : ""}</svg>`;
  return { url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, scaledSize: new google.maps.Size(36, 48), anchor: new google.maps.Point(18, 46) };
}
