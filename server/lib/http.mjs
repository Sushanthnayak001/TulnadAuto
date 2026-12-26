// HTTP helpers: errors, body parsing, JSON responses, cookies, input validation.
import { config } from "./config.mjs";

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const now = () => Date.now();

export function readBody(req, limit, tooLargeMessage = "Request is too large.") {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] || 0);
    if (declared > limit) {
      reject(new HttpError(413, tooLargeMessage));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, tooLargeMessage));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function readJson(req) {
  const type = String(req.headers["content-type"] || "");
  if (!type.includes("application/json")) throw new HttpError(415, "Expected JSON.");
  const buf = await readBody(req, config.limits.jsonBytes);
  try {
    const value = JSON.parse(buf.toString("utf8") || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new HttpError(400, "Malformed JSON.");
  }
}

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

export function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        /* ignore malformed cookie */
      }
    }
  }
  return out;
}

export function isSecure(req) {
  return config.cookieSecure || req.headers["x-forwarded-proto"] === "https";
}

/** maxAgeSec === null → browser-session cookie (cleared when the browser closes). */
export function cookie(req, name, value, maxAgeSec) {
  return [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    maxAgeSec === null ? "" : `Max-Age=${maxAgeSec}`,
    isSecure(req) ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

export function appendCookie(res, value) {
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", prev ? [].concat(prev, value) : value);
}

/* ---------------- validation ---------------- */

export function cleanText(value, label, max, { required = true } = {}) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw new HttpError(400, `${label} must be text.`);
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (required && !text) throw new HttpError(400, `${label} is required.`);
  if (text.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer.`);
  return text;
}
export function cleanEmail(value) {
  const email = cleanText(value, "Email", 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  return email;
}
export function cleanMobile(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (!/^[6-9]\d{9}$/.test(digits)) throw new HttpError(400, "Enter a valid 10-digit Indian mobile number.");
  return digits;
}
export function cleanPassword(value) {
  const password = typeof value === "string" ? value : "";
  if (password.length < 8 || password.length > 128) throw new HttpError(400, "Password must be 8 to 128 characters.");
  return password;
}
export function cleanCoords(lat, lng, { required = false, label = "Location" } = {}) {
  const has = (v) => v !== undefined && v !== null && v !== "";
  if (!has(lat) && !has(lng)) {
    if (required) throw new HttpError(400, `${label} needs map coordinates.`);
    return { lat: null, lng: null };
  }
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180) {
    throw new HttpError(400, `${label} coordinates are invalid.`);
  }
  return { lat: Math.round(la * 1e7) / 1e7, lng: Math.round(ln * 1e7) / 1e7 };
}
export const maskMobile = (m) => `+91 ${m.slice(0, 2)}XXX XX${m.slice(-3)}`;
export const formatMobile = (m) => `+91 ${m.slice(0, 5)} ${m.slice(5)}`;

/* Small in-memory limiter against password / OTP guessing. */
const buckets = new Map();
export function rateLimit(key, max, windowMs) {
  const t = now();
  const b = buckets.get(key);
  if (!b || b.reset < t) {
    buckets.set(key, { count: 1, reset: t + windowMs });
    return;
  }
  b.count += 1;
  if (b.count > max) throw new HttpError(429, "Too many attempts. Please wait a few minutes and try again.");
}
setInterval(() => {
  const t = now();
  for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k);
}, 10 * 60 * 1000).unref();
