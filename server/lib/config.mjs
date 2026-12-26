// Central configuration. Every operational rule can be tuned with an environment variable.
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" ? v : fallback;
};

const dataDir = path.resolve(process.env.TULNAD_DATA_DIR || path.join(serverDir, "data"));

// Management (admin) key. If none is configured, a random one is generated per run and printed at startup.
const adminKeyFromEnv = (process.env.ADMIN_KEY || "").trim();
const adminKey = adminKeyFromEnv || crypto.randomBytes(18).toString("base64url");

export const config = {
  port: num("PORT", 5180),
  dataDir,
  uploadDir: path.join(dataDir, "uploads"),
  dist: {
    customer: path.resolve(serverDir, "..", "Customer", "dist"),
    captain: path.resolve(serverDir, "..", "captain", "dist"),
    management: path.resolve(serverDir, "..", "management", "dist"),
  },
  cookieSecure: process.env.COOKIE_SECURE === "true",
  // Extra origins allowed to open WebSockets (comma separated). Same-host origins are always allowed.
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
  smsConfigured: Boolean(process.env.SMS_PROVIDER),
  adminKey,
  adminKeyGenerated: !adminKeyFromEnv,

  serviceArea: {
    center: { lat: num("SERVICE_CENTER_LAT", 12.9141), lng: num("SERVICE_CENTER_LNG", 74.856) }, // Mangaluru
    radiusKm: num("SERVICE_RADIUS_KM", 120), // covers Mangaluru, Udupi, Manipal, Surathkal, Kasaragod
  },
  // Admin-manageable service areas (see lib/settings.mjs). A point must fall inside an enabled area.
  serviceAreas: [
    {
      id: "coastal-karnataka",
      name: "Coastal Karnataka (Mangaluru · Udupi · Manipal · Surathkal · Kasaragod)",
      center: { lat: num("SERVICE_CENTER_LAT", 12.9141), lng: num("SERVICE_CENTER_LNG", 74.856) },
      radiusKm: num("SERVICE_RADIUS_KM", 120),
      enabled: true,
      fareMultiplier: 1,
    },
  ],
  // Who may see the open-requests board: ALL (any distance), WITHIN_KM (up to maxKm), RADIUS_ONLY (automatic radius only).
  // Visibility never restricts acceptance of an automatic offer; it only limits browsing.
  visibility: { mode: process.env.REQUEST_VISIBILITY || "ALL", maxKm: num("REQUEST_VISIBILITY_KM", 50) },
  autoDispatchEnabled: process.env.AUTO_DISPATCH !== "false",

  dispatch: {
    radiusKm: num("DISPATCH_RADIUS_KM", 6),
    strategy: process.env.DISPATCH_STRATEGY === "batch" ? "batch" : "sequential",
    batchSize: num("DISPATCH_BATCH_SIZE", 3),
    offerTimeoutSec: num("OFFER_TIMEOUT_SEC", 20),
    searchTimeoutSec: num("SEARCH_TIMEOUT_SEC", 180),
    locationFreshSec: num("LOCATION_FRESH_SEC", 90),
    autoOfflineSec: num("AUTO_OFFLINE_SEC", 600),
    tickMs: num("DISPATCH_TICK_MS", 1000),
    scheduleLeadMin: num("SCHEDULE_LEAD_MIN", 10),
  },

  ride: {
    arrivalRadiusM: num("ARRIVAL_RADIUS_M", 300),
    otpMaxAttempts: 5,
    freeCancelSec: num("FREE_CANCEL_SEC", 120),
    customerCancelFee: num("CUSTOMER_CANCEL_FEE", 25),
    commissionRate: num("COMMISSION_RATE", 0.15),
    maxTripKm: num("MAX_TRIP_KM", 150),
  },

  // Rule-based incentives, paid from real completed rides.
  incentives: [
    { id: "daily-5", title: "Daily Target", description: "Complete 5 rides today", period: "day", target: num("INCENTIVE_DAILY_TARGET", 5), bonus: num("INCENTIVE_DAILY_BONUS", 50) },
    { id: "weekly-30", title: "Weekly Champion", description: "Complete 30 rides this week", period: "week", target: num("INCENTIVE_WEEKLY_TARGET", 30), bonus: num("INCENTIVE_WEEKLY_BONUS", 300) },
  ],

  limits: {
    jsonBytes: 64 * 1024,
    photoBytes: 8 * 1024 * 1024,
    documentBytes: 10 * 1024 * 1024,
    placesPerUser: 60,
  },
};
