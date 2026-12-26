// Vehicle categories and server-side fares. Admin-managed rules live in vehicle_categories;
// every fare the platform charges is calculated here (clients only display estimates).
import { config } from "./config.mjs";
import { sql } from "./db.mjs";
import { HttpError, now, cleanText } from "./http.mjs";
import { computeFare, haversineKm, RATES } from "../../shared/fare.js";

const SEED = [
  { key: "Tulnad Bike", label: "Bike", description: "Quick & affordable two-wheeler", capacity: 1, min: 30, wait: 1, cancel: 20, permit: 0, order: 1 },
  { key: "Tulnad Auto", label: "Auto", description: "Local & convenient auto rickshaw", capacity: 3, min: 40, wait: 1.5, cancel: 25, permit: 1, order: 2 },
  { key: "Tulnad Car", label: "Car", description: "Comfort & spacious car", capacity: 4, min: 60, wait: 2, cancel: 40, permit: 1, order: 3 },
];

/** First run: create the three standard categories from the original tariff. */
export async function seedCategories() {
  if ((await sql("SELECT COUNT(*) AS n FROM vehicle_categories").get()).n) return;
  for (const c of SEED) {
    const r = RATES[c.key];
    await sql(`INSERT INTO vehicle_categories (key, label, description, enabled, sort_order, capacity, base_fare, per_km, per_min, min_fare,
         waiting_per_min, free_waiting_min, cancel_fee, night_multiplier, requires_permit, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 3, ?, 1, ?, ?)`)
      .run(c.key, c.label, c.description, c.order, c.capacity, r.base, r.perKm, r.perMin, c.min, c.wait, c.cancel, c.permit, now());
  }
}

export const categoryView = (c) => ({
  key: c.key,
  label: c.label,
  description: c.description,
  enabled: Boolean(c.enabled),
  sortOrder: c.sort_order,
  capacity: c.capacity,
  baseFare: c.base_fare,
  perKm: c.per_km,
  perMin: c.per_min,
  minFare: c.min_fare,
  waitingPerMin: c.waiting_per_min,
  freeWaitingMin: c.free_waiting_min,
  stopFee: c.stop_fee ?? 15,
  cancelFee: c.cancel_fee,
  nightMultiplier: c.night_multiplier,
  nightStart: c.night_start,
  nightEnd: c.night_end,
  surgeMultiplier: c.surge_multiplier,
  peakWindows: JSON.parse(c.peak_windows_json || "[]"),
  matchRadiusKm: c.match_radius_km,
  requiresPermit: Boolean(c.requires_permit),
  updatedAt: c.updated_at,
});

export const listCategories = async ({ enabledOnly = false } = {}) =>
  (await sql(`SELECT * FROM vehicle_categories ${enabledOnly ? "WHERE enabled = 1" : ""} ORDER BY sort_order, key`).all()).map(categoryView);
export const getCategoryRow = async (key) => await sql("SELECT * FROM vehicle_categories WHERE key = ?").get(key) || null;
export const enabledCategoryKeys = async () => (await sql("SELECT key FROM vehicle_categories WHERE enabled = 1 ORDER BY sort_order").all()).map((r) => r.key);

/** Throws unless the category exists and is enabled. */
export async function requireEnabledCategory(key) {
  const row = typeof key === "string" ? await getCategoryRow(key) : null;
  if (!row) throw new HttpError(400, `Choose a vehicle: ${(await enabledCategoryKeys()).join(", ")}.`);
  if (!row.enabled) throw new HttpError(400, `${row.label} rides are not available right now.`);
  return row;
}

