// Reuses the TULNAD Google Maps integration (shared loader + Customer/.env key via Vite envDir).
import { loadGoogleMapsWithKey } from "../../../shared/googleMaps";
export { DEFAULT_CENTER, TULNAD_MAP_STYLES, MARKER_COLORS, markerIcon } from "../../../shared/googleMaps";

export const mapsApiKey = () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || "";
export const loadGoogleMaps = () => loadGoogleMapsWithKey(mapsApiKey());

/** Hands navigation off to Google Maps (app on phones, website on desktop). */
export const navigationUrl = (to: { lat: number; lng: number }, from?: { lat: number; lng: number } | null) =>
  `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lng}` : ""}&destination=${to.lat},${to.lng}&travelmode=driving`;
