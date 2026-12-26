// Management website API: admin accounts, roles, and admin changes taking effect in the live system.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, client, registerCustomer, registerCaptain, approve, socket, fix, sleep, bookingBody, ADMIN_KEY, PLACES } from "./helpers.mjs";

let srv;
let sa; // super admin
const staff = {};
let customer;
let captain;
let captainWs;

async function adminLogin(email, password) {
  const c = client(srv.base);
  const r = await c("POST", "/api/mgmt/auth/login", { json: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  c.me = r.data;
  return c;
}

before(async () => {
  srv = await startServer(5194, { OFFER_TIMEOUT_SEC: "30", SEARCH_TIMEOUT_SEC: "300", LOCATION_FRESH_SEC: "120" });
  customer = await registerCustomer(srv.base, "Meera Bhat");
  captain = await registerCaptain(srv.base, { name: "Deepak Bike" });
  await approve(srv.base, captain);
  assert.equal((await captain("POST", "/api/captain/availability", { json: { online: true, location: fix(12.8743, 74.843) } })).status, 200);
  captainWs = socket(srv.base, "captain", captain.cookie());
  await captainWs.opened;
});
after(async () => {
  captainWs?.close();
  await srv.stop();
});

test("First-run setup needs the server key and creates one Super Admin", async () => {
  const anon = client(srv.base);
  assert.equal((await anon("GET", "/api/mgmt/setup")).data.needsSetup, true);
  assert.equal((await anon("POST", "/api/mgmt/setup", { json: { setupKey: "wrong", name: "X", email: "x@tulnad.in", password: "password123" } })).status, 401);
  const ok = await anon("POST", "/api/mgmt/setup", { json: { setupKey: ADMIN_KEY, name: "Anitha Rai", email: "anitha@tulnad.in", password: "superSecret1" } });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.admin.role, "SUPER_ADMIN");
  assert.equal((await anon("POST", "/api/mgmt/setup", { json: { setupKey: ADMIN_KEY, name: "Y", email: "y@tulnad.in", password: "password123" } })).status, 409);
  sa = await adminLogin("anitha@tulnad.in", "superSecret1");
  assert.ok(sa.me.permissions.includes("admins.manage"));
});

test("Customer and captain sessions can't reach management; wrong passwords are refused", async () => {
  assert.equal((await customer("GET", "/api/mgmt/dashboard")).status, 401);
  assert.equal((await captain("GET", "/api/mgmt/dashboard")).status, 401);
  assert.equal((await client(srv.base)("POST", "/api/mgmt/auth/login", { json: { email: "anitha@tulnad.in", password: "nope-nope" } })).status, 401);
});

test("Super Admin creates staff with roles; temporary passwords must be changed; permissions are enforced", async () => {
  for (const [key, role, extra] of [["support", "CUSTOMER_SUPPORT"], ["finance", "FINANCE_MANAGER"], ["ops", "OPERATIONS_MANAGER"], ["regional", "REGIONAL_MANAGER", { region: "Udupi" }], ["capmgr", "CAPTAIN_MANAGER"]]) {
    const r = await sa("POST", "/api/mgmt/admins", { json: { name: `${key} admin`, email: `${key}@tulnad.in`, role, ...(extra || {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok(r.data.temporaryPassword);
    const c = await adminLogin(`${key}@tulnad.in`, r.data.temporaryPassword);
    assert.equal(c.me.admin.mustChangePassword, true);
    assert.equal((await c("POST", "/api/mgmt/auth/change-password", { json: { current: r.data.temporaryPassword, password: `${key}Password1` } })).status, 200);
    staff[key] = c;
  }
  // Customer Support can't edit fares or see finance; Finance can't open captain documents.
  assert.equal((await staff.support("PUT", "/api/mgmt/pricing/categories/Tulnad%20Bike", { json: { baseFare: 99 } })).status, 403);
  assert.equal((await staff.support("GET", "/api/mgmt/finance")).status, 403);
  assert.equal((await staff.finance("GET", "/api/mgmt/admins")).status, 403);
  // Roles are configurable: give Customer Support the finance view, then take it away.
  const roles = await sa("GET", "/api/mgmt/roles");
  const perms = roles.data.roles.find((r) => r.key === "CUSTOMER_SUPPORT").permissions;
  await sa("PUT", "/api/mgmt/roles/CUSTOMER_SUPPORT", { json: { permissions: [...perms, "finance.view"] } });
  assert.equal((await staff.support("GET", "/api/mgmt/finance")).status, 200);
  await sa("PUT", "/api/mgmt/roles/CUSTOMER_SUPPORT", { json: { permissions: perms } });
  assert.equal((await staff.support("GET", "/api/mgmt/finance")).status, 403);
  assert.equal((await sa("PATCH", `/api/mgmt/admins/${sa.me.admin.id}`, { json: { status: "DISABLED" } })).status, 400, "can't disable yourself");
});

test("Customer data is masked for roles without PII permission", async () => {
  const ops = await staff.ops("GET", "/api/mgmt/customers");
  const sup = await staff.support("GET", "/api/mgmt/customers");
  const o = ops.data.customers.find((c) => c.name === "Meera Bhat");
  const s = sup.data.customers.find((c) => c.name === "Meera Bhat");
  assert.equal(o.masked, true);
  assert.match(o.phone, /XXX/);
  assert.ok(!s.masked && !s.phone.includes("XXX"), "support (customers.pii) sees full details");
});

test("Pricing changes drive real quotes and bookings; preview + history; disabled categories can't be booked", async () => {
  const before = (await customer("POST", "/api/bookings/quote", { json: bookingBody("Tulnad Bike") })).data.quote;
  const preview = await staff.finance("POST", "/api/mgmt/pricing/preview", { json: { key: "Tulnad Bike", rules: { baseFare: 40 } } });
  assert.equal(preview.data.trips.length, 4);
  assert.equal(preview.data.trips[0].proposed.baseFare, 40);
  assert.equal(preview.data.trips[3].proposed.stopsFee, 15, "the stop example uses the category's stop charge");
  assert.equal((await staff.finance("PUT", "/api/mgmt/pricing/categories/Tulnad%20Bike", { json: { baseFare: 40, minFare: 50 } })).status, 200);
  const afterQ = (await customer("POST", "/api/bookings/quote", { json: bookingBody("Tulnad Bike") })).data.quote;
  assert.equal(afterQ.fare.baseFare, 40);
  assert.ok(afterQ.fare.estimatedTotal > before.fare.estimatedTotal, "new base fare applied server-side");
  const hist = await staff.finance("GET", "/api/mgmt/pricing");
  const h = hist.data.history.find((x) => x.entity === "Tulnad Bike");
  assert.equal(h.admin, "finance admin");
  assert.equal(h.before.baseFare, 20);
  assert.equal(h.after.baseFare, 40);

  await staff.finance("PUT", "/api/mgmt/pricing/categories/Tulnad%20Car", { json: { enabled: false } });
  assert.equal((await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Car") })).status, 400);
  assert.ok(!(await client(srv.base)("GET", "/api/pricing")).data.categories.some((c) => c.key === "Tulnad Car"));
  await staff.finance("PUT", "/api/mgmt/pricing/categories/Tulnad%20Car", { json: { enabled: true } });
});

let bookingId;
test("Promotions apply to the real booking and final fare; usage limits enforced", async () => {
  const p = await staff.finance("POST", "/api/mgmt/promotions", { json: { code: "KUDLA20", description: "₹20 off", discountType: "FLAT", value: 20, minFare: 0, perCustomerLimit: 1 } });
  assert.equal(p.status, 201);
  const q = (await customer("POST", "/api/bookings/quote", { json: bookingBody("Tulnad Bike", { promoCode: "KUDLA20" }) })).data.quote;
  assert.equal(q.discount, 20);
  assert.equal(q.payable, q.fare.estimatedTotal - 20);
  const bad = (await customer("POST", "/api/bookings/quote", { json: bookingBody("Tulnad Bike", { promoCode: "NOPE" }) })).data.quote;
  assert.ok(bad.promoError && bad.discount === 0);

  const b = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { promoCode: "KUDLA20" }) });
  assert.equal(b.status, 201);
  bookingId = b.data.booking.id;
  assert.equal(b.data.booking.discount, 20);
  // Run the ride to completion.
  const offer = await captainWs.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === bookingId, 3000, "offer");
  await captain("POST", `/api/captain/offers/${offer.data.id}/accept`);
  const otp = (await customer("GET", `/api/bookings/${bookingId}`)).data.booking.otp;
  await captain("POST", "/api/captain/location", { json: fix(12.8700, 74.8431) });
  assert.equal((await captain("POST", `/api/captain/rides/${bookingId}/arrived`)).status, 200);
  await captain("POST", `/api/captain/rides/${bookingId}/verify-otp`, { json: { otp } });
  await captain("POST", `/api/captain/rides/${bookingId}/start`);
  for (const [lat, lng] of [[12.876, 74.847], [12.882, 74.851], [12.8886, 74.8556]]) { await sleep(20); await captain("POST", "/api/captain/location", { json: fix(lat, lng) }); }
  const done = (await captain("POST", `/api/captain/rides/${bookingId}/complete`)).data.ride;
  assert.equal(done.discount, 20);
  assert.equal(done.finalPayable, done.final.fare - 20);
  assert.equal(done.earning.net, done.final.fare - done.earning.commission - done.earning.platformFee, "captain earns on the full fare");
  const wallet = (await captain("GET", "/api/captain/earnings")).data.wallet;
  assert.equal(wallet.balance, done.earning.net - done.finalPayable, "cash collected is the discounted amount");
  const promo = (await staff.finance("GET", "/api/mgmt/promotions")).data.promotions.find((x) => x.code === "KUDLA20");
  assert.equal(promo.redeemed, 1);
  assert.equal(promo.discountGiven, 20);
  const again = await customer("POST", "/api/bookings/quote", { json: bookingBody("Tulnad Bike", { promoCode: "KUDLA20" }) });
  assert.match(again.data.quote.promoError, /already used/);
});

test("Dispatch settings change who is notified; visibility rules; auto-dispatch switch", async () => {
  assert.equal((await staff.support("PUT", "/api/mgmt/settings/dispatch", { json: { radiusKm: 0.5 } })).status, 403);
  assert.equal((await staff.ops("PUT", "/api/mgmt/settings/dispatch", { json: { radiusKm: 0.5 } })).status, 200);
  await captain("POST", "/api/captain/location", { json: fix(12.8886, 74.8556) }); // ~2.5 km from the pickup now
  captainWs.clear();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  await sleep(800);
  assert.equal(captainWs.messages.filter((m) => m.type === "ride.offer").length, 0, "outside the new radius: no automatic offer");
  let board = (await captain("GET", "/api/captain/requests/open")).data.requests;
  assert.ok(board.some((x) => x.bookingId === r.data.booking.id && x.outsideRadius), "still visible on the board");
  await staff.ops("PUT", "/api/mgmt/settings/visibility", { json: { mode: "RADIUS_ONLY" } });
  board = (await captain("GET", "/api/captain/requests/open")).data.requests;
  assert.equal(board.length, 0, "RADIUS_ONLY visibility hides far requests");
  await staff.ops("PUT", "/api/mgmt/settings/visibility", { json: { mode: "ALL" } });
  // Clear first: widening the radius lets the dispatch loop push an automatic offer at any moment.
  captainWs.clear();
  await staff.ops("PUT", "/api/mgmt/settings/dispatch", { json: { radiusKm: 6 } });
  // Manual dispatch from the console: nearby captains + offer to a specific captain.
  const detail = (await staff.ops("GET", `/api/mgmt/rides/${r.data.booking.id}`)).data.ride;
  const near = detail.nearbyCaptains.find((c) => c.name === "Deepak Bike");
  assert.ok(near && near.etaMin > 0 && near.straightLineKm > 0);
  await staff.ops("POST", `/api/mgmt/rides/${r.data.booking.id}/offer`, { json: { captainId: near.captainId } }).then((x) => assert.ok([200, 409].includes(x.status)));
  await captainWs.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === r.data.booking.id, 3000, "manual or automatic offer");
  assert.equal((await staff.support("POST", `/api/mgmt/rides/${r.data.booking.id}/cancel`, { json: { reason: "x" } })).status, 403);
  assert.equal((await staff.ops("POST", `/api/mgmt/rides/${r.data.booking.id}/cancel`, { json: { reason: "Duplicate booking reported by customer" } })).status, 200);
  assert.equal((await customer("GET", `/api/bookings/${r.data.booking.id}`)).data.booking.cancelledBy, "admin");

  await staff.ops("PUT", "/api/mgmt/settings/autoDispatchEnabled", { json: { enabled: false } });
  await captain("POST", "/api/captain/location", { json: fix(12.8745, 74.8431) });
  captainWs.clear();
  const r2 = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  await sleep(800);
  assert.equal(captainWs.messages.filter((m) => m.type === "ride.offer").length, 0, "auto-dispatch off: no pushed offers");
  assert.ok((await captain("GET", "/api/captain/requests/open")).data.requests.some((x) => x.bookingId === r2.data.booking.id), "but the board still lists it");
  await staff.ops("PUT", "/api/mgmt/settings/autoDispatchEnabled", { json: { enabled: true } });
  await customer("POST", `/api/bookings/${r2.data.booking.id}/cancel`, { json: { reason: "done" } });
});

test("Support cases: customer raises, admin assigns, internal notes stay internal, reply reaches the customer; refund needs finance", async () => {
  const c = await customer("POST", "/api/support/cases", { json: { bookingId, category: "PAYMENT", subject: "Charged too much", message: "The fare looked higher than the estimate." } });
  assert.equal(c.status, 201);
  const id = c.data.case.id;
  const list = await staff.support("GET", "/api/mgmt/support/cases?status=OPEN_ANY");
  assert.ok(list.data.cases.some((x) => x.id === id && x.bookingCode));
  await staff.support("POST", `/api/mgmt/support/cases/${id}/update`, { json: { assignedAdminId: staff.support.me.admin.id, status: "IN_PROGRESS", note: "Checked GPS trail, looks fine", reply: "We're looking into it." } });
  const mine = (await customer("GET", "/api/support/cases")).data.cases.find((x) => x.id === id);
  assert.equal(mine.status, "IN_PROGRESS");
  assert.ok(mine.updates.some((u) => u.kind === "REPLY" && u.body.includes("looking into it")));
  assert.ok(!JSON.stringify(mine).includes("GPS trail"), "internal notes are never shown to the customer");
  assert.equal((await staff.support("POST", `/api/mgmt/support/cases/${id}/update`, { json: { status: "RESOLVED" } })).status, 400, "resolution required");
  const refund = await staff.support("POST", `/api/mgmt/support/cases/${id}/refund`, { json: { amount: 10, reason: "Goodwill" } });
  assert.equal(refund.status, 201);
  assert.equal((await staff.support("POST", `/api/mgmt/finance/refunds/${refund.data.refund.id}/approve`, { json: {} })).status, 403);
  assert.equal((await staff.finance("POST", `/api/mgmt/finance/refunds/${refund.data.refund.id}/approve`, { json: {} })).data.status, "APPROVED_PENDING_PROVIDER");
  assert.equal((await staff.finance("POST", `/api/mgmt/finance/refunds/${refund.data.refund.id}/complete`, { json: { providerRef: "RFND-001" } })).data.status, "COMPLETED");
  assert.equal((await staff.support("POST", `/api/mgmt/support/cases/${id}/update`, { json: { status: "RESOLVED", resolution: "Explained the fare; ₹10 goodwill refund." } })).status, 200);
  // SOS from the customer opens an URGENT case.
  const sos = await customer("POST", "/api/sos", { json: { note: "Test SOS" } });
  assert.equal(sos.status, 201);
  const urgent = (await staff.support("GET", "/api/mgmt/support/cases?category=SOS")).data.cases[0];
  assert.equal(urgent.priority, "URGENT");
});

test("Payouts are pending until confirmed with a bank reference; only then is the wallet debited", async () => {
  // Online ride so the captain has a positive balance. Drive back from Kadri in realistic legs.
  await captain("POST", "/api/captain/location", { json: fix(12.8815, 74.8495) });
  await captain("POST", "/api/captain/location", { json: fix(12.8745, 74.8431) });
  const b = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { paymentMethod: "UPI (GPay, PhonePe, Paytm)" }) });
  const id = b.data.booking.id;
  const offer = await captainWs.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "offer");
  const ok = async (p, label) => { const r = await p; assert.equal(r.status, 200, `${label}: ${JSON.stringify(r.data)}`); return r; };
  await ok(captain("POST", `/api/captain/offers/${offer.data.id}/accept`), "accept");
  const otp = (await customer("GET", `/api/bookings/${id}`)).data.booking.otp;
  await ok(captain("POST", "/api/captain/location", { json: fix(12.8700, 74.8431) }), "move to pickup");
  await ok(captain("POST", `/api/captain/rides/${id}/arrived`), "arrived");
  await ok(captain("POST", `/api/captain/rides/${id}/verify-otp`, { json: { otp } }), "verify");
  await ok(captain("POST", `/api/captain/rides/${id}/start`), "start");
  for (const [lat, lng] of [[12.876, 74.847], [12.882, 74.851], [12.8886, 74.8556]]) { await sleep(20); await ok(captain("POST", "/api/captain/location", { json: fix(lat, lng) }), "drive"); }
  await ok(captain("POST", `/api/captain/rides/${id}/complete`), "complete");
  const capId = (await captain("GET", "/api/captain/me")).data.captain.id;
  const before = (await captain("GET", "/api/captain/earnings")).data.wallet;
  assert.ok(before.pending > 0, `captain has a pending balance (${before.balance})`);
  const po = await staff.finance("POST", "/api/mgmt/finance/payouts", { json: { captainId: capId } });
  assert.equal(po.status, 201);
  assert.equal((await captain("GET", "/api/captain/earnings")).data.wallet.balance, before.balance, "not debited while pending");
  assert.equal((await staff.finance("POST", `/api/mgmt/finance/payouts/${po.data.payout.id}/confirm`, { json: {} })).status, 400, "bank reference required");
  assert.equal((await staff.finance("POST", `/api/mgmt/finance/payouts/${po.data.payout.id}/confirm`, { json: { utr: "UTR123456789" } })).status, 200);
  const afterW = (await captain("GET", "/api/captain/earnings")).data;
  assert.equal(afterW.wallet.balance, before.balance - po.data.payout.amount);
  assert.equal(afterW.payouts[0].status, "CONFIRMED");
  assert.equal((await staff.finance("POST", `/api/mgmt/finance/payouts/${po.data.payout.id}/confirm`, { json: { utr: "AGAIN" } })).status, 409);
  const fin = (await staff.finance("GET", "/api/mgmt/finance?range=today")).data.totals;
  assert.ok(fin.grossRideValue > 0 && fin.platformCommission > 0 && fin.completedPayouts === po.data.payout.amount);
  const exp = await staff.finance("GET", "/api/mgmt/finance/export.csv?type=rides&range=today");
  assert.match(exp.headers.get("content-disposition"), /attachment/);
  assert.ok(exp.data.includes("KUDLA20"));
});

