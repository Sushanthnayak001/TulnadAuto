// Admin-managed platform settings. Values saved from the Management website are stored in
// platform_settings and applied *in place* onto the live config objects, so the ride engine
// (which reads config.dispatch / config.ride / config.serviceAreas / config.visibility at call time)
// picks them up immediately. Environment variables remain the defaults.
import { config } from "./config.mjs";
import { sql } from "./db.mjs";
import { HttpError, now, cleanText } from "./http.mjs";

const num = (v, label, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} must be between ${min} and ${max}.`);
  return n;
};

/** Validators: turn admin input into a safe partial config (unknown keys are ignored). */
const VALIDATORS = {
  dispatch(v) {
    const out = {};
    if (v.radiusKm !== undefined) out.radiusKm = num(v.radiusKm, "Matching radius (km)", 0.5, 50);
    if (v.strategy !== undefined) {
      if (!["sequential", "batch"].includes(v.strategy)) throw new HttpError(400, "Strategy must be sequential or batch.");
      out.strategy = v.strategy;
    }
    if (v.batchSize !== undefined) out.batchSize = Math.round(num(v.batchSize, "Batch size", 1, 10));
    if (v.offerTimeoutSec !== undefined) out.offerTimeoutSec = Math.round(num(v.offerTimeoutSec, "Offer timeout (s)", 5, 300));
    if (v.searchTimeoutSec !== undefined) out.searchTimeoutSec = Math.round(num(v.searchTimeoutSec, "Search timeout (s)", 30, 3600));
    if (v.locationFreshSec !== undefined) out.locationFreshSec = Math.round(num(v.locationFreshSec, "GPS freshness (s)", 15, 600));
    if (v.autoOfflineSec !== undefined) out.autoOfflineSec = Math.round(num(v.autoOfflineSec, "Auto-offline (s)", 60, 7200));
    return out;
  },
  ride(v) {
    const out = {};
    if (v.commissionRate !== undefined) out.commissionRate = num(v.commissionRate, "Commission rate", 0, 0.5);
    if (v.freeCancelSec !== undefined) out.freeCancelSec = Math.round(num(v.freeCancelSec, "Free cancellation window (s)", 0, 1800));
    if (v.arrivalRadiusM !== undefined) out.arrivalRadiusM = Math.round(num(v.arrivalRadiusM, "Arrival radius (m)", 50, 2000));
    if (v.maxTripKm !== undefined) out.maxTripKm = num(v.maxTripKm, "Maximum trip (km)", 5, 500);
    if (v.platformFee !== undefined) out.platformFee = Math.round(num(v.platformFee, "Platform fee (₹)", 0, 100) * 100) / 100;
    return out;
  },
  visibility(v) {
    if (!["ALL", "WITHIN_KM", "RADIUS_ONLY"].includes(v.mode)) throw new HttpError(400, "Visibility must be ALL, WITHIN_KM or RADIUS_ONLY.");
    return { mode: v.mode, maxKm: v.maxKm === undefined ? config.visibility.maxKm : num(v.maxKm, "Visibility distance (km)", 1, 300) };
  },
  serviceAreas(v) {
    if (!Array.isArray(v) || !v.length || v.length > 20) throw new HttpError(400, "Provide between 1 and 20 service areas.");
    const areas = v.map((a, i) => ({
      id: cleanText(a.id || `area-${i + 1}`, "Area id", 40).toLowerCase().replace(/[^a-z0-9-]/g, "-"),
      name: cleanText(a.name, "Area name", 120),
      center: { lat: num(a.center?.lat, "Area latitude", -90, 90), lng: num(a.center?.lng, "Area longitude", -180, 180) },
      radiusKm: num(a.radiusKm, "Area radius (km)", 1, 500),
      enabled: a.enabled !== false,
      fareMultiplier: a.fareMultiplier === undefined ? 1 : num(a.fareMultiplier, "Area fare multiplier", 0.5, 3),
    }));
    if (!areas.some((a) => a.enabled)) throw new HttpError(400, "At least one service area must be enabled.");
    return areas;
  },
  autoDispatchEnabled(v) {
    return Boolean(v);
  },
};

function apply(key, value) {
  if (key === "dispatch") Object.assign(config.dispatch, value);
  else if (key === "ride") Object.assign(config.ride, value);
  else if (key === "visibility") config.visibility = value;
  else if (key === "serviceAreas") config.serviceAreas = value;
  else if (key === "autoDispatchEnabled") config.autoDispatchEnabled = value;
}

/** Applies every saved override. Called once at startup. */
export async function loadSettings() {
  for (const row of await sql("SELECT key, value_json FROM platform_settings").all()) {
    try {
      const value = JSON.parse(row.value_json);
      apply(row.key, VALIDATORS[row.key] ? VALIDATORS[row.key](value) : value);
    } catch (err) {
      console.error(`Ignoring invalid saved setting "${row.key}": ${err.message}`);
    }
  }
}

export function currentSettings() {
  const { radiusKm, strategy, batchSize, offerTimeoutSec, searchTimeoutSec, locationFreshSec, autoOfflineSec } = config.dispatch;
  const { commissionRate, freeCancelSec, arrivalRadiusM, maxTripKm, platformFee } = config.ride;
  return {
    dispatch: { radiusKm, strategy, batchSize, offerTimeoutSec, searchTimeoutSec, locationFreshSec, autoOfflineSec },
    ride: { commissionRate, freeCancelSec, arrivalRadiusM, maxTripKm, platformFee },
    visibility: config.visibility,
    serviceAreas: config.serviceAreas,
    autoDispatchEnabled: config.autoDispatchEnabled,
  };
}

/** Validates, persists and applies one settings group. Returns { before, after }. */
export async function saveSetting(key, input, adminName) {
  const validate = VALIDATORS[key];
  if (!validate) throw new HttpError(404, "Unknown setting.");
  const before = currentSettings()[key];
  const value = validate(input);
  const merged = typeof before === "object" && !Array.isArray(before) && typeof value === "object" && !Array.isArray(value) ? { ...before, ...value } : value;
  await sql("INSERT INTO platform_settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at")
    .run(key, JSON.stringify(merged), adminName, now());
  apply(key, merged);
  return { before, after: currentSettings()[key] };
}
