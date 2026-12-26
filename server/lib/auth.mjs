// Passwords, one-time codes and sessions for both roles.
// Customers and captains are separate accounts with separate session tables and cookies,
// so one browser can be signed in to both websites without the sessions colliding,
// and a customer session can never reach captain-only endpoints (or the reverse).
import crypto from "node:crypto";
import { promisify } from "node:util";
import { config } from "./config.mjs";
import { sql } from "./db.mjs";
import { HttpError, now, parseCookies, cookie, appendCookie } from "./http.mjs";

const scrypt = promisify(crypto.scrypt);
export const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
export const newId = () => crypto.randomUUID();

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}
export async function verifyPassword(password, stored) {
  const [scheme, saltB64, keyB64] = String(stored).split("$");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}
export const DUMMY_HASH = await hashPassword(crypto.randomBytes(12).toString("hex"));

/* ---------------- one-time codes ---------------- */
const OTP_TTL_MS = 5 * 60_000;

/** Issues a 6-digit code for `key`. Returns the code only when no SMS gateway is configured (demo mode). */
export async function issueOtp(key) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await sql("INSERT INTO otps (mobile, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) ON CONFLICT(mobile) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0")
    .run(key, sha256(`${key}:${code}`), now() + OTP_TTL_MS);
  // When an SMS gateway is wired in, send `code` to the phone here instead of returning it.
  return config.smsConfigured ? undefined : code;
}
/** Verifies and consumes a code. Throws a user-facing error when it is wrong or expired. */
export async function consumeOtp(key, code) {
  const otp = await sql("SELECT * FROM otps WHERE mobile = ?").get(key);
  if (!otp || otp.expires_at < now()) throw new HttpError(400, "This code has expired. Please request a new one.");
  if (otp.attempts >= 5) throw new HttpError(429, "Too many incorrect codes. Please request a new one.");
  await sql("UPDATE otps SET attempts = attempts + 1 WHERE mobile = ?").run(key);
  const clean = String(code ?? "").replace(/\D/g, "");
  if (sha256(`${key}:${clean}`) !== otp.code_hash) throw new HttpError(400, "That code is incorrect.");
  await sql("DELETE FROM otps WHERE mobile = ?").run(key);
}

/* ---------------- sessions ---------------- */
const SESSION_DAYS = 30;
const ROLES = {
  customer: {
    cookie: "tulnad_sid",
    insert: "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
    lookup: "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
    remove: "DELETE FROM sessions WHERE token_hash = ?",
    purge: "DELETE FROM sessions WHERE expires_at <= ?",
  },
  captain: {
    cookie: "tulnad_csid",
    insert: "INSERT INTO captain_sessions (token_hash, captain_id, expires_at) VALUES (?, ?, ?)",
    lookup: "SELECT c.* FROM captain_sessions s JOIN captains c ON c.id = s.captain_id WHERE s.token_hash = ? AND s.expires_at > ?",
    remove: "DELETE FROM captain_sessions WHERE token_hash = ?",
    purge: "DELETE FROM captain_sessions WHERE expires_at <= ?",
  },
  // Management sessions are created/expired in adminAuth.mjs; this lookup lets the WebSocket hub authenticate them.
  admin: {
    cookie: "tulnad_asid",
    lookup: "SELECT a.* FROM admin_sessions s JOIN admin_users a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ? AND a.status = 'ACTIVE'",
    remove: "DELETE FROM admin_sessions WHERE token_hash = ?",
    purge: "DELETE FROM admin_sessions WHERE expires_at <= ?",
  },
};
export const sessionCookieName = (role) => ROLES[role].cookie;

/**
 * Starts a session. remember=false gives a browser-session cookie with a 12-hour server-side expiry.
 */
export async function startSession(req, res, role, accountId, { remember = true } = {}) {
  const r = ROLES[role];
  const token = crypto.randomBytes(32).toString("base64url");
  const ttlMs = remember ? SESSION_DAYS * 86400_000 : 12 * 3600_000;
  await sql(r.insert).run(sha256(token), accountId, now() + ttlMs);
  appendCookie(res, cookie(req, r.cookie, token, remember ? SESSION_DAYS * 86400 : null));
}
export async function endSession(req, res, role) {
  const r = ROLES[role];
  const token = parseCookies(req.headers.cookie)[r.cookie];
  if (token) await sql(r.remove).run(sha256(token));
  appendCookie(res, cookie(req, r.cookie, "", 0));
}
export async function sessionAccount(req, role) {
  const r = ROLES[role];
  const token = parseCookies(req.headers.cookie)[r.cookie];
  if (!token) return null;
  return await sql(r.lookup).get(sha256(token), now()) || null;
}
export async function requireCustomer(req) {
  const user = await sessionAccount(req, "customer");
  if (!user) throw new HttpError(401, "Please log in to continue.");
  if (user.status === "SUSPENDED") throw new HttpError(403, "Your Tulnad account is suspended. Please contact support.", { code: "ACCOUNT_SUSPENDED" });
  return user;
}
export async function requireCaptain(req) {
  const captain = await sessionAccount(req, "captain");
  if (!captain) throw new HttpError(401, "Please log in to your captain account.");
  return captain;
}
/** Management endpoints use a shared admin key (header X-Admin-Key). */
export function requireAdmin(req) {
  const given = String(req.headers["x-admin-key"] || "");
  const a = Buffer.from(sha256(given));
  const b = Buffer.from(sha256(config.adminKey));
  if (!given || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, "Management key required.");
}

setInterval(async () => {
  try {
    await sql(ROLES.customer.purge).run(now());
    await sql(ROLES.captain.purge).run(now());
    await sql(ROLES.admin.purge).run(now());
  } catch (err) {
    console.error("session cleanup failed:", err.message);
  }
}, 10 * 60 * 1000).unref();