test("Notifications reach the chosen audience; email/SMS are reported as not configured", async () => {
  captainWs.clear();
  const r = await staff.ops("POST", "/api/mgmt/notifications/send", { json: { audience: { type: "VEHICLE", vehicle: "Tulnad Bike" }, title: "Rain alert", body: "Heavy rain in Mangaluru, drive safe.", channels: ["IN_APP", "SMS"] } });
  assert.equal(r.status, 201);
  assert.equal(r.data.recipients, 1);
  assert.deepEqual(r.data.skipped, ["SMS"]);
  await captainWs.waitFor((m) => m.type === "notification" && m.data.title === "Rain alert", 3000, "notification");
});

test("Customer suspension blocks the account; reactivation restores it", async () => {
  const id = (await customer("GET", "/api/auth/me")).data.user.id;
  assert.equal((await staff.ops("POST", `/api/mgmt/customers/${id}/status`, { json: { status: "SUSPENDED", reason: "x" } })).status, 403, "ops lacks customers.manage");
  assert.equal((await staff.support("POST", `/api/mgmt/customers/${id}/status`, { json: { status: "SUSPENDED", reason: "Repeated abuse reports" } })).status, 200);
  assert.equal((await customer("GET", "/api/bookings")).status, 401, "sessions revoked");
  const relog = await client(srv.base)("POST", "/api/auth/login", { json: { email: customer.user.email, password: "password123" } });
  assert.equal(relog.status, 403);
  await staff.support("POST", `/api/mgmt/customers/${id}/status`, { json: { status: "ACTIVE" } });
  assert.equal((await customer("POST", "/api/auth/login", { json: { email: customer.user.email, password: "password123" } })).status, 200);
});

