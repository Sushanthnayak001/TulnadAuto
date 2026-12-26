// End-to-end tests for the TULNAD API. Starts the real server on a spare port
// with a throwaway data directory, then exercises auth and saved places.
// Run: npm run test:api
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startTestDatabase } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 5199;
const BASE = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tulnad-api-test-"));
const samplePhoto = fs.readFileSync(path.join(here, "..", "..", "Customer", "src", "assets", "landing", "card-panambur-sunset.webp"));
const samplePhoto2 = fs.readFileSync(path.join(here, "..", "..", "Customer", "src", "assets", "vehicles", "tulnad-car.jpg"));
let server;
let database;

/* Minimal client with its own cookie jar, like one browser. */
function client() {
  let cookie = "";
  return async function call(method, url, { json, body, type, headers = {} } = {}) {
    const h = { "X-Tulnad-Client": "web", ...headers };
    if (cookie) h.Cookie = cookie;
    if (json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    if (type) h["Content-Type"] = type;
    const res = await fetch(BASE + url, { method, headers: h, body });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  };
}

before(async () => {
  database = await startTestDatabase();
  server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", path.join(here, "..", "index.mjs")], {
    env: { ...process.env, PORT: String(PORT), TULNAD_DATA_DIR: dataDir, TULNAD_ENV_FILE: "none", ...database.env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("listening") && resolve());
    server.on("exit", (c) => reject(new Error(`server exited ${c}`)));
  });
});
after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((r) => server.once("exit", r));
    server.kill();
    await exited;
  }
  await database?.stop();
  // Windows may hold uploaded files briefly after exit.
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const alice = client();
const bob = client();
let placeId;

test("register, session and auth guards", async () => {
  assert.equal((await alice("GET", "/api/places")).status, 401);
  const r = await alice("POST", "/api/auth/register", { json: { name: "Alice Shetty", mobile: "9876500001", email: "alice@example.com", password: "coastline1" } });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.name, "Alice Shetty");
  assert.equal((await alice("GET", "/api/auth/me")).data.user.email, "alice@example.com");
  const dup = await bob("POST", "/api/auth/register", { json: { name: "X", mobile: "9876500009", email: "alice@example.com", password: "whatever1" } });
  assert.equal(dup.status, 409);
  const rb = await bob("POST", "/api/auth/register", { json: { name: "Bob Rai", mobile: "9876500002", email: "bob@example.com", password: "harbour22" } });
  assert.equal(rb.status, 201);
});

