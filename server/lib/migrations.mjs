// Versioned PostgreSQL schema migrations for the shared TULNAD database.
//
// Rules:
//   - Append new migrations with the next version number; never edit one that has been applied anywhere.
//   - Migrations only create or add. A migration that would alter or remove existing data must be reviewed
//     and approved before it is added (see docs/DATABASE-CONNECTION-AND-INTEGRATION.md).
//   - Each migration runs in its own transaction and is recorded in schema_migrations.
//
// Types: ids TEXT (UUID strings) or BIGINT identity, timestamps BIGINT (epoch ms), money NUMERIC(12,2),
// coordinates DOUBLE PRECISION, on/off flags INTEGER 0/1 (CHECKed).

const BOOKING_STATUSES = "'SCHEDULED','REQUEST_RECEIVED','ACCEPTED','ARRIVING_AT_PICKUP','ARRIVED_AT_PICKUP','CUSTOMER_VERIFIED','RIDE_STARTED','RIDE_COMPLETED','CANCELLED'";
const ACTIVE_RIDE = "'ACCEPTED','ARRIVING_AT_PICKUP','ARRIVED_AT_PICKUP','CUSTOMER_VERIFIED','RIDE_STARTED'";

const initial = `
  -- ---------- Customers ----------
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mobile TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
    status_reason TEXT,
    created_at BIGINT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE INDEX sessions_expiry ON sessions(expires_at);
  -- One-time codes. "mobile" holds the lookup key: a bare mobile for customer login,
  -- or "captain:<purpose>:<mobile>" for captain flows.
  CREATE TABLE otps (
    mobile TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE places (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    category TEXT NOT NULL,
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    photo_file TEXT,
    photo_version INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE INDEX places_user ON places(user_id, created_at);

  -- ---------- Captains ----------
  CREATE TABLE captains (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mobile TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'English',
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PENDING_VERIFICATION','APPROVED','ACTIVE','REJECTED','SUSPENDED')),
    status_reason TEXT,
    mobile_verified_at BIGINT,
    licence_number TEXT,
    id_type TEXT,
    id_last4 TEXT,          -- only the last 4 digits of Aadhaar / ID are stored
    pan_last4 TEXT,
    rating_sum INTEGER NOT NULL DEFAULT 0,
    rating_count INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    submitted_at BIGINT,
    approved_at BIGINT,
    updated_at BIGINT NOT NULL
  );
  CREATE INDEX captains_status ON captains(status);
  CREATE TABLE captain_sessions (
    token_hash TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );
  CREATE INDEX captain_sessions_captain ON captain_sessions(captain_id);
  CREATE TABLE captain_vehicles (
    id TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL UNIQUE REFERENCES captains(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    reg_number TEXT NOT NULL UNIQUE,
    model TEXT NOT NULL,
    colour TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE INDEX captain_vehicles_category ON captain_vehicles(category);
  -- Document files live in the upload folder; this table keeps the reference and the review state.
  -- type: PROFILE_PHOTO, VEHICLE_PHOTO, DRIVING_LICENCE, ID_PROOF, PAN, VEHICLE_RC, INSURANCE, PERMIT, FITNESS
  CREATE TABLE captain_documents (
    id TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    note TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    expires_on TEXT,          -- YYYY-MM-DD, set by verifiers
    reviewed_by TEXT,
    uploaded_at BIGINT NOT NULL,
    UNIQUE (captain_id, type)
  );
  CREATE TABLE captain_presence (
    captain_id TEXT PRIMARY KEY REFERENCES captains(id) ON DELETE CASCADE,
    online INTEGER NOT NULL DEFAULT 0 CHECK (online IN (0,1)),
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    accuracy DOUBLE PRECISION,
    heading DOUBLE PRECISION,
    speed DOUBLE PRECISION,
    loc_at BIGINT,
    updated_at BIGINT NOT NULL
  );
  CREATE INDEX captain_presence_online ON captain_presence(online) WHERE online = 1;
  CREATE TABLE captain_availability_log (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    online_at BIGINT NOT NULL,
    offline_at BIGINT,
    offline_reason TEXT
  );
  CREATE INDEX availability_captain ON captain_availability_log(captain_id, online_at);

  -- ---------- Bookings (shared by all three websites) ----------
  CREATE TABLE bookings (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    customer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    captain_id TEXT REFERENCES captains(id) ON DELETE SET NULL,
    vehicle TEXT NOT NULL,
    pickup_address TEXT NOT NULL,
    pickup_lat DOUBLE PRECISION NOT NULL,
    pickup_lng DOUBLE PRECISION NOT NULL,
    drop_address TEXT NOT NULL,
    drop_lat DOUBLE PRECISION NOT NULL,
    drop_lng DOUBLE PRECISION NOT NULL,
    stops_json TEXT NOT NULL DEFAULT '[]',
    est_distance_km DOUBLE PRECISION NOT NULL,
    est_duration_min DOUBLE PRECISION NOT NULL,
    est_fare NUMERIC(12,2) NOT NULL CHECK (est_fare >= 0),
    est_fare_json TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'PENDING',
    instructions TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN (${BOOKING_STATUSES})),
    otp TEXT NOT NULL,
    otp_attempts INTEGER NOT NULL DEFAULT 0,
    otp_locked_until BIGINT,
    request_key TEXT,
    scheduled_for BIGINT,
    search_started_at BIGINT,
    created_at BIGINT NOT NULL,
    accepted_at BIGINT,
    arrived_at BIGINT,
    verified_at BIGINT,
    started_at BIGINT,
    completed_at BIGINT,
    cancelled_at BIGINT,
    cancelled_by TEXT,
    cancel_reason TEXT,
    cancel_fee NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cancel_fee >= 0),
    final_distance_km DOUBLE PRECISION,
    final_duration_min DOUBLE PRECISION,
    final_fare NUMERIC(12,2) CHECK (final_fare >= 0),
    final_fare_json TEXT,
    commission NUMERIC(12,2),
    captain_earning NUMERIC(12,2),
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    feedback TEXT,
    rated_at BIGINT,
    promo_code TEXT,
    discount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    final_payable NUMERIC(12,2) CHECK (final_payable >= 0),
    service_area TEXT,
    waiting_min DOUBLE PRECISION,
    updated_at BIGINT NOT NULL,
    UNIQUE (customer_id, request_key)
  );
  CREATE INDEX bookings_customer ON bookings(customer_id, created_at);
  CREATE INDEX bookings_captain ON bookings(captain_id, created_at);
  CREATE INDEX bookings_status ON bookings(status, vehicle);
  CREATE INDEX bookings_completed ON bookings(completed_at) WHERE status = 'RIDE_COMPLETED';
  CREATE INDEX bookings_created ON bookings(created_at);
  -- A captain can hold at most one active ride: enforced by the database, not only by application checks.
  CREATE UNIQUE INDEX bookings_one_active_ride_per_captain ON bookings(captain_id) WHERE status IN (${ACTIVE_RIDE});
  CREATE TABLE booking_events (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    actor TEXT NOT NULL,
    note TEXT,
    at BIGINT NOT NULL
  );
  CREATE INDEX booking_events_booking ON booking_events(booking_id, id);
  -- A ride request offered to one captain. UNIQUE stops the same captain being offered a booking twice.
  CREATE TABLE ride_offers (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    distance_km DOUBLE PRECISION NOT NULL,
    eta_min DOUBLE PRECISION NOT NULL,
    offered_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    responded_at BIGINT,
    reason TEXT,
    UNIQUE (booking_id, captain_id)
  );
  CREATE INDEX ride_offers_captain ON ride_offers(captain_id, status);
  CREATE INDEX ride_offers_status ON ride_offers(status, expires_at);
  -- A booking can be accepted by only one captain.
  CREATE UNIQUE INDEX ride_offers_one_accepted ON ride_offers(booking_id) WHERE status = 'ACCEPTED';
  CREATE TABLE ride_track (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    phase TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    accuracy DOUBLE PRECISION,
    at BIGINT NOT NULL
  );
  CREATE INDEX ride_track_booking ON ride_track(booking_id, id);
  CREATE TABLE booking_messages (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    sender_role TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX booking_messages_booking ON booking_messages(booking_id, id);

  -- ---------- Captain money ----------
  CREATE TABLE captain_payouts (
    id TEXT PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method TEXT NOT NULL,
    reference TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING','CONFIRMED','FAILED')),
    utr TEXT,
    created_by TEXT,
    confirmed_at BIGINT,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX captain_payouts_captain ON captain_payouts(captain_id, created_at);
  CREATE UNIQUE INDEX captain_payouts_one_pending ON captain_payouts(captain_id) WHERE status = 'PENDING';
  -- Wallet ledger. Balance = SUM(amount). Positive balance = Tulnad owes the captain.
  CREATE TABLE captain_ledger (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    payout_id TEXT REFERENCES captain_payouts(id) ON DELETE SET NULL,
    type TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    description TEXT NOT NULL,
    dedupe_key TEXT,
    created_at BIGINT NOT NULL,
    UNIQUE (captain_id, dedupe_key)
  );
  CREATE INDEX captain_ledger_captain ON captain_ledger(captain_id, created_at);

  -- ---------- Notifications, safety & support ----------
  CREATE TABLE notifications (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    recipient_role TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    data_json TEXT NOT NULL DEFAULT '{}',
    dedupe_key TEXT,
    read_at BIGINT,
    created_at BIGINT NOT NULL,
    UNIQUE (recipient_role, recipient_id, dedupe_key)
  );
  CREATE INDEX notifications_recipient ON notifications(recipient_role, recipient_id, id);
  CREATE TABLE support_tickets (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    code TEXT UNIQUE,
    role TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN',
    category TEXT NOT NULL DEFAULT 'GENERAL',
    priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH','URGENT')),
    assigned_admin_id TEXT,
    resolution TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT
  );
  CREATE INDEX support_tickets_requester ON support_tickets(role, actor_id, id);
  CREATE INDEX support_tickets_status ON support_tickets(status);
  CREATE TABLE sos_events (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    role TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'OPEN',
    case_id BIGINT REFERENCES support_tickets(id) ON DELETE SET NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX sos_events_status ON sos_events(status, id);
  CREATE TABLE case_events (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    case_id BIGINT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                -- CREATED, NOTE (internal), REPLY (to user), STATUS, ASSIGNED, PRIORITY
    body TEXT,
    actor TEXT NOT NULL,
    at BIGINT NOT NULL
  );
  CREATE INDEX case_events_case ON case_events(case_id, id);

  -- ---------- Management ----------
  CREATE TABLE admin_users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    region TEXT,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
    must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
    created_at BIGINT NOT NULL,
    last_login_at BIGINT
  );
  CREATE TABLE admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL,
    last_seen_at BIGINT NOT NULL
  );
  CREATE INDEX admin_sessions_admin ON admin_sessions(admin_id);
  CREATE TABLE admin_role_permissions (
    role TEXT NOT NULL,
    permission TEXT NOT NULL,
    PRIMARY KEY (role, permission)
  );
  CREATE TABLE admin_password_resets (
    token_hash TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );
  CREATE TABLE admin_audit (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    admin_id TEXT,
    admin_name TEXT,
    action TEXT NOT NULL,
    target TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    at BIGINT NOT NULL
  );
  CREATE INDEX admin_audit_at ON admin_audit(at);
  CREATE TABLE platform_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_by TEXT,
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE vehicle_categories (
    key TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    capacity INTEGER NOT NULL DEFAULT 1,
    base_fare NUMERIC(12,2) NOT NULL CHECK (base_fare >= 0),
    per_km NUMERIC(12,2) NOT NULL CHECK (per_km >= 0),
    per_min NUMERIC(12,2) NOT NULL CHECK (per_min >= 0),
    min_fare NUMERIC(12,2) NOT NULL DEFAULT 0,
    waiting_per_min NUMERIC(12,2) NOT NULL DEFAULT 0,
    free_waiting_min DOUBLE PRECISION NOT NULL DEFAULT 3,
    cancel_fee NUMERIC(12,2) NOT NULL DEFAULT 25,
    night_multiplier NUMERIC(6,3) NOT NULL DEFAULT 1,
    night_start TEXT NOT NULL DEFAULT '22:00',
    night_end TEXT NOT NULL DEFAULT '05:00',
    surge_multiplier NUMERIC(6,3) NOT NULL DEFAULT 1,
    peak_windows_json TEXT NOT NULL DEFAULT '[]',
    match_radius_km DOUBLE PRECISION,
    requires_permit INTEGER NOT NULL DEFAULT 0 CHECK (requires_permit IN (0,1)),
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE pricing_history (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    admin_id TEXT,
    admin_name TEXT,
    entity TEXT NOT NULL,
    old_json TEXT,
    new_json TEXT,
    at BIGINT NOT NULL
  );
  CREATE INDEX pricing_history_at ON pricing_history(at);
  CREATE TABLE promotions (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    discount_type TEXT NOT NULL CHECK (discount_type IN ('PERCENT','FLAT')),
    value NUMERIC(12,2) NOT NULL CHECK (value > 0),
    min_fare NUMERIC(12,2) NOT NULL DEFAULT 0,
    max_discount NUMERIC(12,2),
    starts_at BIGINT,
    ends_at BIGINT,
    usage_limit INTEGER,
    per_customer_limit INTEGER NOT NULL DEFAULT 1,
    eligibility TEXT NOT NULL DEFAULT 'ALL' CHECK (eligibility IN ('ALL','NEW_CUSTOMERS')),
    vehicles_json TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    created_by TEXT,
    created_at BIGINT NOT NULL
  );
  CREATE TABLE promo_redemptions (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    promo_id TEXT NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
    customer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    discount NUMERIC(12,2) NOT NULL CHECK (discount >= 0),
    status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED','REDEEMED','RELEASED')),
    at BIGINT NOT NULL
  );
  CREATE INDEX promo_redemptions_promo ON promo_redemptions(promo_id, status);
  CREATE INDEX promo_redemptions_customer ON promo_redemptions(customer_id, promo_id);
  CREATE TABLE refunds (
    id TEXT PRIMARY KEY,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    case_id BIGINT REFERENCES support_tickets(id) ON DELETE SET NULL,
    customer_id TEXT,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('REQUESTED','APPROVED_PENDING_PROVIDER','REJECTED','COMPLETED')),
    provider_ref TEXT,
    decided_by TEXT,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE INDEX refunds_booking ON refunds(booking_id);
  CREATE INDEX refunds_case ON refunds(case_id);
  CREATE TABLE notification_campaigns (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    audience_json TEXT NOT NULL,
    channels_json TEXT NOT NULL,
    recipients INTEGER NOT NULL,
    sent_by TEXT,
    created_at BIGINT NOT NULL
  );
`;

