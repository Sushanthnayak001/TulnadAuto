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
type Rule = { key: string; label: string; baseFare: number; perKm: number; perMin: number; minFare: number; waitingPerMin: number; freeWaitingMin: number; surgeMultiplier: number; capacity: number; description: string };
let pricing: Rule[] | null = null;
export function setPricingRules(rules: Rule[]) { pricing = rules; }
export const pricingRules = () => pricing;

export function getGoogleMapsApiKey(): string {
  return (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || "";
}

/** Estimate shown before booking. The server recalculates the authoritative fare with the same shared formula. */
export function calculateDynamicFare(vehicleName: string, distanceKm: number, durationMin: number, stopsCount: number): FareBreakdown {
  const rule = pricing?.find((r) => r.key === vehicleName);
  if (rule) return computeFare(rule, distanceKm, durationMin, { stops: stopsCount, multiplier: rule.surgeMultiplier });
  return calculateFare(vehicleName, distanceKm, durationMin, stopsCount);
}

export function loadGoogleMaps(): Promise<any> {
  return loadGoogleMapsWithKey(getGoogleMapsApiKey());
}
