// End-to-end ride system tests against the real server (sequential dispatch).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  startServer, registerCustomer, registerCaptain, approve, admin, socket, fix, sleep, bookingBody, PLACES,
} from "./helpers.mjs";

let srv;
const C = {}; // captains
let customer;
let customerWs;
const wsOf = {};

// Captains placed around the pickup at Hampankatta (12.8698, 74.8430).
const SPOTS = {
  bikeNear: [12.8743, 74.843], // ~0.5 km
  bikeMid: [12.8833, 74.843], // ~1.5 km
  autoNearest: [12.8725, 74.843], // ~0.3 km but an Auto
  bikeFar: [13.05, 74.84], // ~20 km, outside the 6 km radius
};
const where = {};
async function refreshAll() {
  for (const [k, c] of Object.entries(C)) {
    const [lat, lng] = where[k];
    await c("POST", "/api/captain/location", { json: fix(lat, lng) });
  }
}
async function moveTo(k, lat, lng) {
  where[k] = [lat, lng];
  const r = await C[k]("POST", "/api/captain/location", { json: fix(lat, lng) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}

before(async () => {
  srv = await startServer(5191, { OFFER_TIMEOUT_SEC: "2", SEARCH_TIMEOUT_SEC: "5", LOCATION_FRESH_SEC: "60", FREE_CANCEL_SEC: "120" });
});
after(async () => {
  for (const s of Object.values(wsOf)) s.close();
  customerWs?.close();
  await srv.stop();
});

test("Scenario 1: captain registers with mobile OTP and submits documents", async () => {
  // Registration needs a valid OTP for the mobile number.
  const { client } = await import("./helpers.mjs");
  const c = client(srv.base);
  const bad = await c("POST", "/api/captain/register", { json: { name: "X", mobile: "9000011111", email: "x@example.com", password: "password123", address: "A", city: "Mangaluru", language: "Tulu", otp: "000000" } });
  assert.equal(bad.status, 400, "no OTP issued → rejected");

  const draft = await registerCaptain(srv.base, { name: "Draft Captain", submit: false });
  const early = await draft("POST", "/api/captain/availability", { json: { online: true, location: fix(...SPOTS.bikeNear) } });
  assert.equal(early.status, 403, "unsubmitted captain can't go online");

  C.bikeNear = await registerCaptain(srv.base, { name: "Ravi Bike" });
  assert.equal(C.bikeNear.captain.status, "PENDING_VERIFICATION");
  assert.deepEqual(C.bikeNear.captain.missing, []);
  const pending = await C.bikeNear("POST", "/api/captain/availability", { json: { online: true, location: fix(...SPOTS.bikeNear) } });
  assert.equal(pending.status, 403, "pending captain can't go online");
  const notes = await C.bikeNear("GET", "/api/captain/notifications");
  assert.ok(notes.data.notifications.some((n) => n.body.includes("Welcome to TULNAD Captain")));
});

test("Scenario 2: management approves captains (and can't approve incomplete ones)", async () => {
  const incomplete = await registerCaptain(srv.base, { name: "Incomplete", submit: false, docs: false });
  const me = await incomplete("GET", "/api/captain/me");
  const tiny = await incomplete("PUT", "/api/captain/documents/INSURANCE", { type: "application/pdf", body: Buffer.from("x".repeat(10)) });
  assert.equal(tiny.status, 400, "damaged/tiny files are rejected");
  const fakePdf = await incomplete("PUT", "/api/captain/documents/INSURANCE", { type: "application/pdf", body: Buffer.alloc(200, 0x41) });
  assert.equal(fakePdf.status, 415, "file contents must really be a PDF/image");
  const submit = await incomplete("POST", "/api/captain/application/submit");
  assert.equal(submit.status, 400, "can't submit with missing documents");
  assert.ok(submit.data.missing.includes("DRIVING_LICENCE"));
  const r = await admin(srv.base)("POST", `/api/admin/captains/${me.data.captain.id}/status`, { json: { status: "APPROVED" } });
  assert.equal(r.status, 400, "management can't approve an incomplete, unsubmitted application");
  assert.equal((await admin(srv.base)("GET", "/api/admin/overview", { headers: { "X-Admin-Key": "wrong" } })).status, 401);

  C.bikeMid = await registerCaptain(srv.base, { name: "Suresh Bike" });
  C.autoNearest = await registerCaptain(srv.base, { name: "Anil Auto", category: "Tulnad Auto" });
  C.bikeFar = await registerCaptain(srv.base, { name: "Far Bike" });
  for (const k of Object.keys(C)) assert.equal((await approve(srv.base, C[k])).status, "APPROVED");
});

test("Scenario 3: captains log in and go online with real GPS fixes", async () => {
  for (const [k, c] of Object.entries(C)) {
    // fresh login via email + password (role-separated cookie)
    const relog = await c("POST", "/api/captain/login", { json: { email: c.email, password: "password123", remember: true } });
    assert.equal(relog.status, 200);
    const noGps = await c("POST", "/api/captain/availability", { json: { online: true } });
    assert.equal(noGps.status, 400, "going online requires a GPS fix");
    where[k] = SPOTS[k];
    const r = await c("POST", "/api/captain/availability", { json: { online: true, location: fix(...SPOTS[k]) } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.presence.online, true);
    wsOf[k] = socket(srv.base, "captain", c.cookie());
    await wsOf[k].opened;
  }
  assert.equal((await C.bikeNear("GET", "/api/captain/me")).data.captain.status, "ACTIVE", "first time online → ACTIVE");
  customer = await registerCustomer(srv.base, "Priya Shetty");
  customerWs = socket(srv.base, "customer", customer.cookie());
  await customerWs.opened;
});

test("Roles are separated: customers can't use captain APIs and vice versa", async () => {
  assert.equal((await customer("GET", "/api/captain/me")).status, 401);
  assert.equal((await C.bikeNear("GET", "/api/bookings")).status, 401);
  const anon = socket(srv.base, "captain", customer.cookie());
  await assert.rejects(anon.opened, /401/);
});

test("Rejection + timeout + wrong category + radius: offer goes only to eligible Bike captains, nearest first", async () => {
  await refreshAll();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const bookingId = r.data.booking.id;

  // Nearest eligible Bike captain gets it first (the Auto captain is closer but the wrong category).
  const offer1 = await wsOf.bikeNear.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === bookingId, 3000, "offer to nearest bike");
  assert.equal(offer1.data.vehicle, "Tulnad Bike");
  assert.ok(offer1.data.distanceToPickupKm < 1);
  assert.equal(offer1.data.customer, undefined, "no customer identity before acceptance");
  assert.ok(!JSON.stringify(offer1.data).includes(customer.user.mobile.replace(/\D/g, "").slice(-10)), "no phone before acceptance");
  assert.equal(wsOf.bikeMid.messages.filter((m) => m.type === "ride.offer").length, 0, "sequential: one captain at a time");

  // Captain rejects → next nearest Bike captain.
  assert.equal((await C.bikeNear("POST", `/api/captain/offers/${offer1.data.id}/reject`, { json: { reason: "Too far" } })).status, 200);
  const offer2 = await wsOf.bikeMid.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === bookingId, 3000, "offer to second bike");

  // Second captain ignores it → expires → nobody else eligible → booking cancelled by system after the search timeout.
  await wsOf.bikeMid.waitFor((m) => m.type === "ride.offer.closed" && m.data.offerId === offer2.data.id && m.data.reason === "EXPIRED", 4000, "offer expiry");
  const lateAccept = await C.bikeMid("POST", `/api/captain/offers/${offer2.data.id}/accept`);
  assert.equal(lateAccept.status, 409, "expired offer can't be accepted");
  const cancelled = await customerWs.waitFor((m) => m.type === "booking.updated" && m.data.id === bookingId && m.data.status === "CANCELLED", 8000, "system cancel");
  assert.equal(cancelled.data.cancelledBy, "system");

  for (const k of ["autoNearest", "bikeFar"]) {
    assert.equal(wsOf[k].messages.filter((m) => m.type === "ride.offer").length, 0, `${k} must never receive this Bike request`);
  }
});

test("Duplicate requests: same request key returns the same booking; a second open booking is refused", async () => {
  await refreshAll();
  const key = `req-${Date.now()}`;
  const a = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Auto", { requestKey: key }) });
  assert.equal(a.status, 201);
  const b = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Auto", { requestKey: key }) });
  assert.equal(b.status, 200);
  assert.equal(b.data.duplicate, true);
  assert.equal(b.data.booking.id, a.data.booking.id);
  const c = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  assert.equal(c.status, 409);
  // Auto captain got the Auto booking; clean it up with a customer cancellation (free, before acceptance).
  await wsOf.autoNearest.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === a.data.booking.id, 3000, "auto offer");
  const cancel = await customer("POST", `/api/bookings/${a.data.booking.id}/cancel`, { json: { reason: "Booked by mistake" } });
  assert.equal(cancel.data.booking.status, "CANCELLED");
  assert.equal(cancel.data.booking.cancelFee, 0);
  await wsOf.autoNearest.waitFor((m) => m.type === "ride.offer.closed" && m.data.bookingId === a.data.booking.id && m.data.reason === "CANCELLED", 3000, "offer withdrawn on cancel");
});

