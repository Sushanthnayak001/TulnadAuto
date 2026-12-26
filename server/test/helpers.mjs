// Test helpers: start a real server on a throwaway database and drive it like real clients.
//
// Databases used by tests (never your real one — server/.env is not read by test servers):
//   default            an in-memory PostgreSQL engine (PGlite) served over the normal Postgres wire protocol,
//                      created fresh for each server and discarded afterwards.
//   TEST_DATABASE_URL  a real PostgreSQL server reserved for testing. Each test server gets its own new schema
//                      (tulnad_test_<random>), which is dropped when the test finishes. Nothing else is touched.
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ADMIN_KEY = "test-admin-key";
export const IMAGE = fs.readFileSync(path.join(here, "..", "..", "Customer", "src", "assets", "landing", "card-yakshagana.webp"));
export const PDF = Buffer.from(`%PDF-1.4\n%test document\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`);

/** A fresh, isolated test database. Returns the env vars a server needs to use it, and stop() to discard it. */
export async function startTestDatabase() {
  const realUrl = process.env.TEST_DATABASE_URL;
  if (realUrl) {
    const { default: pg } = await import("pg");
    const schema = `tulnad_test_${crypto.randomBytes(5).toString("hex")}`;
    const admin = new pg.Client({ connectionString: realUrl });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    return {
      env: { DATABASE_URL: realUrl, DATABASE_SCHEMA: schema },
      async stop() {
        const c = new pg.Client({ connectionString: realUrl });
        await c.connect();
        if (/^tulnad_test_[0-9a-f]{10}$/.test(schema)) await c.query(`DROP SCHEMA ${schema} CASCADE`); // only the schema this run created
        await c.end();
      },
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
  await server.start();
  const port = server.server?.address()?.port ?? Number(String(server.getServerConn?.() || "").split(":").pop());
  return {
    // PGlite is a single Postgres session; one pooled connection keeps transactions isolated from each other.
    env: { DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`, DATABASE_SSL: "disable", DB_POOL_MAX: "1" },
    async stop() {
      await server.stop();
      await db.close();
    },
  };
}

/**
 * Starts the real server against a throwaway database. Pass { database } (from startTestDatabase) to reuse one —
 * e.g. to restart the server and check that data persisted; it is then not discarded by stop().
 */
export async function startServer(port, env = {}, { database } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tulnad-test-"));
  const ownDb = !database;
  const db = database || (await startTestDatabase());
  const proc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", path.join(here, "..", "index.mjs")], {
    env: { ...process.env, PORT: String(port), TULNAD_DATA_DIR: dataDir, TULNAD_ENV_FILE: "none", ADMIN_KEY, DISPATCH_TICK_MS: "200", ...db.env, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => { output += d; if (String(d).includes("listening")) resolve(); });
    proc.on("exit", (c) => reject(new Error(`server exited ${c}`)));
  });
  return {
    base: `http://localhost:${port}`,
    output: () => output,
    async stop({ keepDatabase = false } = {}) {
      if (proc.exitCode === null) {
        const exited = new Promise((r) => proc.once("exit", r));
        proc.kill();
        await exited;
      }
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      if (ownDb && !keepDatabase) await db.stop();
    },
  };
}

/** A client with its own cookie jar, like one browser. */
export function client(base) {
  const jar = new Map();
  const call = async (method, url, { json, body, type, headers = {} } = {}) => {
    const h = { "X-Tulnad-Client": "web", ...headers };
    if (jar.size) h.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(json); }
    if (type) h["Content-Type"] = type;
    const res = await fetch(base + url, { method, headers: h, body });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const v = pair.slice(i + 1);
      if (v) jar.set(pair.slice(0, i), v); else jar.delete(pair.slice(0, i));
    }
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("json") ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
  call.cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  return call;
}

/** WebSocket client that records every message and can wait for one. */
export function socket(base, role, cookie) {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?role=${role}`, { headers: { Cookie: cookie } });
  const messages = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    messages.push(msg);
    for (const w of [...waiters]) if (w.pred(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
  });
  const opened = new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("unexpected-response", (_r, res) => reject(new Error(`ws ${res.statusCode}`))); ws.once("error", reject); });
  return {
    ws, messages, opened,
    waitFor(pred, ms = 5000, label = "message") {
      const found = messages.find(pred);
      if (found) return Promise.resolve(found);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waiters.push(w);
        setTimeout(() => { if (waiters.includes(w)) { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`timed out waiting for ${label}`)); } }, ms);
      });
    },
    clear() { messages.length = 0; },
    close() { ws.close(); },
  };
}

let seq = 0;
const uniq = () => `${Date.now().toString().slice(-5)}${seq++}`;
const mobileFrom = (n) => `9${String(n).padStart(9, "0").slice(-9)}`;

export async function registerCustomer(base, name = "Test Customer") {
  const c = client(base);
  const id = uniq();
  const r = await c("POST", "/api/auth/register", { json: { name, mobile: mobileFrom(`1${id}`), email: `cust${id}@example.com`, password: "password123" } });
  if (r.status !== 201) throw new Error(`customer register failed ${JSON.stringify(r.data)}`);
  c.user = r.data.user;
  return c;
}

const REG = { "Tulnad Bike": "KA19EB", "Tulnad Auto": "KA19AA", "Tulnad Car": "KA19MC" };
/** Registers a captain through the full application flow (OTP, vehicle, identity, documents, submit). */
export async function registerCaptain(base, { name = "Test Captain", category = "Tulnad Bike", submit = true, docs = true } = {}) {
  const c = client(base);
  const id = uniq();
  const mobile = mobileFrom(`8${id}`);
  const otp = await c("POST", "/api/captain/otp/request", { json: { mobile, purpose: "register" } });
  const r = await c("POST", "/api/captain/register", {
    json: { name, mobile, email: `cap${id}@example.com`, password: "password123", address: "Kodialbail, Mangaluru", city: "Mangaluru", language: "Tulu", otp: otp.data.demoCode },
  });
  if (r.status !== 201) throw new Error(`captain register failed ${JSON.stringify(r.data)}`);
  c.mobile = mobile;
  c.email = `cap${id}@example.com`;
  await c("PUT", "/api/captain/vehicle", { json: { category, regNumber: `${REG[category]}${String(seq).padStart(4, "0")}`, model: "Test Model", colour: "White" } });
  await c("PATCH", "/api/captain/verification", { json: { licenceNumber: "KA1920190012345", idType: "Aadhaar", idNumber: "123412341234" } });
  for (const doc of docs ? r.data.captain.documents : []) {
    const needed = doc.type === "PERMIT" || doc.type === "FITNESS" ? category !== "Tulnad Bike" : doc.type !== "PAN";
    if (!needed) continue;
    const isImage = doc.imageOnly;
    const up = await c("PUT", `/api/captain/documents/${doc.type}`, { type: isImage ? "image/webp" : "application/pdf", body: isImage ? IMAGE : PDF });
    if (up.status !== 200) throw new Error(`upload ${doc.type} failed ${JSON.stringify(up.data)}`);
  }
  if (submit) {
    const s = await c("POST", "/api/captain/application/submit");
    if (s.status !== 200) throw new Error(`submit failed ${JSON.stringify(s.data)}`);
    c.captain = s.data.captain;
  }
  return c;
}

export function admin(base) {
  const c = client(base);
  return (method, url, opts = {}) => c(method, url, { ...opts, headers: { "X-Admin-Key": ADMIN_KEY, ...(opts.headers || {}) } });
}

export async function approve(base, captainClient) {
  const me = await captainClient("GET", "/api/captain/me");
  const r = await admin(base)("POST", `/api/admin/captains/${me.data.captain.id}/status`, { json: { status: "APPROVED" } });
  if (r.status !== 200) throw new Error(`approve failed ${JSON.stringify(r.data)}`);
  return r.data.captain;
}

export const fix = (lat, lng, extra = {}) => ({ lat, lng, accuracy: 12, timestamp: Date.now(), ...extra });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Real Mangaluru coordinates used across tests.
export const PLACES = {
  hampankatta: { address: "Hampankatta Circle, Mangaluru, Karnataka 575001", lat: 12.8698, lng: 74.843 },
  kadri: { address: "Kadri Park, Mangaluru, Karnataka 575002", lat: 12.8888, lng: 74.8558 },
  pumpwell: { address: "Pumpwell Circle, Mangaluru, Karnataka 575002", lat: 12.8628, lng: 74.8612 },
};
export function bookingBody(vehicle = "Tulnad Bike", extra = {}) {
  return { vehicle, pickup: PLACES.hampankatta, destination: PLACES.kadri, paymentMethod: "Cash to Captain", instructions: "Near the bus stand", ...extra };
}
