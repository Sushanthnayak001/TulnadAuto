export type LatLngLiteral = { lat: number; lng: number };

export type RouteInfo = {
  distanceKm: number;
  durationMin: number;
  distanceText: string;
  durationText: string;
  summary: string;
};

export type FareBreakdown = {
  baseFare: number;
  distanceCharge: number;
  timeCharge: number;
  platformFee: number;
  stopsFee: number;
  estimatedTotal: number;
};

export { DEFAULT_CENTER, TULNAD_MAP_STYLES, MARKER_COLORS, markerIcon } from "../../shared/googleMaps";
import { loadGoogleMapsWithKey } from "../../shared/googleMaps";
import { calculateFare, computeFare } from "../../shared/fare.js";

/* Admin-managed fare rules (from /api/pricing). Used for on-screen estimates; the server prices every booking. */
type Rule = { key: string; label: string; baseFare: number; perKm: number; perMin: number; minFare: number; waitingPerMin: number; freeWaitingMin: number; surgeMultiplier: number; capacity: number; description: string; stopFee?: number };
let pricing: Rule[] | null = null;
let platformFee: number | undefined;
export function setPricingRules(rules: Rule[], fee?: number) { pricing = rules; platformFee = fee; }
export const pricingRules = () => pricing;

export function getGoogleMapsApiKey(): string {
  return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || "";
}

/** Estimate shown before booking. The server recalculates the authoritative fare with the same shared formula. */
export function calculateDynamicFare(vehicleName: string, distanceKm: number, durationMin: number, stopsCount: number): FareBreakdown {
  const rule = pricing?.find((r) => r.key === vehicleName);
  if (rule) return computeFare(rule, distanceKm, durationMin, { stops: stopsCount, multiplier: rule.surgeMultiplier, stopFee: rule.stopFee, platformFee });
  return calculateFare(vehicleName, distanceKm, durationMin, stopsCount);
}

export function loadGoogleMaps(): Promise<any> {
  return loadGoogleMapsWithKey(getGoogleMapsApiKey());
}

let placesProbe: Promise<boolean> | null = null;
/**
 * Whether Google Places search really works for this key. A key can load the map while Places is not enabled
 * on its Google Cloud project (REQUEST_DENIED); then the booking form falls back to saved / popular places,
 * typed coordinates, GPS and tapping the map instead of offering a search box that silently returns nothing.
 */
export function placesAvailable(): Promise<boolean> {
  if (!getGoogleMapsApiKey()) return Promise.resolve(false);
  placesProbe ??= loadGoogleMaps()
    .then((google) => new Promise<boolean>((resolve) => {
      if (!google?.maps?.places?.AutocompleteService) return resolve(false);
      const timer = window.setTimeout(() => resolve(false), 8000);
      new google.maps.places.AutocompleteService().getPlacePredictions({ input: "Mangaluru", componentRestrictions: { country: "in" } }, (_r: unknown, status: string) => {
        window.clearTimeout(timer);
        resolve(status === "OK" || status === "ZERO_RESULTS");
      });
    }))
    .catch(() => false);
  return placesProbe;
}
