// Locations and fares: any valid point can be quoted, service coverage is reported (not silently rejected),
// stops carry coordinates, distances come from the customer's route when plausible, fares are itemised and
// always computed on the server from Management's pricing. Also: customer password reset/change and SOS contacts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, client, registerCustomer, registerCaptain, approve, socket, fix, bookingBody, ADMIN_KEY, PLACES } from "./helpers.mjs";

let srv;
let customer;
let sa;
const BENGALURU_A = { address: "MG Road, Bengaluru", lat: 12.9756, lng: 77.6066 };
const BENGALURU_B = { address: "Indiranagar, Bengaluru", lat: 12.9784, lng: 77.6408 };
const STOP_1 = { address: "Kankanady, Mangaluru", lat: 12.8686, lng: 74.8621 };
const STOP_2 = { address: "Bejai, Mangaluru", lat: 12.8857, lng: 74.8465 };

before(async () => {
  srv = await startServer(5185, { OFFER_TIMEOUT_SEC: "30", SEARCH_TIMEOUT_SEC: "300", LOCATION_FRESH_SEC: "120" });
  customer = await registerCustomer(srv.base, "Location Customer");
  const anon = client(srv.base);
  assert.equal((await anon("POST", "/api/mgmt/setup", { json: { setupKey: ADMIN_KEY, name: "Loc Admin", email: "loc@tulnad.in", password: "locPassword1" } })).status, 201);
  sa = client(srv.base);
  assert.equal((await sa("POST", "/api/mgmt/auth/login", { json: { email: "loc@tulnad.in", password: "locPassword1" } })).status, 200);
});
after(async () => {
  await srv.stop();
});

const quote = async (extra) => customer("POST", "/api/bookings/quote", { json: bookingBody("Tulnad Car", extra) });

test("Any valid location can be quoted; outside the service area the quote explains it and booking is refused", async () => {
  const q = await quote({ pickup: BENGALURU_A, destination: BENGALURU_B });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.equal(q.data.quote.serviceable, false);
  assert.match(q.data.quote.coverageMessage, /Pickup is outside the TULNAD service areas/);
  assert.ok(q.data.quote.fare.estimatedTotal > 0, "the customer still sees the price for the trip they chose");
  const b = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Car", { pickup: BENGALURU_A, destination: BENGALURU_B }) });
  assert.equal(b.status, 400);
  assert.match(b.data.error, /outside the TULNAD service areas/);
  const inside = await quote();
  assert.equal(inside.data.quote.serviceable, true);
  assert.equal(inside.data.quote.coverageMessage, null);
  // Missing or invalid coordinates are still refused.
  assert.equal((await quote({ pickup: { address: "Somewhere" } })).status, 400);
  assert.equal((await quote({ pickup: { address: "Bad", lat: 200, lng: 74 } })).status, 400);
});

test("Route distance is used when plausible for the exact points; otherwise a labelled estimate", async () => {
  const route = await quote({ routeDistanceKm: 4.2, routeDurationMin: 14 });
  assert.equal(route.data.quote.distanceSource, "route");
  assert.equal(route.data.quote.distanceKm, 4.2);
  assert.equal(route.data.quote.durationMin, 14);
  const tooShort = await quote({ routeDistanceKm: 0.5, routeDurationMin: 2 });
  assert.equal(tooShort.data.quote.distanceSource, "estimate", "a route shorter than the straight line is not believed");
  const none = await quote({});
  assert.equal(none.data.quote.distanceSource, "estimate");
  assert.equal(none.data.quote.fare.distanceSource, "estimate");
});

