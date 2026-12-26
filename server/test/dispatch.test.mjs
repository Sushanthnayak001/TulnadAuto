// Concurrency, disconnection, GPS validation and account-security tests (batch dispatch).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { startServer, client, registerCustomer, registerCaptain, approve, socket, fix, sleep, bookingBody } from "./helpers.mjs";

let srv;
const caps = [];
const sockets = [];
let customer;

before(async () => {
  srv = await startServer(5192, {
    DISPATCH_STRATEGY: "batch", DISPATCH_BATCH_SIZE: "3", OFFER_TIMEOUT_SEC: "10",
    LOCATION_FRESH_SEC: "3", AUTO_OFFLINE_SEC: "6", SEARCH_TIMEOUT_SEC: "30", SCHEDULE_LEAD_MIN: "20",
  });
  for (let i = 0; i < 3; i++) {
    const c = await registerCaptain(srv.base, { name: `Batch Captain ${i + 1}` });
    await approve(srv.base, c);
    const r = await c("POST", "/api/captain/availability", { json: { online: true, location: fix(12.872 + i * 0.001, 74.843) } });
    assert.equal(r.status, 200);
    const s = socket(srv.base, "captain", c.cookie());
    await s.opened;
    caps.push(c);
    sockets.push(s);
  }
  customer = await registerCustomer(srv.base);
});
after(async () => {
  sockets.forEach((s) => s.close());
  await srv.stop();
});
const refresh = () => Promise.all(caps.map((c, i) => c("POST", "/api/captain/location", { json: fix(12.872 + i * 0.001, 74.843) })));

test("Multiple captains accepting simultaneously: exactly one wins, the others are told it's taken", async () => {
  await refresh();
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  const id = r.data.booking.id;
  const offers = await Promise.all(sockets.map((s) => s.waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "batch offer")));
  assert.equal(offers.length, 3, "batch dispatch offers to several captains at once");
  const results = await Promise.all(caps.map((c, i) => c("POST", `/api/captain/offers/${offers[i].data.id}/accept`)));
  const winners = results.filter((x) => x.status === 200);
  const losers = results.filter((x) => x.status === 409);
  assert.equal(winners.length, 1, `exactly one acceptance succeeds (got ${results.map((x) => x.status)})`);
  assert.equal(losers.length, 2);
  const booking = (await customer("GET", `/api/bookings/${id}`)).data.booking;
  assert.equal(booking.status, "ACCEPTED");
  const winnerIdx = results.findIndex((x) => x.status === 200);
  assert.equal(booking.captain.name, `Batch Captain ${winnerIdx + 1}`, "the booking belongs to the captain whose accept succeeded");
  await sockets[(winnerIdx + 1) % 3].waitFor((m) => m.type === "ride.offer.closed" && m.data.bookingId === id && m.data.reason === "TAKEN", 3000, "losers told it's taken");
  const loserIdx = results.findIndex((x) => x.status === 409);
  assert.equal((await caps[loserIdx]("GET", `/api/captain/rides/${id}`)).status, 404, "losing captain can't open the ride");
  await customer("POST", `/api/bookings/${id}/cancel`, { json: { reason: "done" } });
});

test("Network disconnection: a captain whose GPS goes silent stops being matched, and resumes after reconnecting", async () => {
  await refresh();
  sockets[0].close(); // phone loses network: no socket, no GPS
  await sleep(3500); // > LOCATION_FRESH_SEC
  await caps[1]("POST", "/api/captain/location", { json: fix(12.873, 74.843) });
  await caps[2]("POST", "/api/captain/location", { json: fix(12.874, 74.843) });
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  const id = r.data.booking.id;
  await sockets[1].waitFor((m) => m.type === "ride.offer" && m.data.bookingId === id, 3000, "offer to connected captain");
  const offers0 = (await caps[0]("GET", "/api/captain/offers")).data.offers;
  assert.equal(offers0.length, 0, "stale captain isn't offered rides");
  await customer("POST", `/api/bookings/${id}/cancel`, { json: { reason: "done" } });

  // Reconnect: new socket + fresh fix → eligible again.
  sockets[0] = socket(srv.base, "captain", caps[0].cookie());
  await sockets[0].opened;
  sockets[0].ws.send(JSON.stringify({ type: "location", data: fix(12.872, 74.843) }));
  await sockets[0].waitFor((m) => m.type === "location.ack", 3000, "location over websocket");
  await caps[1]("POST", "/api/captain/location", { json: fix(12.873, 74.843) });
  await caps[2]("POST", "/api/captain/location", { json: fix(12.874, 74.843) });
  const r2 = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike") });
  await sockets[0].waitFor((m) => m.type === "ride.offer" && m.data.bookingId === r2.data.booking.id, 3000, "offer after reconnect");
  await customer("POST", `/api/bookings/${r2.data.booking.id}/cancel`, { json: { reason: "done" } });
});

