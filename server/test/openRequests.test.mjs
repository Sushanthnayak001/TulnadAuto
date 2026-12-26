// Open-requests board: the matching radius decides who is *notified*, never who may accept.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, registerCustomer, registerCaptain, approve, socket, fix, sleep, bookingBody } from "./helpers.mjs";

let srv;
let customer;
const cap = {};
const ws = {};
// Pickup is Hampankatta (12.8698, 74.8430). Radius is 2 km in this file.
const SPOT = {
  far: [12.9150, 74.8430], // ~5 km away: outside the radius
  near: [12.8750, 74.8430], // ~0.6 km
  farAuto: [12.9150, 74.8440], // Auto captain, also far
};
const refresh = () => Promise.all(Object.entries(cap).map(([k, c]) => c("POST", "/api/captain/location", { json: fix(...SPOT[k]) })));

before(async () => {
  srv = await startServer(5193, { DISPATCH_RADIUS_KM: "2", OFFER_TIMEOUT_SEC: "30", SEARCH_TIMEOUT_SEC: "120", LOCATION_FRESH_SEC: "60" });
  cap.far = await registerCaptain(srv.base, { name: "Far Bike" });
  cap.near = await registerCaptain(srv.base, { name: "Near Bike" });
  cap.farAuto = await registerCaptain(srv.base, { name: "Far Auto", category: "Tulnad Auto" });
  for (const [k, c] of Object.entries(cap)) {
    await approve(srv.base, c);
    ws[k] = socket(srv.base, "captain", c.cookie());
    await ws[k].opened;
  }
  // Only the far captains are online at first.
  for (const k of ["far", "farAuto"]) assert.equal((await cap[k]("POST", "/api/captain/availability", { json: { online: true, location: fix(...SPOT[k]) } })).status, 200);
  customer = await registerCustomer(srv.base);
});
after(async () => {
  Object.values(ws).forEach((s) => s.close());
  await srv.stop();
});

let bookingId;
test("Outside the radius: no automatic notification, but the request is visible with distance, ETA, trip and earnings", async () => {
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  bookingId = r.data.booking.id;
  await ws.far.waitFor((m) => m.type === "requests.changed" && m.data.vehicle === "Tulnad Bike", 3000, "pool-changed signal");
  await sleep(600);
  assert.equal(ws.far.messages.filter((m) => m.type === "ride.offer").length, 0, "far captain is NOT auto-notified");

  const list = await cap.far("GET", "/api/captain/requests/open");
  assert.equal(list.status, 200);
  const req = list.data.requests.find((x) => x.bookingId === bookingId);
  assert.ok(req, "far captain can still see the open request");
  assert.equal(req.outsideRadius, true);
  assert.equal(list.data.radiusKm, 2);
  assert.ok(req.straightLineKm > 4 && req.straightLineKm < 6, `distance ${req.straightLineKm}`);
  assert.ok(req.distanceToPickupKm > req.straightLineKm && req.etaToPickupMin > 0, "road distance + ETA");
  assert.ok(req.tripDistanceKm > 0 && req.tripDurationMin > 0 && req.estEarning > 0 && req.estEarning < req.estFare);
  assert.equal(req.customer, undefined, "no customer identity before acceptance");

  const autoList = await cap.farAuto("GET", "/api/captain/requests/open");
  assert.equal(autoList.data.requests.length, 0, "Auto captain doesn't see Bike requests");
});

test("Wrong vehicle category still can't accept, even by calling the API directly", async () => {
  const r = await cap.farAuto("POST", `/api/captain/requests/${bookingId}/accept`);
  assert.equal(r.status, 403);
});

test("Offline / unapproved captains can't browse or claim", async () => {
  assert.equal((await cap.near("GET", "/api/captain/requests/open")).status, 409, "offline captain");
  assert.equal((await cap.near("POST", `/api/captain/requests/${bookingId}/accept`)).status, 409, "offline captain can't claim");
  const pending = await registerCaptain(srv.base, { name: "Pending" });
  assert.equal((await pending("GET", "/api/captain/requests/open")).status, 403);
  assert.equal((await pending("POST", `/api/captain/requests/${bookingId}/accept`)).status, 403);
});