test("Invalid bookings are refused by the server", async () => {
  const outside = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { pickup: { address: "Bengaluru", lat: 12.97, lng: 77.59 } }) });
  assert.equal(outside.status, 400);
  const noCoords = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { pickup: { address: "Somewhere" } }) });
  assert.equal(noCoords.status, 400);
  const fakeFare = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { routeDistanceKm: 0.1, requestKey: "fake-fare" }) });
  assert.equal(fakeFare.status, 201);
  assert.ok(fakeFare.data.booking.estimate.distanceKm >= 2, "implausible client distance ignored");
  await customer("POST", `/api/bookings/${fakeFare.data.booking.id}/cancel`, { json: { reason: "test" } });
});

let rideId;
test("Scenarios 4-14: full ride lifecycle with live GPS, OTP, completion, earnings and rating", async () => {
  await refreshAll();
  for (const s of Object.values(wsOf)) s.clear();
  customerWs.clear();
  // 4. Customer books a Bike ride in Mangaluru.
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { routeDistanceKm: 2.6, routeDurationMin: 9 }) });
  assert.equal(r.status, 201);
  rideId = r.data.booking.id;
  assert.equal(r.data.booking.status, "REQUEST_RECEIVED");
  assert.match(r.data.booking.code, /^TN\d{6}$/);

  // 5-6. Nearest eligible Bike captain receives it with the real pickup/destination coordinates.
  const offer = await wsOf.bikeNear.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === rideId, 3000, "offer");
  assert.deepEqual([offer.data.pickup.lat, offer.data.pickup.lng], [PLACES.hampankatta.lat, PLACES.hampankatta.lng]);
  assert.deepEqual([offer.data.destination.lat, offer.data.destination.lng], [PLACES.kadri.lat, PLACES.kadri.lng]);
  assert.ok(offer.data.estEarning > 0 && offer.data.estEarning < offer.data.estFare);
  const notes = await C.bikeNear("GET", "/api/captain/notifications");
  assert.ok(notes.data.notifications.some((n) => n.type === "NEW_RIDE_REQUEST"));

  // 7. Accept → atomic assignment.
  const acc = await C.bikeNear("POST", `/api/captain/offers/${offer.data.id}/accept`);
  assert.equal(acc.status, 200, JSON.stringify(acc.data));
  assert.equal(acc.data.ride.status, "ACCEPTED");
  assert.equal(acc.data.ride.customer.name, "Priya Shetty", "customer details revealed after assignment");
  assert.match(acc.data.ride.customer.maskedPhone, /XXX/, "phone is masked");
  assert.equal(acc.data.ride.otp, undefined, "captain never receives the trip OTP");

  // 8. Customer gets captain details and live location.
  const assigned = await customerWs.waitFor((m) => m.type === "booking.updated" && m.data.id === rideId && m.data.status === "ACCEPTED", 3000, "assigned");
  assert.equal(assigned.data.captain.name, "Ravi Bike");
  assert.equal(assigned.data.captain.vehicle.category, "Tulnad Bike");
  assert.match(assigned.data.otp, /^\d{4}$/);
  const otp = assigned.data.otp;
  const offline = await C.bikeNear("POST", "/api/captain/availability", { json: { online: false } });
  assert.equal(offline.status, 409, "can't go offline mid-ride");

  // 9. Captain drives towards pickup; customer sees each GPS update.
  await moveTo("bikeNear", 12.8740, 74.8431);
  const loc = await customerWs.waitFor((m) => m.type === "captain.location" && m.data.lat === 12.874, 3000, "live location");
  assert.equal(loc.data.bookingId, rideId);
  await customerWs.waitFor((m) => m.type === "booking.updated" && m.data.status === "ARRIVING_AT_PICKUP", 3000, "arriving");
  const tooFar = await C.bikeNear("POST", `/api/captain/rides/${rideId}/arrived`);
  assert.equal(tooFar.status, 409, "arrival is checked against real GPS distance");
  await moveTo("bikeNear", 12.8700, 74.8431);
  const arr = await C.bikeNear("POST", `/api/captain/rides/${rideId}/arrived`);
  assert.equal(arr.status, 200, JSON.stringify(arr.data));
  const wrong = await C.bikeNear("POST", `/api/captain/rides/${rideId}/verify-otp`, { json: { otp: otp === "0000" ? "1111" : "0000" } });
  assert.equal(wrong.status, 400);
  const startEarly = await C.bikeNear("POST", `/api/captain/rides/${rideId}/start`);
  assert.equal(startEarly.status, 409, "can't start before OTP verification");
  const ver = await C.bikeNear("POST", `/api/captain/rides/${rideId}/verify-otp`, { json: { otp } });
  assert.equal(ver.data.ride.status, "CUSTOMER_VERIFIED");

  // 10. Start the trip. 11. Both sides see synchronized progress + GPS.
  const st = await C.bikeNear("POST", `/api/captain/rides/${rideId}/start`);
  assert.equal(st.data.ride.status, "RIDE_STARTED");
  await customerWs.waitFor((m) => m.type === "booking.updated" && m.data.status === "RIDE_STARTED", 3000, "started on customer side");
  const cancelStarted = await customer("POST", `/api/bookings/${rideId}/cancel`, { json: { reason: "x" } });
  assert.equal(cancelStarted.status, 409, "customer can't cancel a started ride");
  for (const [lat, lng] of [[12.8745, 74.846], [12.879, 74.8495], [12.8835, 74.853], [12.8886, 74.8556]]) {
    await sleep(30);
    await moveTo("bikeNear", lat, lng);
  }
  await customerWs.waitFor((m) => m.type === "captain.location" && m.data.lat === 12.8886, 3000, "final location");

  // Chat works both ways while the ride is active.
  await customer("POST", `/api/bookings/${rideId}/messages`, { json: { body: "I'm wearing a blue shirt" } });
  await wsOf.bikeNear.waitFor((m) => m.type === "chat.message" && m.data.body.includes("blue shirt"), 3000, "chat to captain");

  // 12-13. Complete → backend computes final fare from the GPS trail + elapsed time.
  const done = await C.bikeNear("POST", `/api/captain/rides/${rideId}/complete`);
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const ride = done.data.ride;
  assert.equal(ride.status, "RIDE_COMPLETED");
  assert.ok(ride.final.distanceKm >= 2.5 && ride.final.distanceKm <= 3.5, `tracked distance ${ride.final.distanceKm}`);
  assert.equal(ride.final.fare, ride.final.breakdown.estimatedTotal);
  assert.equal(ride.earning.final, true);
  assert.equal(ride.earning.gross, ride.earning.net + ride.earning.commission + ride.earning.platformFee);

  // 14. Customer sees the final details and rates the captain.
  const fin = await customerWs.waitFor((m) => m.type === "booking.updated" && m.data.status === "RIDE_COMPLETED", 3000, "completed on customer side");
  assert.equal(fin.data.final.fare, ride.final.fare);
  assert.equal(fin.data.otp, null, "OTP hidden after use");
  const rate = await customer("POST", `/api/bookings/${rideId}/rate`, { json: { rating: 5, feedback: "Very polite, safe ride" } });
  assert.equal(rate.status, 200);
  assert.equal((await customer("POST", `/api/bookings/${rideId}/rate`, { json: { rating: 1 } })).status, 409, "rate once");

  // Earnings come from real records.
  const earn = await C.bikeNear("GET", "/api/captain/earnings");
  assert.equal(earn.data.summary.today.rides, 1);
  assert.equal(earn.data.summary.today.net, ride.earning.net);
  assert.equal(earn.data.wallet.balance, ride.earning.net - ride.final.fare, "cash ride: captain owes commission + fee");
  const csv = await C.bikeNear("GET", "/api/captain/earnings/statement.csv");
  assert.match(csv.headers.get("content-disposition"), /attachment/);
  assert.ok(csv.data.includes(ride.code));
  const ratings = await C.bikeNear("GET", "/api/captain/ratings");
  assert.equal(ratings.data.rating, 5);
  assert.equal(ratings.data.feedback[0].feedback, "Very polite, safe ride");
  const dash = await C.bikeNear("GET", "/api/captain/dashboard");
  assert.equal(dash.data.todayRides, 1);
  assert.equal(dash.data.totalRides, 1);
});