test("Stops need coordinates, are priced with the category's stop charge and lengthen the plausible route", async () => {
  const text = await quote({ stops: ["Kankanady"] });
  assert.equal(text.status, 400);
  assert.match(text.data.error, /Choose stop 1/);
  assert.equal((await quote({ stops: [STOP_1, STOP_2, STOP_1] })).status, 400, "at most 2 stops");
  const two = await quote({ stops: [STOP_1, STOP_2], routeDistanceKm: 7.5, routeDurationMin: 26 });
  assert.equal(two.status, 200, JSON.stringify(two.data));
  assert.equal(two.data.quote.fare.stopsFee, 30, "2 stops × ₹15 default");
  assert.equal(two.data.quote.distanceSource, "route");
  // Management changes the Car stop charge: the next quote uses it.
  assert.equal((await sa("PUT", "/api/mgmt/pricing/categories/Tulnad%20Car", { json: { stopFee: 25 } })).status, 200);
  const after = await quote({ stops: [STOP_1, STOP_2], routeDistanceKm: 7.5, routeDurationMin: 26 });
  assert.equal(after.data.quote.fare.stopsFee, 50);
  assert.equal(after.data.quote.fare.stopFeeEach, 25);
  assert.equal((await client(srv.base)("GET", "/api/pricing")).data.categories.find((c) => c.key === "Tulnad Car").stopFee, 25);
});

test("Surcharges are itemised from Management's night/peak rules; fares sent by the browser are ignored", async () => {
  const base = (await quote({ routeDistanceKm: 4.2, routeDurationMin: 14 })).data.quote.fare;
  assert.deepEqual(base.surcharges, []);
  assert.equal((await sa("PUT", "/api/mgmt/pricing/categories/Tulnad%20Car", { json: { peakWindows: [{ start: "00:00", end: "23:59", multiplier: 1.5 }] } })).status, 200);
  const peak = (await quote({ routeDistanceKm: 4.2, routeDurationMin: 14, fare: 1, estimatedTotal: 1, discount: 999 })).data.quote;
  assert.equal(peak.fare.surcharges.length, 1);
  assert.match(peak.fare.surcharges[0].label, /Peak hours/);
  assert.equal(peak.fare.surcharges[0].multiplier, 1.5);
  assert.equal(peak.fare.surcharge, Math.round((base.baseFare + base.distanceCharge + base.timeCharge) * 0.5));
  assert.ok(peak.fare.estimatedTotal > base.estimatedTotal);
  assert.equal(peak.discount, 0, "a discount sent by the browser is ignored");
  // The booking stores exactly the server's quote.
  const b = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Car", { routeDistanceKm: 4.2, routeDurationMin: 14, estFare: 1 }) });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  assert.equal(b.data.booking.estimate.fare, peak.fare.estimatedTotal);
  assert.equal((await customer("POST", `/api/bookings/${b.data.booking.id}/cancel`, { json: { reason: "Changed plans" } })).status, 200);
  await sa("PUT", "/api/mgmt/pricing/categories/Tulnad%20Car", { json: { peakWindows: [] } });
});

test("Platform fee is a Management setting: validated, recorded in history and used by every new quote", async () => {
  const before = (await quote({ routeDistanceKm: 4.2, routeDurationMin: 14 })).data.quote;
  assert.equal(before.fare.platformFee, 5);
  assert.equal((await sa("PUT", "/api/mgmt/pricing/platform-fee", { json: { platformFee: 500 } })).status, 400);
  const set = await sa("PUT", "/api/mgmt/pricing/platform-fee", { json: { platformFee: 8 } });
  assert.equal(set.status, 200);
  assert.equal(set.data.platformFee, 8);
  const after = (await quote({ routeDistanceKm: 4.2, routeDurationMin: 14 })).data.quote;
  assert.equal(after.fare.platformFee, 8);
  assert.equal(after.fare.estimatedTotal, before.fare.estimatedTotal + 3);
  assert.equal((await customer("GET", "/api/pricing")).data.platformFee, 8);
  const pricing = (await sa("GET", "/api/mgmt/pricing")).data;
  assert.equal(pricing.platformFee, 8);
  assert.deepEqual(pricing.history[0].after, { platformFee: 8 });
  assert.equal((await sa("PUT", "/api/mgmt/pricing/platform-fee", { json: { platformFee: 5 } })).status, 200);
});

