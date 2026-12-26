// TULNAD shared backend: one server for the Customer and Captain websites.
//   REST API under /api (customer), /api/captain (captain), /api/admin (management)
//   WebSocket hub at /ws for live offers, ride status, GPS and chat
//   Dispatch loop that matches bookings to nearby eligible captains
//   In production, serves Customer/dist at / and captain/dist at /captain/
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { config } from "./lib/config.mjs";
import "./lib/db.mjs";
import { HttpError, sendJson } from "./lib/http.mjs";
import { attachRealtime, onClientMessage } from "./lib/realtime.mjs";
import { sql } from "./lib/db.mjs";
import { updateLocation, startDispatchLoop } from "./lib/rides.mjs";
import { customerRoutes } from "./routes/customer.mjs";
import { captainRoutes } from "./routes/captain.mjs";
import { adminRoutes } from "./routes/admin.mjs";
import { mgmtRoutes } from "./routes/mgmt.mjs";
import { loadSettings } from "./lib/settings.mjs";
import { seedCategories } from "./lib/pricing.mjs";
import { seedRolePermissions, needsSetup } from "./lib/adminAuth.mjs";

// Admin-managed data: default vehicle categories, default role permissions, saved setting overrides.
seedCategories();
seedRolePermissions();
loadSettings();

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

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  const url = new URL(req.url || "/", "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      // CSRF guard: state-changing requests must carry our custom header (a cross-site form can't).
      if (!["GET", "HEAD"].includes(req.method) && req.headers["x-tulnad-client"] !== "web") throw new HttpError(403, "Request blocked.");
      const handled = (await mgmtRoutes(req, res, url)) || (await adminRoutes(req, res, url)) || (await captainRoutes(req, res, url)) || (await customerRoutes(req, res, url));
      if (!handled) throw new HttpError(404, "Not found.");
    } else if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(res, url);
    } else {
      throw new HttpError(405, "Method not allowed.");
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? "Something went wrong on our side." : err.message, ...(err.extra || {}) });
    else res.end();
  }
});

// Captain GPS over WebSocket (REST /api/captain/location is the fallback).
onClientMessage((ws, msg) => {
  if (msg?.type !== "location" || ws.role !== "captain") return;
  const captain = sql("SELECT * FROM captains WHERE id = ?").get(ws.accountId);
  if (!captain) return ws.close();
  try {
    const result = updateLocation(captain, msg.data || {});
    ws.send(JSON.stringify({ type: "location.ack", data: result }));
  } catch (err) {
    ws.send(JSON.stringify({ type: "location.rejected", data: { message: err.message } }));
  }
});

attachRealtime(server);
startDispatchLoop();

server.listen(config.port, () => {
  console.log(`TULNAD API listening on http://localhost:${config.port}  (data: ${config.dataDir})`);
  console.log(`Dispatch: ${config.dispatch.strategy}, radius ${config.dispatch.radiusKm} km, offer timeout ${config.dispatch.offerTimeoutSec}s`);
  if (needsSetup()) console.log(`Management website: no admin accounts yet. Open the Management website and use this setup key to create the first Super Admin: ${config.adminKey}`);
  else if (config.adminKeyGenerated) console.log(`Automation key for this run (X-Admin-Key; set ADMIN_KEY to make it permanent): ${config.adminKey}`);
});

export { server };
