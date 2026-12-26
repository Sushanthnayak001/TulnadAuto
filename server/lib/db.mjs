// SQLite schema for the shared TULNAD backend (node:sqlite, WAL mode).
// Customers (users) and their saved places predate the captain platform and are unchanged.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.mjs";

fs.mkdirSync(config.uploadDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, "tulnad.db"));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  -- ---------- Customers (existing) ----------
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mobile TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  -- One-time codes. "mobile" holds the lookup key: a bare mobile for customer login,
  -- or "captain:<purpose>:<mobile>" for captain flows.
  CREATE TABLE IF NOT EXISTS otps (
    mobile TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS places (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    category TEXT NOT NULL,
    lat REAL,
    lng REAL,
    photo_file TEXT,
    photo_version INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS places_user ON places(user_id, created_at);

  -- ---------- Captains ----------
  -- status: DRAFT (application not yet submitted), PENDING_VERIFICATION, APPROVED, ACTIVE, REJECTED, SUSPENDED
  CREATE TABLE IF NOT EXISTS captains (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mobile TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'English',
    status TEXT NOT NULL DEFAULT 'DRAFT',
    status_reason TEXT,
    mobile_verified_at INTEGER,
    licence_number TEXT,
    id_type TEXT,
    id_last4 TEXT,          -- only the last 4 digits of Aadhaar / ID are stored
    pan_last4 TEXT,
    rating_sum INTEGER NOT NULL DEFAULT 0,
    rating_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    submitted_at INTEGER,
    approved_at INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS captain_sessions (
    token_hash TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS captain_sessions_captain ON captain_sessions(captain_id);
  CREATE TABLE IF NOT EXISTS captain_vehicles (
    id TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL UNIQUE REFERENCES captains(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    reg_number TEXT NOT NULL UNIQUE,
    model TEXT NOT NULL,
    colour TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  -- type: PROFILE_PHOTO, VEHICLE_PHOTO, DRIVING_LICENCE, ID_PROOF, PAN, VEHICLE_RC, INSURANCE, PERMIT, FITNESS
  CREATE TABLE IF NOT EXISTS captain_documents (
    id TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    note TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    uploaded_at INTEGER NOT NULL,
    UNIQUE (captain_id, type)
  );
  -- Live availability + last known GPS fix (one row per captain).
  CREATE TABLE IF NOT EXISTS captain_presence (
    captain_id TEXT PRIMARY KEY REFERENCES captains(id) ON DELETE CASCADE,
    online INTEGER NOT NULL DEFAULT 0,
    lat REAL,
    lng REAL,
    accuracy REAL,
    heading REAL,
    speed REAL,
    loc_at INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS captain_availability_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    online_at INTEGER NOT NULL,
    offline_at INTEGER,
    offline_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS availability_captain ON captain_availability_log(captain_id, online_at);

  -- ---------- Bookings (shared by both websites) ----------
  -- status: SCHEDULED, REQUEST_RECEIVED, ACCEPTED, ARRIVING_AT_PICKUP, ARRIVED_AT_PICKUP,
  --         CUSTOMER_VERIFIED, RIDE_STARTED, RIDE_COMPLETED, CANCELLED
  CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    customer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    captain_id TEXT REFERENCES captains(id) ON DELETE SET NULL,
    vehicle TEXT NOT NULL,
    pickup_address TEXT NOT NULL,
    pickup_lat REAL NOT NULL,
    pickup_lng REAL NOT NULL,
    drop_address TEXT NOT NULL,
    drop_lat REAL NOT NULL,
    drop_lng REAL NOT NULL,
    stops_json TEXT NOT NULL DEFAULT '[]',
    est_distance_km REAL NOT NULL,
    est_duration_min REAL NOT NULL,
    est_fare INTEGER NOT NULL,
    est_fare_json TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'PENDING',
    instructions TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    otp TEXT NOT NULL,
    otp_attempts INTEGER NOT NULL DEFAULT 0,
    otp_locked_until INTEGER,
    request_key TEXT,
    scheduled_for INTEGER,
    search_started_at INTEGER,
    created_at INTEGER NOT NULL,
    accepted_at INTEGER,
    arrived_at INTEGER,
    verified_at INTEGER,
    started_at INTEGER,
    completed_at INTEGER,
    cancelled_at INTEGER,
    cancelled_by TEXT,
    cancel_reason TEXT,
    cancel_fee INTEGER NOT NULL DEFAULT 0,
    final_distance_km REAL,
    final_duration_min REAL,
    final_fare INTEGER,
    final_fare_json TEXT,
    commission INTEGER,
    captain_earning INTEGER,
    rating INTEGER,
    feedback TEXT,
    rated_at INTEGER,
    updated_at INTEGER NOT NULL,
    UNIQUE (customer_id, request_key)
  );
  CREATE INDEX IF NOT EXISTS bookings_customer ON bookings(customer_id, created_at);
  CREATE INDEX IF NOT EXISTS bookings_captain ON bookings(captain_id, created_at);
  CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status);
  CREATE TABLE IF NOT EXISTS booking_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    actor TEXT NOT NULL,
    note TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS booking_events_booking ON booking_events(booking_id, id);
  -- A ride request offered to one captain. UNIQUE stops the same captain being offered a booking twice.
  -- status: OFFERED, ACCEPTED, REJECTED, EXPIRED, CLOSED (taken by someone else / cancelled), CANCELLED_BY_CAPTAIN
  CREATE TABLE IF NOT EXISTS ride_offers (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    distance_km REAL NOT NULL,
    eta_min REAL NOT NULL,
    offered_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    responded_at INTEGER,
    reason TEXT,
    UNIQUE (booking_id, captain_id)
  );
  CREATE INDEX IF NOT EXISTS ride_offers_captain ON ride_offers(captain_id, status);
  CREATE INDEX IF NOT EXISTS ride_offers_status ON ride_offers(status, expires_at);
  -- GPS trail of the assigned captain while a ride is active.
  CREATE TABLE IF NOT EXISTS ride_track (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    phase TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    accuracy REAL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ride_track_booking ON ride_track(booking_id, id);
  CREATE TABLE IF NOT EXISTS booking_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    sender_role TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS booking_messages_booking ON booking_messages(booking_id, id);

  -- ---------- Captain money ----------
  -- Wallet ledger. Balance = SUM(amount). Positive balance = Tulnad owes the captain.
  -- type: EARNING, CASH_COLLECTED, INCENTIVE, CANCELLATION_COMPENSATION, PAYOUT
  CREATE TABLE IF NOT EXISTS captain_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    payout_id TEXT,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    description TEXT NOT NULL,
    dedupe_key TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (captain_id, dedupe_key)
  );
  CREATE INDEX IF NOT EXISTS captain_ledger_captain ON captain_ledger(captain_id, created_at);
  CREATE TABLE IF NOT EXISTS captain_payouts (
    id TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    method TEXT NOT NULL,
    reference TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- ---------- Notifications, safety & support (both roles) ----------
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_role TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    dedupe_key TEXT,
    read_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (recipient_role, recipient_id, dedupe_key)
  );
  CREATE INDEX IF NOT EXISTS notifications_recipient ON notifications(recipient_role, recipient_id, id);
  CREATE TABLE IF NOT EXISTS sos_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    booking_id TEXT,
    lat REAL,
    lng REAL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'OPEN',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS support_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    booking_id TEXT,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN',
    created_at INTEGER NOT NULL
  );
`);

/* ---------- Management platform (added for the Management website) ---------- */
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    region TEXT,                       -- Regional managers are scoped to a city
    status TEXT NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE, DISABLED
    must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,       -- absolute expiry
    last_seen_at INTEGER NOT NULL      -- idle timeout
  );
  CREATE TABLE IF NOT EXISTS admin_role_permissions (
    role TEXT NOT NULL,
    permission TEXT NOT NULL,
    PRIMARY KEY (role, permission)
  );
  CREATE TABLE IF NOT EXISTS admin_password_resets (
    token_hash TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id TEXT,
    admin_name TEXT,
    action TEXT NOT NULL,
    target TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS admin_audit_at ON admin_audit(at);
  -- Admin-editable platform settings (override env defaults). key: dispatch, ride, visibility, serviceAreas
  CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_by TEXT,
    updated_at INTEGER NOT NULL
  );
  -- Vehicle categories and their fare rules (used by booking, dispatch and captain registration).
  CREATE TABLE IF NOT EXISTS vehicle_categories (
    key TEXT PRIMARY KEY,              -- e.g. "Tulnad Bike" (stored on bookings/vehicles)
    label TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    capacity INTEGER NOT NULL DEFAULT 1,
    base_fare REAL NOT NULL,
    per_km REAL NOT NULL,
    per_min REAL NOT NULL,
    min_fare REAL NOT NULL DEFAULT 0,
    waiting_per_min REAL NOT NULL DEFAULT 0,
    free_waiting_min REAL NOT NULL DEFAULT 3,
    cancel_fee REAL NOT NULL DEFAULT 25,
    night_multiplier REAL NOT NULL DEFAULT 1,
    night_start TEXT NOT NULL DEFAULT '22:00',
    night_end TEXT NOT NULL DEFAULT '05:00',
    surge_multiplier REAL NOT NULL DEFAULT 1,
    peak_windows_json TEXT NOT NULL DEFAULT '[]',  -- [{ "start": "08:00", "end": "10:00", "multiplier": 1.2 }]
    match_radius_km REAL,             -- optional per-category automatic-dispatch radius
    requires_permit INTEGER NOT NULL DEFAULT 0,  -- commercial permit + fitness certificate required
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pricing_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id TEXT,
    admin_name TEXT,
    entity TEXT NOT NULL,              -- category key, "commission", "serviceAreas"...
    old_json TEXT,
    new_json TEXT,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS promotions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    discount_type TEXT NOT NULL,       -- PERCENT, FLAT
    value REAL NOT NULL,
    min_fare REAL NOT NULL DEFAULT 0,
    max_discount REAL,
    starts_at INTEGER,
    ends_at INTEGER,
    usage_limit INTEGER,               -- total redemptions
    per_customer_limit INTEGER NOT NULL DEFAULT 1,
    eligibility TEXT NOT NULL DEFAULT 'ALL',  -- ALL, NEW_CUSTOMERS
    vehicles_json TEXT NOT NULL DEFAULT '[]', -- empty = all categories
    enabled INTEGER NOT NULL DEFAULT 1,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS promo_redemptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    promo_id TEXT NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL,
    discount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'RESERVED',  -- RESERVED (booked), REDEEMED (completed), RELEASED (cancelled)
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS case_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                -- CREATED, NOTE (internal), REPLY (to user), STATUS, ASSIGNED, PRIORITY
    body TEXT,
    actor TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS refunds (
    id TEXT PRIMARY KEY,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    case_id INTEGER,
    customer_id TEXT,
    amount INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,              -- REQUESTED, APPROVED_PENDING_PROVIDER, REJECTED, COMPLETED
    provider_ref TEXT,
    decided_by TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notification_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    audience_json TEXT NOT NULL,
    channels_json TEXT NOT NULL,
    recipients INTEGER NOT NULL,
    sent_by TEXT,
    created_at INTEGER NOT NULL
  );
`);

/** Adds a column to an existing table if it's missing (in-place upgrade of older databases). */
function addColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn("users", "status", "TEXT NOT NULL DEFAULT 'ACTIVE'"); // ACTIVE, SUSPENDED
addColumn("users", "status_reason", "TEXT");
addColumn("bookings", "promo_code", "TEXT");
addColumn("bookings", "discount", "INTEGER NOT NULL DEFAULT 0");
addColumn("bookings", "final_payable", "INTEGER");
addColumn("bookings", "service_area", "TEXT");
addColumn("bookings", "waiting_min", "REAL");
addColumn("captain_documents", "expires_on", "TEXT"); // YYYY-MM-DD, set by verifiers
addColumn("captain_documents", "reviewed_by", "TEXT");
addColumn("support_tickets", "code", "TEXT");
addColumn("support_tickets", "category", "TEXT NOT NULL DEFAULT 'GENERAL'");
addColumn("support_tickets", "priority", "TEXT NOT NULL DEFAULT 'NORMAL'"); // LOW, NORMAL, HIGH, URGENT
addColumn("support_tickets", "assigned_admin_id", "TEXT");
addColumn("support_tickets", "resolution", "TEXT");
addColumn("support_tickets", "updated_at", "INTEGER");
addColumn("captain_payouts", "utr", "TEXT");
addColumn("captain_payouts", "created_by", "TEXT");
addColumn("captain_payouts", "confirmed_at", "INTEGER");
addColumn("sos_events", "case_id", "INTEGER");

/** Run fn inside a write transaction (BEGIN IMMEDIATE). Rolls back on error. */
export function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

const cache = new Map();
/** Prepared-statement cache. */
export function sql(text) {
  let stmt = cache.get(text);
  if (!stmt) {
    stmt = db.prepare(text);
    cache.set(text, stmt);
  }
  return stmt;
}