test("Captains see stop addresses and their coordinates on the request", async () => {
  const captain = await registerCaptain(srv.base, { name: "Stop Captain", category: "Tulnad Car" });
  await approve(srv.base, captain);
  assert.equal((await captain("POST", "/api/captain/availability", { json: { online: true, location: fix(12.8743, 74.843) } })).status, 200);
  const etas = (await customer("GET", `/api/captains/eta?lat=${PLACES.hampankatta.lat}&lng=${PLACES.hampankatta.lng}`)).data.etas;
  assert.ok(etas["Tulnad Car"] >= 1, "an online Car captain nearby gives a pickup estimate");
  assert.equal(etas["Tulnad Bike"], null, "no Bike captain online");
  assert.equal((await client(srv.base)("GET", "/api/captains/eta?lat=12.87&lng=74.84")).status, 401);
  const ws = socket(srv.base, "captain", captain.cookie());
  await ws.opened;
  const b = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Car", { stops: [STOP_1], routeDistanceKm: 5, routeDurationMin: 18 }) });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  const offer = await ws.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === b.data.booking.id, 4000, "offer");
  assert.deepEqual(offer.data.stops, [STOP_1.address]);
  assert.deepEqual(offer.data.stopPoints, [STOP_1]);
  ws.close();
  await customer("POST", `/api/bookings/${b.data.booking.id}/cancel`, { json: { reason: "Changed plans" } });
});

test("Customer password: change with the current password, reset with a one-time code", async () => {
  const c = await registerCustomer(srv.base, "Password Customer");
  const me = (await c("GET", "/api/auth/me")).data.user;
  assert.equal((await c("POST", "/api/me/password", { json: { current: "wrong-one", password: "newPassword1" } })).status, 400);
  assert.equal((await c("POST", "/api/me/password", { json: { current: "password123", password: "newPassword1" } })).status, 200);
  assert.equal((await c("GET", "/api/auth/me")).status, 200, "this device stays signed in");
  const fresh = client(srv.base);
  assert.equal((await fresh("POST", "/api/auth/login", { json: { email: me.email, password: "password123" } })).status, 401);
  assert.equal((await fresh("POST", "/api/auth/login", { json: { email: me.email, password: "newPassword1" } })).status, 200);
  const mobile = me.mobile.replace(/\D/g, "").slice(-10);
  const sent = await client(srv.base)("POST", "/api/auth/password/forgot", { json: { mobile } });
  assert.equal(sent.status, 200);
  assert.match(sent.data.demoCode, /^\d{6}$/);
  assert.equal((await client(srv.base)("POST", "/api/auth/password/reset", { json: { mobile, code: "000000", password: "resetPassword1" } })).status, 400);
  const sent2 = await client(srv.base)("POST", "/api/auth/password/forgot", { json: { mobile } });
  assert.equal((await client(srv.base)("POST", "/api/auth/password/reset", { json: { mobile, code: sent2.data.demoCode, password: "resetPassword1" } })).status, 200);
  assert.equal((await fresh("GET", "/api/auth/me")).status, 401, "a reset signs out every device");
  assert.equal((await client(srv.base)("POST", "/api/auth/login", { json: { email: me.email, password: "resetPassword1" } })).status, 200);
});

test("Emergency contacts are saved to the account and attached to SOS cases for the safety team", async () => {
  assert.equal((await customer("PUT", "/api/me/preferences", { json: { emergencyContacts: [{ name: "Asha", mobile: "9876500001" }, { name: "", mobile: "1" }] } })).status, 400);
  const ok = await customer("PUT", "/api/me/preferences", { json: { emergencyContacts: [{ name: "Asha", mobile: "9876500001" }] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await customer("GET", "/api/me/preferences")).data.preferences.emergencyContacts[0].name, "Asha");
  const sos = await customer("POST", "/api/sos", { json: { note: "Help", lat: PLACES.kadri.lat, lng: PLACES.kadri.lng } });
  assert.equal(sos.status, 201);
  const cases = (await sa("GET", "/api/mgmt/support/cases?category=SOS")).data.cases;
  const detail = await sa("GET", `/api/mgmt/support/cases/${cases[0].id}`);
  assert.match(JSON.stringify(detail.data), /Asha/);
});