// 002: customer wallet stored in the database (it was previously a demo balance kept in the browser).
// Balance = SUM(amount). Entries are only added, never edited. Top-ups need a payment provider (not configured).
const customerWallet = `
  CREATE TABLE customer_wallet_ledger (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK (type IN ('TOPUP','RIDE_PAYMENT','REFUND','ADJUSTMENT')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
    description TEXT NOT NULL,
    reference TEXT,                 -- payment-provider / refund reference
    dedupe_key TEXT,
    created_by TEXT,
    created_at BIGINT NOT NULL,
    UNIQUE (customer_id, dedupe_key)
  );
  CREATE INDEX customer_wallet_ledger_customer ON customer_wallet_ledger(customer_id, id);
`;

// 003: per-category additional-stop charge (was a fixed ₹15 in code) and customer preferences
// (notification choices and emergency contacts). Both only add columns with defaults; no data changes.
const stopFeeAndPreferences = `
  ALTER TABLE vehicle_categories ADD COLUMN stop_fee NUMERIC(12,2) NOT NULL DEFAULT 15 CHECK (stop_fee >= 0);
  ALTER TABLE users ADD COLUMN preferences_json TEXT NOT NULL DEFAULT '{}';
`;

// 004: platform fee became a Management setting, so each completed ride records the fee it was charged.
// Adds one nullable column; existing rows are unchanged (NULL = the earlier fixed ₹5 fee).
const bookingPlatformFee = `
  ALTER TABLE bookings ADD COLUMN platform_fee NUMERIC(12,2) CHECK (platform_fee >= 0);
`;

export const MIGRATIONS = [
  { version: 1, name: "initial_schema", sql: initial },
  { version: 2, name: "customer_wallet_ledger", sql: customerWallet },
  { version: 3, name: "stop_fee_and_customer_preferences", sql: stopFeeAndPreferences },
  { version: 4, name: "booking_platform_fee", sql: bookingPlatformFee },
];
