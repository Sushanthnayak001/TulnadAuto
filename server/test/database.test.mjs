// Database integration: connectivity, persistence across a backend restart, one shared database for all three
// websites, database-level integrity guards, exact money types, and safe start-up checks.
// Uses a throwaway test database (see helpers.mjs) — never the database in server/.env.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { startServer, startTestDatabase, client, registerCustomer, registerCaptain, approve, fix, bookingBody, ADMIN_KEY } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let database;
let srv;
const saved = {};

before(async () => {
  database = await startTestDatabase();
});
after(async () => {
  await srv?.stop({ keepDatabase: true });
  await database?.stop();
});

/** Runs the server entry point with the given env and returns { code, output } once it exits. */
function runServerExpectingExit(env) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", path.join(here, "..", "index.mjs")], {
      env: { ...process.env, PORT: "5189", TULNAD_ENV_FILE: "none", DATABASE_URL: "", DB_CONNECT_TIMEOUT_MS: "3000", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    proc.stdout.on("data", (d) => (output += d));
    proc.stderr.on("data", (d) => (output += d));
    const timer = setTimeout(() => proc.kill(), 20_000);
    proc.on("exit", (code) => { clearTimeout(timer); resolve({ code, output }); });
  });
}

test("Start-up refuses a missing or placeholder connection string, and never prints the password", async () => {
  const missing = await runServerExpectingExit({});
  assert.equal(missing.code, 1);
  assert.match(missing.output, /DATABASE_URL is not set/);

  const placeholder = await runServerExpectingExit({ DATABASE_URL: "PASTE_YOUR_POSTGRESQL_CONNECTION_STRING_HERE" });
  assert.equal(placeholder.code, 1);
  assert.match(placeholder.output, /placeholder/);

  // Nothing listens on port 1: connection fails, the message names the host but masks the password.
  const unreachable = await runServerExpectingExit({ DATABASE_URL: "postgresql://tulnad:sup3r-s3cret-pw@127.0.0.1:1/tulnad", DATABASE_SSL: "disable" });
  assert.equal(unreachable.code, 1);
  assert.match(unreachable.output, /could not connect/);
  assert.match(unreachable.output, /tulnad:\*\*\*\*@127\.0\.0\.1:1\/tulnad/);
  assert.ok(!unreachable.output.includes("sup3r-s3cret-pw"), "the password must never be printed");
});