test("Far captain voluntarily accepts: atomic assignment, customer told immediately", async () => {
  const customerWs = socket(srv.base, "customer", customer.cookie());
  await customerWs.opened;
  const r = await cap.far("POST", `/api/captain/requests/${bookingId}/accept`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ride.status, "ACCEPTED");
  assert.equal(r.data.ride.customer.name, "Test Customer", "customer details only after assignment");
  const upd = await customerWs.waitFor((m) => m.type === "booking.updated" && m.data.id === bookingId && m.data.status === "ACCEPTED", 3000, "customer update");
  assert.equal(upd.data.captain.name, "Far Bike");
  assert.ok(upd.data.timeline.some((e) => e.status === "ACCEPTED"));
  customerWs.close();
  // Already taken → others get a clear 409, and it disappears from the board.
  assert.equal((await cap.far("POST", `/api/captain/requests/${bookingId}/accept`)).status, 409, "already has an active ride / taken");
  await customer("POST", `/api/bookings/${bookingId}/cancel`, { json: { reason: "done" } });
});

test("Near captain gets the automatic offer; a far captain claiming at the same moment races fairly (exactly one wins)", async () => {
  assert.equal((await cap.near("POST", "/api/captain/availability", { json: { online: true, location: fix(...SPOT.near) } })).status, 200);
  await refresh();
  ws.near.clear();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  const id = r.data.booking.id;
  const offer = await ws.near.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "auto offer to near captain");
  const [a, b] = await Promise.all([
    cap.near("POST", `/api/captain/offers/${offer.data.id}/accept`),
    cap.far("POST", `/api/captain/requests/${id}/accept`),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409], `got ${a.status} / ${b.status}`);
  const booking = (await customer("GET", `/api/bookings/${id}`)).data.booking;
  assert.equal(booking.captain.name, a.status === 200 ? "Near Bike" : "Far Bike");
  if (b.status === 200) await ws.near.waitFor((m) => m.type === "ride.offer.closed" && m.data.bookingId === id && m.data.reason === "TAKEN", 3000, "near captain's offer withdrawn");
  await customer("POST", `/api/bookings/${id}/cancel`, { json: { reason: "done" } });
});

test("A captain with an active ride can't claim another; a captain who cancelled a ride can't reclaim it", async () => {
  await refresh();
  const r1 = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  const id = r1.data.booking.id;
  const offer = await ws.near.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "offer");
  assert.equal((await cap.near("POST", `/api/captain/offers/${offer.data.id}/accept`)).status, 200);
  // Second customer books; the busy near captain can't take it.
  const other = await registerCustomer(srv.base, "Second Customer");
  const r2 = await other("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  assert.equal((await cap.near("POST", `/api/captain/requests/${r2.data.booking.id}/accept`)).status, 409, "busy captain");
  // Near captain cancels the first ride → back in the pool, but not for them.
  assert.equal((await cap.near("POST", `/api/captain/rides/${id}/cancel`, { json: { reason: "Vehicle problem" } })).status, 200);
  const seen = await cap.near("GET", "/api/captain/requests/open");
  assert.ok(!seen.data.requests.some((x) => x.bookingId === id), "cancelled ride hidden from that captain");
  assert.equal((await cap.near("POST", `/api/captain/requests/${id}/accept`)).status, 409, "can't reclaim a ride you cancelled");
  const farSees = await cap.far("GET", "/api/captain/requests/open");
  assert.ok(farSees.data.requests.some((x) => x.bookingId === id), "it's back on the board for others");
  // Claiming a board ride releases any automatic offer that captain was holding.
  assert.equal((await cap.far("POST", `/api/captain/requests/${id}/accept`)).status, 200);
  await customer("POST", `/api/bookings/${id}/cancel`, { json: { reason: "done" } });
  await other("POST", `/api/bookings/${r2.data.booking.id}/cancel`, { json: { reason: "done" } });
});