/* ---------------- time-based multipliers (India Standard Time) ---------------- */
const IST_MS = 5.5 * 3600_000;
const minutesIST = (t) => {
  const d = new Date(t + IST_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const parseHM = (s) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const inWindow = (mins, start, end) => {
  const a = parseHM(start);
  const b = parseHM(end);
  if (a === null || b === null) return false;
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b; // window may cross midnight
};

/** Service area containing a point (first enabled match), or null. */
export function areaFor(point) {
  return config.serviceAreas.find((a) => a.enabled && haversineKm(a.center, point) <= a.radiusKm) || null;
}

/** Which multipliers apply right now, for the customer's itemised fare (night, peak, surge, service area). */
export function surchargeParts(row, at = now(), area = null) {
  const mins = minutesIST(at);
  const parts = [];
  if (row.night_multiplier > 1 && inWindow(mins, row.night_start, row.night_end)) parts.push({ label: `Night charge (${row.night_start}–${row.night_end})`, multiplier: Number(row.night_multiplier) });
  const peaks = JSON.parse(row.peak_windows_json || "[]").filter((p) => inWindow(mins, p.start, p.end));
  if (peaks.length) {
    const top = peaks.reduce((a, b) => (Number(b.multiplier) > Number(a.multiplier) ? b : a));
    if (Number(top.multiplier) > 1) parts.push({ label: `Peak hours (${top.start}–${top.end})`, multiplier: Number(top.multiplier) });
  }
  if (row.surge_multiplier > 1) parts.push({ label: "High demand", multiplier: Number(row.surge_multiplier) });
  if (area?.fareMultiplier && area.fareMultiplier !== 1) parts.push({ label: `${area.name.split(" (")[0]} area`, multiplier: Number(area.fareMultiplier) });
  return parts;
}

/** Combined price multiplier: night × peak window × manual surge × service-area multiplier. */
export function multiplierFor(row, at = now(), area = null) {
  return surchargeParts(row, at, area).reduce((m, p) => m * p.multiplier, 1);
}

/** Authoritative fare for a category. */
export async function quoteFare(categoryKey, distanceKm, durationMin, { stops = 0, waitingMin = 0, at = now(), area = null, row = null } = {}) {
  const r = row || await getCategoryRow(categoryKey);
  if (!r) throw new HttpError(400, "Unknown vehicle category.");
  const fare = computeFare(
    { baseFare: r.base_fare, perKm: r.per_km, perMin: r.per_min, minFare: r.min_fare, waitingPerMin: r.waiting_per_min, freeWaitingMin: r.free_waiting_min },
    distanceKm, durationMin,
    { stops, waitingMin, multiplier: multiplierFor(r, at, area), platformFee: config.ride.platformFee, stopFee: Number(r.stop_fee ?? 15) },
  );
  return { ...fare, surcharges: surchargeParts(r, at, area), stopFeeEach: Number(r.stop_fee ?? 15), rates: { baseFare: Number(r.base_fare), perKm: Number(r.per_km), perMin: Number(r.per_min), minFare: Number(r.min_fare) } };
}

/* ---------------- admin edits ---------------- */
const n = (v, label, min, max) => {
  const x = Number(v);
  if (!Number.isFinite(x) || x < min || x > max) throw new HttpError(400, `${label} must be between ${min} and ${max}.`);
  return x;
};
const hm = (v, label) => {
  if (parseHM(v) === null) throw new HttpError(400, `${label} must be HH:MM (24-hour).`);
  return v;
};

/** Validates a category edit into DB column values. */
export function validateCategory(input, existing = null) {
  const get = (k, fallback) => (input[k] !== undefined ? input[k] : fallback);
  const e = existing ? categoryView(existing) : {};
  const peaks = get("peakWindows", e.peakWindows || []);
  if (!Array.isArray(peaks) || peaks.length > 6) throw new HttpError(400, "Up to 6 peak windows.");
  return {
    label: cleanText(get("label", e.label), "Label", 40),
    description: cleanText(get("description", e.description || ""), "Description", 120, { required: false }),
    enabled: get("enabled", e.enabled ?? true) ? 1 : 0,
    sort_order: Math.round(n(get("sortOrder", e.sortOrder ?? 10), "Sort order", 0, 999)),
    capacity: Math.round(n(get("capacity", e.capacity ?? 1), "Capacity", 1, 12)),
    base_fare: n(get("baseFare", e.baseFare), "Base fare", 0, 2000),
    per_km: n(get("perKm", e.perKm), "Per-km charge", 0, 500),
    per_min: n(get("perMin", e.perMin), "Per-minute charge", 0, 100),
    min_fare: n(get("minFare", e.minFare ?? 0), "Minimum fare", 0, 5000),
    waiting_per_min: n(get("waitingPerMin", e.waitingPerMin ?? 0), "Waiting charge", 0, 100),
    free_waiting_min: n(get("freeWaitingMin", e.freeWaitingMin ?? 3), "Free waiting minutes", 0, 60),
    stop_fee: n(get("stopFee", e.stopFee ?? 15), "Additional stop charge", 0, 500),
    cancel_fee: n(get("cancelFee", e.cancelFee ?? 25), "Cancellation charge", 0, 1000),
    night_multiplier: n(get("nightMultiplier", e.nightMultiplier ?? 1), "Night multiplier", 1, 3),
    night_start: hm(get("nightStart", e.nightStart || "22:00"), "Night start"),
    night_end: hm(get("nightEnd", e.nightEnd || "05:00"), "Night end"),
    surge_multiplier: n(get("surgeMultiplier", e.surgeMultiplier ?? 1), "Surge multiplier", 1, 3),
    peak_windows_json: JSON.stringify(peaks.map((p) => ({ start: hm(p.start, "Peak start"), end: hm(p.end, "Peak end"), multiplier: n(p.multiplier, "Peak multiplier", 1, 3) }))),
    match_radius_km: get("matchRadiusKm", e.matchRadiusKm ?? null) === null || get("matchRadiusKm", e.matchRadiusKm ?? null) === "" ? null : n(get("matchRadiusKm", null), "Category matching radius", 0.5, 50),
    requires_permit: get("requiresPermit", e.requiresPermit ?? false) ? 1 : 0,
  };
}

/** Example fares for a proposed rule set, shown before saving. */
export async function previewFares(categoryKey, input) {
  const existing = categoryKey ? await getCategoryRow(categoryKey) : null;
  const v = validateCategory(input, existing);
  const row = { ...v };
  const trips = [{ label: "Short city hop", km: 3, min: 12 }, { label: "Typical trip", km: 8, min: 25 }, { label: "Long trip", km: 20, min: 50 }];
  const dayAt = Date.UTC(2026, 0, 15, 6, 30); // 12:00 IST
  const nightAt = dayAt + 11 * 3600_000; // 23:00 IST
  const fare = (r, t, at) => computeFare({ baseFare: r.base_fare, perKm: r.per_km, perMin: r.per_min, minFare: r.min_fare, waitingPerMin: r.waiting_per_min, freeWaitingMin: r.free_waiting_min }, t.km, t.min, { stops: t.stops || 0, multiplier: multiplierFor(r, at), platformFee: config.ride.platformFee, stopFee: Number(r.stop_fee ?? 15) });
  trips.push({ label: "Typical trip + 1 stop", km: 9, min: 30, stops: 1 });
  return trips.map((t) => ({
    ...t,
    proposed: fare(row, t, dayAt),
    proposedNight: fare(row, t, nightAt),
    current: existing ? fare(existing, t, dayAt) : null,
  }));
}
