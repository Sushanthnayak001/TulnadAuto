// WebSocket hub at /ws?role=customer|captain.
// Authentication reuses the HttpOnly session cookie of the requested role, and the Origin header
// must match the host (or ALLOWED_ORIGINS), which blocks cross-site WebSocket hijacking.
//
// Server → client messages: { type, data }
//   ride.offer, ride.offer.closed, booking.updated, captain.location, chat.message,
//   notification, presence.updated, hello
// Client → server messages:
//   { type: "location", data: { lat, lng, accuracy, heading, speed, timestamp } }   (captain only)
//   { type: "ping" }
import { WebSocketServer } from "ws";
import { config } from "./config.mjs";
import { sessionAccount } from "./auth.mjs";

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const clients = new Map(); // "role:id" -> Set<WebSocket>
let messageHandler = () => {};

export function onClientMessage(fn) {
  messageHandler = fn;
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (tests, tools) send no Origin; cookies still required
  try {
    const o = new URL(origin);
    if (o.host === req.headers.host) return true;
    if (config.allowedOrigins.includes(origin)) return true;
    // Development: the Vite dev servers proxy to the API, so the Origin is a localhost port.
    return ["localhost", "127.0.0.1"].includes(o.hostname) && ["localhost", "127.0.0.1"].includes(String(req.headers.host).split(":")[0]);
  } catch {
    return false;
  }
}

export function attachRealtime(server) {
  server.on("upgrade", async (req, socket, head) => {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname !== "/ws") return socket.destroy();
    const requested = url.searchParams.get("role");
    const role = requested === "captain" || requested === "admin" ? requested : "customer";
    let account = null;
    try {
      account = originAllowed(req) ? await sessionAccount(req, role) : null;
    } catch (err) {
      console.error("websocket auth failed:", err.message);
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    if (!account) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.role = role;
      ws.accountId = account.id;
      ws.isAlive = true;
      const key = `${role}:${account.id}`;
      if (!clients.has(key)) clients.set(key, new Set());
      clients.get(key).add(ws);
      ws.on("pong", () => (ws.isAlive = true));
      ws.on("message", (raw) => {
        ws.isAlive = true;
        let msg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg?.type === "ping") return safeSend(ws, { type: "pong", data: { at: Date.now() } });
        Promise.resolve()
          .then(() => messageHandler(ws, msg))
          .catch((err) => safeSend(ws, { type: "error", data: { message: err.message || "Message rejected." } }));
      });
      ws.on("close", () => {
        const set = clients.get(key);
        if (set) {
          set.delete(ws);
          if (!set.size) clients.delete(key);
        }
      });
      safeSend(ws, { type: "hello", data: { role, at: Date.now() } });
    });
  });

  // Heartbeat: drop connections that stop answering pings (e.g. phone lost network).
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        /* closed */
      }
    }
  }, 25_000).unref();
}

function safeSend(ws, message) {
  if (ws.readyState === 1) ws.send(JSON.stringify(message));
}

/** Sends an event to every open connection of one account. Returns how many sockets received it. */
export function emit(role, accountId, type, data) {
  const set = clients.get(`${role}:${accountId}`);
  if (!set) return 0;
  for (const ws of set) safeSend(ws, { type, data });
  return set.size;
}

/** Sends an event to every connected account of a role (lightweight signals only, never personal data). */
export function broadcast(role, type, data) {
  for (const [key, set] of clients) {
    if (!key.startsWith(`${role}:`)) continue;
    for (const ws of set) safeSend(ws, { type, data });
  }
}

export function isConnected(role, accountId) {
  return Boolean(clients.get(`${role}:${accountId}`)?.size);
}