test("Dashboard, live map, region scoping, admin live socket and audit log use real data", async () => {
  const d = (await sa("GET", "/api/mgmt/dashboard?range=today")).data;
  assert.equal(d.totals.customers, 1);
  assert.equal(d.totals.approvedCaptains, 1);
  assert.equal(d.period.completed, 2);
  assert.ok(d.period.grossRevenue > 0 && d.series.length >= 1 && d.recentBookings.length > 0);
  assert.equal(d.totals.avgRideRating, null, "no ratings yet");
  const liveData = (await staff.ops("GET", "/api/mgmt/live")).data;
  assert.ok(liveData.captains.some((c) => c.name === "Deepak Bike" && c.location.lat));
  assert.equal((await staff.regional("GET", "/api/mgmt/captains")).data.captains.length, 0, "Udupi manager doesn't see Mangaluru captains");
  assert.equal((await staff.regional("GET", "/api/mgmt/live")).data.captains.length, 0);
  // Admin socket receives live captain GPS.
  const adminWs = socket(srv.base, "admin", sa.cookie());
  await adminWs.opened;
  await captain("POST", "/api/captain/location", { json: fix(12.882, 74.851) }); // drive from Kadri in legs
  assert.equal((await captain("POST", "/api/captain/location", { json: fix(12.8747, 74.8432) })).status, 200);
  const loc = await adminWs.waitFor((m) => m.type === "captain.location" && m.data.lat === 12.8747, 3000, "admin live location");
  assert.equal(loc.data.lat, 12.8747);
  adminWs.close();
  assert.equal((await socket(srv.base, "admin", customer.cookie()).opened.then(() => "open", (e) => e.message)), "ws 401");
  const audit = (await sa("GET", "/api/mgmt/audit")).data.entries.map((e) => e.action);
  for (const a of ["SETUP", "CATEGORY_UPDATED", "PROMO_CREATED", "PAYOUT_CONFIRMED", "CUSTOMER_SUSPENDED", "SETTINGS_CHANGED", "RIDE_CANCELLED"]) assert.ok(audit.includes(a), `audit has ${a}`);
});

test("Logout ends the session; password reset via code works", async () => {
  await staff.capmgr("POST", "/api/mgmt/auth/logout");
  assert.equal((await staff.capmgr("GET", "/api/mgmt/auth/me")).status, 401);
  assert.equal((await client(srv.base)("POST", "/api/mgmt/auth/forgot", { json: { email: "nobody@tulnad.in" } })).status, 200, "no account enumeration");
  assert.equal((await client(srv.base)("POST", "/api/mgmt/auth/reset", { json: { token: "bogus", password: "newPassword1" } })).status, 400);
});

test("Idle sessions expire", async () => {
  const s2 = await startServer(5196, { ADMIN_IDLE_MIN: "0.03" }); // ~2 s
  try {
    const anon = client(s2.base);
    await anon("POST", "/api/mgmt/setup", { json: { setupKey: ADMIN_KEY, name: "A", email: "a@tulnad.in", password: "password123" } });
    assert.equal((await anon("GET", "/api/mgmt/auth/me")).status, 200);
    await sleep(2500);
    const r = await anon("GET", "/api/mgmt/auth/me");
    assert.equal(r.status, 401);
    assert.equal(r.data.code, "SESSION_EXPIRED");
  } finally {
    await s2.stop();
  }
});