test("Customer cancellation after assignment notifies the captain", async () => {
  await moveTo("bikeNear", 12.8815, 74.8495); // drive back from the last drop-off in realistic legs
  await moveTo("bikeNear", ...SPOTS.bikeNear);
  for (const w of Object.values(wsOf)) w.clear();
  await refreshAll();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  const id = r.data.booking.id;
  const offer = await wsOf.bikeNear.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "offer");
  await C.bikeNear("POST", `/api/captain/offers/${offer.data.id}/accept`);
  const c = await customer("POST", `/api/bookings/${id}/cancel`, { json: { reason: "Changed my plans" } });
  assert.equal(c.data.booking.status, "CANCELLED");
  assert.equal(c.data.booking.cancelFee, 0, "free within the cancellation window");
  await wsOf.bikeNear.waitFor((m) => m.type === "booking.updated" && m.data.id === id && m.data.status === "CANCELLED", 3000, "captain sees cancel");
  await wsOf.bikeNear.waitFor((m) => m.type === "notification" && m.data.type === "CUSTOMER_CANCELLED", 3000, "captain notified");
});

test("Captain cancellation re-dispatches to another captain (and never back to the same one)", async () => {
  for (const w of Object.values(wsOf)) w.clear();
  await refreshAll();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  const id = r.data.booking.id;
  const offer = await wsOf.bikeNear.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "offer");
  await C.bikeNear("POST", `/api/captain/offers/${offer.data.id}/accept`);
  wsOf.bikeMid.clear();
  const noReason = await C.bikeNear("POST", `/api/captain/rides/${id}/cancel`, { json: {} });
  assert.equal(noReason.status, 400, "captain must give a reason");
  const c = await C.bikeNear("POST", `/api/captain/rides/${id}/cancel`, { json: { reason: "Vehicle problem" } });
  assert.equal(c.status, 200);
  assert.equal(c.data.ride.assignedToYou, false);
  await customerWs.waitFor((m) => m.type === "notification" && m.data.type === "CAPTAIN_CANCELLED", 3000, "customer told");
  const next = await wsOf.bikeMid.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "re-dispatched");
  await C.bikeMid("POST", `/api/captain/offers/${next.data.id}/accept`);
  const b = await customer("GET", `/api/bookings/${id}`);
  assert.equal(b.data.booking.captain.name, "Suresh Bike");
  assert.ok(b.data.booking.timeline.some((e) => e.status === "CAPTAIN_CANCELLED"));
  assert.equal(wsOf.bikeNear.messages.filter((m) => m.type === "ride.offer" && m.data.bookingId === id).length, 1, "never re-offered to the captain who cancelled");
  await customer("POST", `/api/bookings/${id}/cancel`, { json: { reason: "done testing" } });
});

test("Going offline stops new requests; captain can't see other customers' rides", async () => {
  const off = await C.bikeNear("POST", "/api/captain/availability", { json: { online: false } });
  assert.equal(off.status, 200);
  assert.equal(off.data.presence.online, false);
  await refreshAll();
  wsOf.bikeNear.clear();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  await wsOf.bikeMid.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === r.data.booking.id, 3000, "offer to online captain");
  await sleep(500);
  assert.equal(wsOf.bikeNear.messages.filter((m) => m.type === "ride.offer").length, 0, "offline captain gets nothing");
  assert.equal((await C.bikeNear("GET", `/api/captain/rides/${r.data.booking.id}`)).status, 404);
  await customer("POST", `/api/bookings/${r.data.booking.id}/cancel`, { json: { reason: "done" } });
  const hist = await C.bikeNear("GET", "/api/captain/availability/history");
  assert.ok(hist.data.sessions.length >= 1 && hist.data.sessions[0].offlineAt);
});
