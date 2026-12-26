# TULNAD Deployment Guide

## 1. Prerequisites
- Node.js **22.13+**.
- A **PostgreSQL 14+** database (hosted or self-managed). Put its connection string in `DATABASE_URL` (`server/.env` or the host's environment settings). See [DATABASE-CONNECTION-AND-INTEGRATION.md](DATABASE-CONNECTION-AND-INTEGRATION.md).
- A persistent disk for `TULNAD_DATA_DIR` (uploaded documents and photos; the database stores references to them).
- HTTPS termination that supports **WebSocket upgrades** (Nginx, Caddy or a cloud load balancer).

## 2. Build and run

```bash
npm run install:all
# set the production Google Maps key in Customer/.env (used by all three websites at build time)
npm run build                       # builds Customer/dist, captain/dist (/captain/) and management/dist (/management/)
# server/.env (or the host's environment): DATABASE_URL, COOKIE_SECURE=true, ADMIN_KEY, TULNAD_DATA_DIR
cd server && npm run db:check       # connects, applies migrations, prints row counts
npm start
```

One process serves:
- `/`: Customer website
- `/captain/`: Captain website
- `/management/`: Management website (first run: create the Super Admin with `ADMIN_KEY` as the setup key)
- `/api/*`: REST API
- `/ws`: WebSockets

## 3. Reverse proxy (Nginx example)

```nginx
location / {
  proxy_pass http://127.0.0.1:5180;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 75s;
}
```

## 4. Checklist
- [ ] `COOKIE_SECURE=true` (or forward `X-Forwarded-Proto: https`).
- [ ] Strong `ADMIN_KEY` (Management setup key). Never use the per-run key printed in development. After creating the Super Admin, create named staff accounts with the least-privileged role.
- [ ] Consider restricting `/management/` and `/api/mgmt/` to staff networks or a VPN at the proxy.
- [ ] `DATABASE_URL` set on the server only, TLS on (`sslmode=require`), automated backups and point-in-time recovery enabled, database network access limited to the backend.
- [ ] `TULNAD_DATA_DIR` (uploads) on a persistent volume, backed up together with the database.
- [ ] Google Maps key restricted to your production origins and to the four APIs (Maps JS, Places, Directions, Geocoding).
- [ ] If the two websites are on different hostnames, put them in `ALLOWED_ORIGINS` and serve `/api` and `/ws` from each site's own origin, so cookies stay first-party.
- [ ] Before going live: integrate SMS and email providers, a payment gateway and payout provider, and emergency alerting. These are not implemented yet. Don't set `SMS_PROVIDER` until SMS sending is integrated.

## 5. Scaling note
The server keeps WebSocket connections and rate-limit counters in memory. Run **one instance**. The PostgreSQL database is already shared-instance safe (write transactions are serialised with an advisory lock). To scale out, add Redis (pub/sub for WebSocket fan-out plus shared rate limits) and move uploads to object storage.
