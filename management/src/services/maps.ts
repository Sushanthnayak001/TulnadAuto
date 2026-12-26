import { loadGoogleMapsWithKey } from "../../../shared/googleMaps";
export { DEFAULT_CENTER, TULNAD_MAP_STYLES, MARKER_COLORS, markerIcon } from "../../../shared/googleMaps";
export const mapsApiKey = () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || "";
export const loadGoogleMaps = () => loadGoogleMapsWithKey(mapsApiKey());