test("GPS validation: stale, future, out-of-order and impossible fixes are rejected", async () => {
  const c = caps[2];
  assert.equal((await c("POST", "/api/captain/location", { json: fix(12.874, 74.843, { timestamp: Date.now() - 5 * 60_000 }) })).status, 422, "stale");
  assert.equal((await c("POST", "/api/captain/location", { json: fix(12.874, 74.843, { timestamp: Date.now() + 5 * 60_000 }) })).status, 422, "future");
  assert.equal((await c("POST", "/api/captain/location", { json: fix(12.874, 74.843, { accuracy: 5000 }) })).status, 422, "too inaccurate");
  assert.equal((await c("POST", "/api/captain/location", { json: fix(13.34, 74.74) })).status, 422, "50 km jump in milliseconds");
  const ok = await c("POST", "/api/captain/location", { json: fix(12.8745, 74.8431) });
  assert.equal(ok.status, 200);
  assert.equal((await c("POST", "/api/captain/location", { json: fix(12.8745, 74.8431, { timestamp: ok.data.at - 1000 }) })).status, 409, "out of order");
  assert.equal((await c("POST", "/api/captain/location", { json: { lat: 200, lng: 74 } })).status, 400, "invalid coordinates");
});

test("Silent captains are set offline automatically (unless mid-ride)", async () => {
  const s = sockets[1];
  await s.waitFor((m) => m.type === "presence.updated" && m.data.online === false, 9000, "auto offline");
  const n = await caps[1]("GET", "/api/captain/notifications");
  assert.ok(n.data.notifications.some((x) => x.title === "You were set offline"));
});

test("Scheduled rides are held, then released for dispatch shortly before pickup time", async () => {
  await caps[0]("POST", "/api/captain/location", { json: fix(12.872, 74.843) });
  const t = Date.now() + 16 * 60_000; // within SCHEDULE_LEAD_MIN (20) → released on the next tick
  const r = await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { scheduledFor: t }) });
  assert.equal(r.status, 201);
  assert.equal(r.data.booking.status, "SCHEDULED");
  assert.equal((await customer("POST", "/api/bookings", { json: bookingBody("Tulnad Bike", { scheduledFor: Date.now() + 60_000 }) })).status, 400, "too soon to schedule");
  await sleep(600);
  const b = (await customer("GET", `/api/bookings/${r.data.booking.id}`)).data.booking;
  assert.ok(["REQUEST_RECEIVED", "ACCEPTED"].includes(b.status), b.status);
  await customer("POST", `/api/bookings/${b.id}/cancel`, { json: { reason: "done" } });
});

test("Captain account security: OTP login, remember me, forgot password, logout", async () => {
  const c = caps[0];
  const anon = client(srv.base);
  const code = await anon("POST", "/api/captain/otp/request", { json: { mobile: c.mobile, purpose: "login" } });
  const login = await anon("POST", "/api/captain/otp/verify", { json: { mobile: c.mobile, code: code.data.demoCode, remember: false } });
  assert.equal(login.status, 200);
  assert.ok(!login.headers.getSetCookie()[0].includes("Max-Age"), "remember me off → browser-session cookie");

  const reset = await anon("POST", "/api/captain/otp/request", { json: { mobile: c.mobile, purpose: "reset" } });
  assert.equal((await anon("POST", "/api/captain/password/reset", { json: { mobile: c.mobile, code: "000000", password: "newpassword1" } })).status, 400);
  const ok = await anon("POST", "/api/captain/password/reset", { json: { mobile: c.mobile, code: reset.data.demoCode, password: "newpassword1" } });
  assert.equal(ok.status, 200);
  assert.equal((await anon("GET", "/api/captain/me")).status, 401, "password reset signs out every session");
  assert.equal((await anon("POST", "/api/captain/login", { json: { email: c.email, password: "password123" } })).status, 401);
  assert.equal((await anon("POST", "/api/captain/login", { json: { email: c.email, password: "newpassword1" } })).status, 200);
  await anon("POST", "/api/captain/logout");
  assert.equal((await anon("GET", "/api/captain/me")).status, 401);
});

test("WebSocket refuses cross-site origins and missing sessions", async () => {
  const attempt = (headers) => new Promise((resolve) => {
    const ws = new WebSocket(`${srv.base.replace("http", "ws")}/ws?role=customer`, { headers });
    ws.on("open", () => { ws.close(); resolve(101); });
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode));
    ws.on("error", () => resolve("error"));
  });
  assert.equal(await attempt({ Cookie: customer.cookie(), Origin: "https://evil.example" }), 401);
  assert.equal(await attempt({}), 401);
  assert.equal(await attempt({ Cookie: customer.cookie() }), 101);
});