test("requests without the client header are refused (CSRF guard)", async () => {
  const r = await fetch(`${BASE}/api/places`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(r.status, 403);
});

test("add a saved place with validation", async () => {
  const bad = await alice("POST", "/api/places", { json: { name: "", address: "x", category: "Home" } });
  assert.equal(bad.status, 400);
  const badCat = await alice("POST", "/api/places", { json: { name: "A", address: "x", category: "Palace" } });
  assert.equal(badCat.status, 400);
  const badLat = await alice("POST", "/api/places", { json: { name: "A", address: "x", category: "Home", lat: 120, lng: 74 } });
  assert.equal(badLat.status, 400);
  const r = await alice("POST", "/api/places", { json: { name: "Home", address: "Kotekar, Mangaluru", category: "Home", lat: 12.7905, lng: 74.8612 } });
  assert.equal(r.status, 201);
  assert.equal(r.data.place.photoUrl, null);
  assert.equal(r.data.place.lat, 12.7905);
  placeId = r.data.place.id;
});

test("upload, fetch, replace and remove a photo", async () => {
  const fake = await alice("PUT", `/api/places/${placeId}/photo`, { type: "image/png", body: Buffer.from("this is not really an image file, just text pretending to be one....") });
  assert.equal(fake.status, 415);
  const pdf = await alice("PUT", `/api/places/${placeId}/photo`, { type: "application/pdf", body: samplePhoto });
  assert.equal(pdf.status, 415);
  const huge = await alice("PUT", `/api/places/${placeId}/photo`, { type: "image/jpeg", body: Buffer.alloc(8 * 1024 * 1024 + 10, 0xff) });
  assert.equal(huge.status, 413);

  const up = await alice("PUT", `/api/places/${placeId}/photo`, { type: "image/webp", body: samplePhoto });
  assert.equal(up.status, 200);
  const url1 = up.data.place.photoUrl;
  assert.match(url1, /\/photo\?v=\d+$/);
  const img = await alice("GET", url1);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/webp");
  assert.ok(Buffer.compare(img.data, samplePhoto) === 0, "photo bytes round-trip unchanged");

  const rep = await alice("PUT", `/api/places/${placeId}/photo`, { type: "image/jpeg", body: samplePhoto2 });
  assert.equal(rep.status, 200);
  assert.notEqual(rep.data.place.photoUrl, url1, "replaced photo gets a new URL");
  assert.equal((await alice("GET", rep.data.place.photoUrl)).headers.get("content-type"), "image/jpeg");
  const userDir = path.join(dataDir, "uploads", (await alice("GET", "/api/auth/me")).data.user.id);
  assert.equal(fs.readdirSync(userDir).length, 1, "old photo file is deleted on replace");

  const rm = await alice("DELETE", `/api/places/${placeId}/photo`);
  assert.equal(rm.status, 200);
  assert.equal(rm.data.place.photoUrl, null);
  assert.equal(rm.data.place.name, "Home", "removing the photo keeps the place");
  assert.equal(fs.readdirSync(userDir).length, 0);
});

test("edit name and address", async () => {
  const r = await alice("PATCH", `/api/places/${placeId}`, { json: { name: "Amma's Home", address: "Kotekar Beeri, Mangaluru 575022" } });
  assert.equal(r.status, 200);
  assert.equal(r.data.place.name, "Amma's Home");
  assert.equal(r.data.place.category, "Home");
  assert.equal(r.data.place.lat, 12.7905, "untouched fields are preserved");
});

test("customers cannot see or touch each other's places or photos", async () => {
  await alice("PUT", `/api/places/${placeId}/photo`, { type: "image/webp", body: samplePhoto });
  const photoUrl = (await alice("GET", "/api/places")).data.places[0].photoUrl;
  assert.equal((await bob("GET", "/api/places")).data.places.length, 0);
  assert.equal((await bob("GET", photoUrl)).status, 404);
  assert.equal((await bob("PATCH", `/api/places/${placeId}`, { json: { name: "Hijack" } })).status, 404);
  assert.equal((await bob("DELETE", `/api/places/${placeId}`)).status, 404);
  assert.equal((await fetch(BASE + photoUrl)).status, 401, "anonymous photo request refused");
});

test("logout and log back in (password and OTP) keeps the customer's data", async () => {
  await alice("POST", "/api/auth/logout");
  assert.equal((await alice("GET", "/api/places")).status, 401);
  const wrong = await alice("POST", "/api/auth/login", { json: { email: "alice@example.com", password: "nope-nope" } });
  assert.equal(wrong.status, 401);
  const ok = await alice("POST", "/api/auth/login", { json: { email: "alice@example.com", password: "coastline1" } });
  assert.equal(ok.status, 200);
  const places = (await alice("GET", "/api/places")).data.places;
  assert.equal(places.length, 1);
  assert.equal(places[0].name, "Amma's Home");
  assert.equal((await alice("GET", places[0].photoUrl)).status, 200, "photo still available after re-login");

  await alice("POST", "/api/auth/logout");
  const otp = await alice("POST", "/api/auth/otp/request", { json: { mobile: "+91 98765 00001" } });
  assert.equal(otp.status, 200);
  assert.match(otp.data.demoCode, /^\d{6}$/);
  const badCode = otp.data.demoCode === "000000" ? "111111" : "000000";
  assert.equal((await alice("POST", "/api/auth/otp/verify", { json: { mobile: "9876500001", code: badCode } })).status, 400);
  const v = await alice("POST", "/api/auth/otp/verify", { json: { mobile: "9876500001", code: otp.data.demoCode } });
  assert.equal(v.status, 200);
  assert.equal(v.data.user.email, "alice@example.com");
  assert.equal((await alice("GET", "/api/places")).data.places.length, 1);
  assert.equal((await alice("POST", "/api/auth/otp/request", { json: { mobile: "9000000000" } })).status, 404);
});

test("delete a place removes it and its photo", async () => {
  const r = await alice("DELETE", `/api/places/${placeId}`);
  assert.equal(r.status, 200);
  assert.equal((await alice("GET", "/api/places")).data.places.length, 0);
  const userDir = path.join(dataDir, "uploads", (await alice("GET", "/api/auth/me")).data.user.id);
  assert.equal(fs.readdirSync(userDir).length, 0);
});
