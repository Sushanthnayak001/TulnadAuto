// Shared TULNAD pricing and geo helpers.
// Used by the backend (authoritative fares and earnings) and by both websites (estimates only).
// Plain ES module so Node and Vite can both import it without a build step.

/** Vehicle categories offered by TULNAD. */
export const VEHICLE_TYPES = ["Tulnad Bike", "Tulnad Auto", "Tulnad Car"];

/** Per-category tariff (₹). */
export const RATES = {
  "Tulnad Bike": { base: 20, perKm: 7.5, perMin: 1.0 },
  "Tulnad Auto": { base: 30, perKm: 13.5, perMin: 1.5 },
  "Tulnad Car": { base: 45, perKm: 17.5, perMin: 2.0 },
};
export const PLATFORM_FEE = 5;
export const STOP_FEE = 15;

/** Itemised fare for a trip. Minimum 1 km / 3 min is always charged. */
export function calculateFare(vehicle, distanceKm, durationMin, stopsCount = 0) {
  const rate = RATES[vehicle] || RATES["Tulnad Car"];
  const safeKm = Math.max(1, Number(distanceKm) || 0);
  const safeMin = Math.max(3, Number(durationMin) || 0);
  const baseFare = rate.base;
  const distanceCharge = Math.round(safeKm * rate.perKm);
  const timeCharge = Math.round(safeMin * rate.perMin);
  const platformFee = PLATFORM_FEE;
  const stopsFee = Math.max(0, stopsCount) * STOP_FEE;
  const estimatedTotal = baseFare + distanceCharge + timeCharge + platformFee + stopsFee;
  return { baseFare, distanceCharge, timeCharge, platformFee, stopsFee, estimatedTotal };
}

/**
 * Fare from an explicit rule set (used by the server with admin-managed rules, and by the websites
 * for estimates). rule: { baseFare, perKm, perMin, minFare, waitingPerMin, freeWaitingMin }
 * opts: { stops, waitingMin, multiplier (night x peak x surge x area), platformFee, stopFee }
 */
export function computeFare(rule, distanceKm, durationMin, opts = {}) {
  const safeKm = Math.max(1, Number(distanceKm) || 0);
  const safeMin = Math.max(3, Number(durationMin) || 0);
  const stops = Math.max(0, opts.stops || 0);
  const multiplier = Math.max(0.5, Math.min(5, Number(opts.multiplier) || 1));
  const platformFee = opts.platformFee ?? PLATFORM_FEE;
  const baseFare = Math.round(rule.baseFare);
  const distanceCharge = Math.round(safeKm * rule.perKm);
  const timeCharge = Math.round(safeMin * rule.perMin);
  const billableWait = Math.max(0, (Number(opts.waitingMin) || 0) - (rule.freeWaitingMin ?? 3));
  const waitingCharge = Math.round(billableWait * (rule.waitingPerMin || 0));
  const stopsFee = stops * (opts.stopFee ?? STOP_FEE);
  const ride = baseFare + distanceCharge + timeCharge;
  const surcharge = Math.round(ride * (multiplier - 1));
  let subtotal = ride + surcharge + waitingCharge + stopsFee;
  const minFareAdjustment = Math.max(0, Math.round((rule.minFare || 0) - subtotal));
  subtotal += minFareAdjustment;
  return {
    baseFare, distanceCharge, timeCharge, waitingCharge, stopsFee, surcharge,
    multiplier: Math.round(multiplier * 100) / 100, minFareAdjustment, platformFee,
    estimatedTotal: subtotal + platformFee,
  };
}

/** Great-circle distance in km. */
export function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Typical road distance is ~1.35x the straight line in coastal Karnataka towns. */
export const ROAD_FACTOR = 1.35;
/** Average city speed used when no routing service is available (km/h). */
export const CITY_SPEED_KMH = 22;

/** Straight-line based road estimate, for when Google Directions isn't available. */
export function estimateRoad(a, b) {
  const km = haversineKm(a, b) * ROAD_FACTOR;
  return { distanceKm: Math.round(km * 10) / 10, durationMin: Math.max(1, Math.round((km / CITY_SPEED_KMH) * 60)) };
}