test("Connects, applies migrations once, and reports health", async () => {
  srv = await startServer(5187, {}, { database });
  assert.match(srv.output(), /Database: connected to postgresql:\/\/postgres:\*\*\*\*@127\.0\.0\.1/);
  assert.match(srv.output(), /applied migration 001_initial_schema/);
  assert.match(srv.output(), /applied migration 002_customer_wallet_ledger/);
  assert.match(srv.output(), /applied migration 003_stop_fee_and_customer_preferences/);
  assert.match(srv.output(), /applied migration 004_booking_platform_fee/);
  const health = await client(srv.base)("GET", "/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(health.data, { ok: true, database: "connected" });
});

test("Customer, Captain and Management all read and write the same database", async () => {
  const base = srv.base;
  // Customer website: account, saved place, booking.
  const customer = await registerCustomer(base, "Persist Customer");
  saved.customerEmail = (await customer("GET", "/api/auth/me")).data.user.email;
  const place = await customer("POST", "/api/places", { json: { name: "Home", address: "Kadri, Mangaluru", category: "Home", lat: 12.8888, lng: 74.8558 } });
  assert.equal(place.status, 201, JSON.stringify(place.data));
  // Captain website: registration + documents; Management approves it.
  const captain = await registerCaptain(base, { name: "Persist Captain" });
  saved.captainEmail = captain.email;
  await approve(base, captain);
  assert.equal((await captain("GET", "/api/captain/me")).data.captain.status, "APPROVED", "the approval made in Management is what the Captain website sees");
  // Management website: first Super Admin + a promotion.
  const anon = client(base);
  assert.equal((await anon("POST", "/api/mgmt/setup", { json: { setupKey: ADMIN_KEY, name: "Persist Admin", email: "persist@tulnad.in", password: "persistPass1" } })).status, 201);
  const sa = client(base);
  assert.equal((await sa("POST", "/api/mgmt/auth/login", { json: { email: "persist@tulnad.in", password: "persistPass1" } })).status, 200);
  assert.equal((await sa("POST", "/api/mgmt/promotions", { json: { code: "PERSIST10", description: "Test", discountType: "FLAT", value: 10, minFare: 0, perCustomerLimit: 1 } })).status, 201);

  // The captain goes online; the customer books with the promotion; the captain accepts.
  assert.equal((await captain("POST", "/api/captain/availability", { json: { online: true, location: fix(12.8743, 74.843) } })).status, 200);
  const booking = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { promoCode: "PERSIST10" }) });
  assert.equal(booking.status, 201, JSON.stringify(booking.data));
  saved.bookingId = booking.data.booking.id;
  saved.bookingCode = booking.data.booking.code;
  const open = await captain("GET", "/api/captain/requests/open");
  const req = open.data.requests.find((r) => r.bookingId === saved.bookingId);
  assert.ok(req, "the customer's booking is visible to the captain");
  const accepted = await captain("POST", `/api/captain/requests/${saved.bookingId}/accept`);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));

  // Management sees the same ride, assigned to the same captain.
  const rides = await sa("GET", "/api/mgmt/rides");
  const row = rides.data.rides.find((r) => r.code === saved.bookingCode);
  assert.ok(row, "Management lists the booking");
  assert.equal((await customer("GET", `/api/bookings/${saved.bookingId}`)).data.booking.status, "ACCEPTED");
});

