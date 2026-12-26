// Management accounts, roles, permissions, sessions and audit trail.
// Admin accounts are separate from customers and captains (own table, sessions and cookie), so a
// customer or captain session can never reach /api/mgmt.
import crypto from "node:crypto";
import { config } from "./config.mjs";
import { sql, tx } from "./db.mjs";
import { HttpError, now, parseCookies, cookie, appendCookie } from "./http.mjs";
import { sha256, newId, hashPassword } from "./auth.mjs";

export const COOKIE = "tulnad_asid";
const ABSOLUTE_MS = 12 * 3600_000;
const IDLE_MS = (Number(process.env.ADMIN_IDLE_MIN) || 30) * 60_000;

/** Every permission the Management website checks. */
export const PERMISSIONS = {
  "dashboard.view": "View dashboard & statistics",
  "live.view": "Live map: rides and captain locations",
  "rides.view": "View rides and dispatch history",
  "rides.manage": "Cancel rides, send manual offers",
  "dispatch.configure": "Configure dispatch, visibility & service areas",
  "captains.view": "View captains",
  "captains.verify": "Approve / reject captains and review documents",
  "captains.manage": "Suspend, reactivate and edit captains",
  "documents.view": "Open sensitive captain documents",
  "customers.view": "View customers (contact details masked)",
  "customers.pii": "See full customer phone numbers and emails",
  "customers.manage": "Suspend / reactivate customers",
  "pricing.view": "View vehicle categories & fares",
  "pricing.edit": "Edit vehicle categories & fares",
  "finance.view": "View finance, earnings & payouts",
  "finance.manage": "Commission, payouts and refunds",
  "promotions.manage": "Create and manage promotions",
  "support.view": "View support cases & SOS",
  "support.manage": "Assign, update and close support cases",
  "notifications.send": "Send notifications to customers / captains",
  "admins.manage": "Manage admin users, roles & permissions",
  "audit.view": "View the audit log",
};

export const ROLES = {
  SUPER_ADMIN: "Super Admin",
  OPERATIONS_MANAGER: "Operations Manager",
  CAPTAIN_MANAGER: "Captain Manager",
  CUSTOMER_SUPPORT: "Customer Support",
  FINANCE_MANAGER: "Finance Manager",
  REGIONAL_MANAGER: "Regional Manager",
};

const ALL = Object.keys(PERMISSIONS);
const DEFAULTS = {
  SUPER_ADMIN: ALL,
  OPERATIONS_MANAGER: ["dashboard.view", "live.view", "rides.view", "rides.manage", "dispatch.configure", "captains.view", "customers.view", "pricing.view", "support.view", "support.manage", "notifications.send", "audit.view"],
  CAPTAIN_MANAGER: ["dashboard.view", "live.view", "rides.view", "captains.view", "captains.verify", "captains.manage", "documents.view", "support.view", "notifications.send"],
  CUSTOMER_SUPPORT: ["dashboard.view", "live.view", "rides.view", "captains.view", "customers.view", "customers.pii", "customers.manage", "support.view", "support.manage"],
  FINANCE_MANAGER: ["dashboard.view", "rides.view", "pricing.view", "pricing.edit", "finance.view", "finance.manage", "promotions.manage", "captains.view"],
  REGIONAL_MANAGER: ["dashboard.view", "live.view", "rides.view", "rides.manage", "captains.view", "captains.verify", "customers.view", "support.view"],
};

export async function seedRolePermissions() {
  if ((await sql("SELECT COUNT(*) AS n FROM admin_role_permissions").get()).n) return;
  for (const [role, perms] of Object.entries(DEFAULTS)) for (const p of perms) await sql("INSERT INTO admin_role_permissions (role, permission) VALUES (?, ?)").run(role, p);
}
export const permissionsFor = async (role) =>
  role === "SUPER_ADMIN" ? ALL : (await sql("SELECT permission FROM admin_role_permissions WHERE role = ?").all(role)).map((r) => r.permission);

/** Replaces a role's permissions (Super Admin always keeps everything). */
export async function setRolePermissions(role, perms) {
  if (!ROLES[role]) throw new HttpError(404, "Unknown role.");
  if (role === "SUPER_ADMIN") throw new HttpError(400, "Super Admin always has every permission.");
  const clean = [...new Set(perms)].filter((p) => PERMISSIONS[p]);
  await tx(async () => {
    await sql("DELETE FROM admin_role_permissions WHERE role = ?").run(role);
    for (const p of clean) await sql("INSERT INTO admin_role_permissions (role, permission) VALUES (?, ?)").run(role, p);
  });
  return clean;
}

export const adminView = (a) => ({
  id: a.id, name: a.name, email: a.email, role: a.role, roleLabel: ROLES[a.role] || a.role, region: a.region, status: a.status,
  mustChangePassword: Boolean(a.must_change_password), createdAt: a.created_at, lastLoginAt: a.last_login_at,
});

