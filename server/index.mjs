// TULNAD shared backend: one server for the Customer, Captain and Management websites.
//   One central PostgreSQL database (DATABASE_URL in server/.env); the websites never connect to it directly.
//   REST API under /api (customer), /api/captain (captain), /api/mgmt and /api/admin (management)
//   WebSocket hub at /ws for live offers, ride status, GPS and chat
//   Dispatch loop that matches bookings to nearby eligible captains
//   In production, serves Customer/dist at / and captain/dist at /captain/
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { config } from "./lib/config.mjs";
import { sql, migrate, ping, maskUrl, closeDb } from "./lib/db.mjs";
import { HttpError, sendJson } from "./lib/http.mjs";
import { attachRealtime, onClientMessage } from "./lib/realtime.mjs";
import { updateLocation, startDispatchLoop } from "./lib/rides.mjs";
import { customerRoutes } from "./routes/customer.mjs";
import { captainRoutes } from "./routes/captain.mjs";
import { adminRoutes } from "./routes/admin.mjs";
import { mgmtRoutes } from "./routes/mgmt.mjs";
import { loadSettings } from "./lib/settings.mjs";
import { seedCategories } from "./lib/pricing.mjs";
import { seedRolePermissions, needsSetup } from "./lib/adminAuth.mjs";

// Connect, then bring the schema up to date before anything reads or writes.
try {
  const info = await ping();
  console.log(`Database: connected to ${maskUrl(config.database.url)} (PostgreSQL ${info.version}, database "${info.db}"${config.database.schema !== "public" ? `, schema "${config.database.schema}"` : ""})`);
  const { version } = await migrate();
  console.log(`Database: schema at migration ${version}`);
} catch (err) {
  console.error(`\nTULNAD cannot start: could not connect to or prepare the database at ${maskUrl(config.database.url)}.\n  ${err.message}\n`);
  process.exit(1);
}

// Admin-managed data: default vehicle categories, default role permissions, saved setting overrides.
await seedCategories();
await seedRolePermissions();
await loadSettings();

const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2",
};

function serveStatic(res, url) {
  const app = ["captain", "management"].find((a) => url.pathname === `/${a}` || url.pathname.startsWith(`/${a}/`)) || "customer";
  const root = config.dist[app];
  if (!fs.existsSync(root)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`The ${app} website isn't built yet. Run its build, or use the dev servers.`);
    return;
  }
  const rel = app === "customer" ? url.pathname : url.pathname.slice(app.length + 1) || "/";
  let file = path.resolve(root, "." + decodeURIComponent(rel));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, "index.html");
  res.writeHead(200, {
    "Content-Type": STATIC_TYPES[path.extname(file)] || "application/octet-stream",
    "Cache-Control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
  });
  fs.createReadStream(file).pipe(res);
}

// Database errors that reach a request: constraint violations become 4xx answers, connection loss a 503.
// Messages never include SQL, parameters or the connection string.
function dbErrorToHttp(err) {
  if (err instanceof HttpError || !err?.code) return err;
  if (err.code === "23505") return new HttpError(409, "That record already exists.");
  if (err.code === "23503") return new HttpError(409, "A related record is missing or still in use.");
  if (err.code === "23514" || err.code === "22P02" || err.code === "22003") return new HttpError(400, "Some of the values aren't valid.");
  if (err.code === "57014") return new HttpError(503, "The database took too long to answer. Please try again.");
  if (/^08|^57P0|^53/.test(err.code) || ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND"].includes(err.code)) {
    console.error("database unavailable:", err.code, err.message);
    return new HttpError(503, "The service is temporarily unavailable. Please try again shortly.");
  }
  return err;
}

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  const url = new URL(req.url || "/", "http://localhost");
  try {
    if (url.pathname === "/api/health" && req.method === "GET") {
      // Connectivity check for monitoring. Reveals no host names or credentials.
      try {
        await ping();
        sendJson(res, 200, { ok: true, database: "connected" });
      } catch {
        sendJson(res, 503, { ok: false, database: "unreachable" });
      }
    } else if (url.pathname.startsWith("/api/")) {
      // CSRF guard: state-changing requests must carry our custom header (a cross-site form can't).
      if (!["GET", "HEAD"].includes(req.method) && req.headers["x-tulnad-client"] !== "web") throw new HttpError(403, "Request blocked.");
      const handled = (await mgmtRoutes(req, res, url)) || (await adminRoutes(req, res, url)) || (await captainRoutes(req, res, url)) || (await customerRoutes(req, res, url));
      if (!handled) throw new HttpError(404, "Not found.");
    } else if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(res, url);
    } else {
      throw new HttpError(405, "Method not allowed.");
    }
  } catch (caught) {
    const err = dbErrorToHttp(caught);
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? "Something went wrong on our side." : err.message, ...(err.extra || {}) });
    else res.end();
  }
});

// Captain GPS over WebSocket (REST /api/captain/location is the fallback).
onClientMessage(async (ws, msg) => {
  if (msg?.type !== "location" || ws.role !== "captain") return;
  try {
    const captain = await sql("SELECT * FROM captains WHERE id = ?").get(ws.accountId);
    if (!captain) return ws.close();
    const result = await updateLocation(captain, msg.data || {});
    ws.send(JSON.stringify({ type: "location.ack", data: result }));
  } catch (err) {
    ws.send(JSON.stringify({ type: "location.rejected", data: { message: err.message } }));
  }
});

attachRealtime(server);
startDispatchLoop();

// A failed background database call must be logged, not take the whole server down.
process.on("unhandledRejection", (err) => console.error("unhandled rejection:", err));
// Close the HTTP server and database pool cleanly on Ctrl+C / container stop.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close();
    closeDb().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

server.listen(config.port, async () => {
  console.log(`TULNAD API listening on http://localhost:${config.port}  (uploads: ${config.uploadDir})`);
  console.log(`Dispatch: ${config.dispatch.strategy}, radius ${config.dispatch.radiusKm} km, offer timeout ${config.dispatch.offerTimeoutSec}s`);
  if (await needsSetup()) console.log(`Management website: no admin accounts yet. Open the Management website and use this setup key to create the first Super Admin: ${config.adminKey}`);
  else if (config.adminKeyGenerated) console.log(`Automation key for this run (X-Admin-Key; set ADMIN_KEY to make it permanent): ${config.adminKey}`);
});

export { server };