test("Customer wallet is stored in the database: no invented balance, wallet payment needs real funds", async () => {
  const fresh = await registerCustomer(srv.base, "Wallet Customer");
  const w = (await fresh("GET", "/api/wallet")).data.wallet;
  assert.equal(w.balance, 0, "new customers start with ₹0, not a demo balance");
  assert.deepEqual(w.transactions, []);
  assert.equal(w.topUpAvailable, false, "top-ups are not offered without a payment provider");
  const r = await fresh("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { paymentMethod: "Tulnad Wallet" }) });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Wallet balance/);
  assert.equal((await client(srv.base)("GET", "/api/wallet")).status, 401, "the wallet needs a customer session");
});

test("Records survive a backend restart (no data is reset)", async () => {
  await srv.stop({ keepDatabase: true });
  srv = await startServer(5188, {}, { database });
  assert.ok(!/applied migration/.test(srv.output()), "migrations are not re-applied on restart");
  assert.match(srv.output(), /schema at migration 4/);

  const customer = client(srv.base);
  assert.equal((await customer("POST", "/api/auth/login", { json: { email: saved.customerEmail, password: "password123" } })).status, 200);
  const places = (await customer("GET", "/api/places")).data.places;
  assert.equal(places.length, 1);
  assert.equal(places[0].name, "Home");
  const b = (await customer("GET", `/api/bookings/${saved.bookingId}`)).data.booking;
  assert.equal(b.status, "ACCEPTED");
  assert.equal(b.discount, 10, "the promotion discount persisted with the booking");

  const sa = client(srv.base);
  assert.equal((await sa("POST", "/api/mgmt/auth/login", { json: { email: "persist@tulnad.in", password: "persistPass1" } })).status, 200, "the Super Admin account persisted");
  assert.equal((await client(srv.base)("GET", "/api/mgmt/setup")).data.needsSetup, false);
  assert.ok((await sa("GET", "/api/mgmt/promotions")).data.promotions.some((p) => p.code === "PERSIST10" && p.uses === 1));

  const captain = client(srv.base);
  const login = await captain("POST", "/api/captain/login", { json: { email: saved.captainEmail, password: "password123" } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal((await captain("GET", "/api/captain/rides/active")).data.ride?.id, saved.bookingId, "the captain's assignment persisted");
  await srv.stop({ keepDatabase: true });
  srv = null;
});

test("Database-level guards: exact money types, one active ride per captain, one accepted offer, one pending payout", async () => {
  // The server is stopped, so this test can use the test database's single connection directly.
  const c = new pg.Client({ connectionString: database.env.DATABASE_URL });
  await c.connect();
  try {
    const schema = database.env.DATABASE_SCHEMA || "public";
    const types = Object.fromEntries((await c.query(
      "SELECT table_name || '.' || column_name AS col, data_type, numeric_scale FROM information_schema.columns WHERE table_schema = $1", [schema],
    )).rows.map((r) => [r.col, r]));
    for (const col of ["bookings.est_fare", "bookings.final_fare", "bookings.discount", "bookings.final_payable", "bookings.commission", "bookings.captain_earning",
      "captain_ledger.amount", "captain_payouts.amount", "refunds.amount", "promo_redemptions.discount", "vehicle_categories.base_fare", "promotions.value"]) {
      assert.equal(types[col]?.data_type, "numeric", `${col} is NUMERIC`);
      assert.equal(types[col]?.numeric_scale, 2, `${col} has 2 decimal places`);
    }
    assert.equal(types["bookings.created_at"].data_type, "bigint");

    const b = (await c.query("SELECT * FROM bookings WHERE id = $1", [saved.bookingId])).rows[0];
    // Raw pg returns NUMERIC as an exact decimal string; the server converts it (the API checks above compare numbers strictly).
    assert.match(String(b.est_fare), /^\d+\.\d{2}$/, "fares are stored with exactly 2 decimal places");
    // A second active ride for the same captain is refused by the database itself.
    const dup = { ...b, id: "dup-booking", code: "DUP0001", request_key: "dup", status: "ACCEPTED" };
    const cols = Object.keys(dup);
    await assert.rejects(
      c.query(`INSERT INTO bookings (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")})`, cols.map((k) => dup[k])),
      (err) => err.code === "23505" && /one_active_ride/.test(err.constraint),
    );
    // A second ACCEPTED offer for the same booking is refused.
    const other = (await c.query("SELECT id FROM captains WHERE id <> $1 LIMIT 1", [b.captain_id])).rows[0];
    if (other) {
      await assert.rejects(
        c.query("INSERT INTO ride_offers (id, booking_id, captain_id, status, distance_km, eta_min, offered_at, expires_at) VALUES ('x-offer', $1, $2, 'ACCEPTED', 1, 1, 0, 0)", [b.id, other.id]),
        (err) => err.code === "23505",
      );
    }
    // Invalid booking statuses and negative money are refused.
    await assert.rejects(c.query("UPDATE bookings SET status = 'TELEPORTED' WHERE id = $1", [b.id]), (err) => err.code === "23514");
    await assert.rejects(c.query("UPDATE bookings SET discount = -5 WHERE id = $1", [b.id]), (err) => err.code === "23514");
    // Only one PENDING payout per captain.
    await c.query("INSERT INTO captain_payouts (id, captain_id, amount, method, reference, status, created_at) VALUES ('po-1', $1, 100, 'Bank transfer', 'r1', 'PENDING', 0)", [b.captain_id]);
    await assert.rejects(
      c.query("INSERT INTO captain_payouts (id, captain_id, amount, method, reference, status, created_at) VALUES ('po-2', $1, 50, 'Bank transfer', 'r2', 'PENDING', 0)", [b.captain_id]),
      (err) => err.code === "23505",
    );
    await c.query("DELETE FROM captain_payouts WHERE id = 'po-1'");
  } finally {
    await c.end();
  }
});