/* ---------------- sessions ---------------- */
export async function startAdminSession(req, res, admin) {
  const token = crypto.randomBytes(32).toString("base64url");
  const t = now();
  await sql("INSERT INTO admin_sessions (token_hash, admin_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").run(sha256(token), admin.id, t + ABSOLUTE_MS, t);
  await sql("UPDATE admin_users SET last_login_at = ? WHERE id = ?").run(t, admin.id);
  // Browser-session cookie; the server enforces absolute + idle expiry.
  appendCookie(res, cookie(req, COOKIE, token, null).replace("SameSite=Lax", "SameSite=Strict"));
}
export async function endAdminSession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) await sql("DELETE FROM admin_sessions WHERE token_hash = ?").run(sha256(token));
  appendCookie(res, cookie(req, COOKIE, "", 0));
}

/** Resolves the signed-in admin (with permissions) or throws 401/403. */
export async function requireMgmt(req, permission = null) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) throw new HttpError(401, "Please sign in to the Management website.", { code: "NO_SESSION" });
  const hash = sha256(token);
  const s = await sql("SELECT * FROM admin_sessions WHERE token_hash = ?").get(hash);
  const t = now();
  if (!s || s.expires_at <= t || t - s.last_seen_at > IDLE_MS) {
    if (s) await sql("DELETE FROM admin_sessions WHERE token_hash = ?").run(hash);
    throw new HttpError(401, "Your session has expired. Please sign in again.", { code: "SESSION_EXPIRED" });
  }
  const a = await sql("SELECT * FROM admin_users WHERE id = ?").get(s.admin_id);
  if (!a || a.status !== "ACTIVE") throw new HttpError(401, "This admin account is disabled.", { code: "DISABLED" });
  if (t - s.last_seen_at > Math.min(60_000, IDLE_MS / 4)) await sql("UPDATE admin_sessions SET last_seen_at = ? WHERE token_hash = ?").run(t, hash); // activity keeps the session alive
  const admin = { ...a, permissions: await permissionsFor(a.role) };
  if (permission && !admin.permissions.includes(permission)) throw new HttpError(403, "You don't have permission to do that.", { code: "FORBIDDEN", permission });
  return admin;
}
export const can = (admin, permission) => admin.permissions.includes(permission);
export function requirePermission(admin, permission) {
  if (!can(admin, permission)) throw new HttpError(403, "You don't have permission to do that.", { code: "FORBIDDEN", permission });
}

/* ---------------- setup, accounts, password reset ---------------- */
export const needsSetup = async () => (await sql("SELECT COUNT(*) AS n FROM admin_users").get()).n === 0;

export async function createAdmin({ name, email, password, role, region = null, mustChange = false }) {
  if (!ROLES[role]) throw new HttpError(400, "Unknown role.");
  if (await sql("SELECT 1 FROM admin_users WHERE email = ?").get(email)) throw new HttpError(409, "An admin with this email already exists.");
  const id = newId();
  await sql("INSERT INTO admin_users (id, name, email, password_hash, role, region, status, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)")
    .run(id, name, email, await hashPassword(password), role, region, mustChange ? 1 : 0, now());
  return await sql("SELECT * FROM admin_users WHERE id = ?").get(id);
}

const RESET_TTL = 30 * 60_000;
/** Creates a reset token. Without an email provider the link is written to the server log for an operator. */
export async function issuePasswordReset(admin) {
  const token = crypto.randomBytes(24).toString("base64url");
  await sql("INSERT INTO admin_password_resets (token_hash, admin_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), admin.id, now() + RESET_TTL);
  // No email provider is integrated yet, so the code always goes to the server log (never silently dropped).
  // To add email: send `token` to admin.email here, then remove this log line.
  console.log(`[management] Password reset requested for ${admin.email}. Reset code (valid 30 min): ${token}`);
}
export async function consumePasswordReset(token) {
  const row = await sql("SELECT * FROM admin_password_resets WHERE token_hash = ?").get(sha256(String(token || "")));
  if (!row || row.expires_at < now()) throw new HttpError(400, "This reset code is invalid or has expired.");
  await sql("DELETE FROM admin_password_resets WHERE admin_id = ?").run(row.admin_id);
  return row.admin_id;
}

/* ---------------- audit ---------------- */
export async function audit(admin, action, target = null, details = {}) {
  await sql("INSERT INTO admin_audit (admin_id, admin_name, action, target, details_json, at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(admin?.id || null, admin?.name || "system", action, target, JSON.stringify(details), now());
}

setInterval(async () => {
  try {
    await sql("DELETE FROM admin_sessions WHERE expires_at <= ? OR last_seen_at <= ?").run(now(), now() - IDLE_MS);
    await sql("DELETE FROM admin_password_resets WHERE expires_at <= ?").run(now());
  } catch (err) {
    console.error("admin session cleanup failed:", err.message);
  }
}, 10 * 60 * 1000).unref();

export { config };
