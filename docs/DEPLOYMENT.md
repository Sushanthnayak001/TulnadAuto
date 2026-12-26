# TULNAD Deployment Guide

## 1. Prerequisites
- Node.js **22.13+** (built-in `node:sqlite`).
- A persistent disk for `TULNAD_DATA_DIR` (database + uploaded documents and photos).
- HTTPS termination that supports **WebSocket upgrades** (Nginx, Caddy or a cloud load balancer).

## 2. Build and run

```bash
npm run install:all
# set the production Google Maps key in Customer/.env (used by all three websites at build time)
npm run build                       # builds Customer/dist, captain/dist (/captain/) and management/dist (/management/)
COOKIE_SECURE=true ADMIN_KEY='<long random secret>' TULNAD_DATA_DIR=/var/lib/tulnad npm start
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
- [ ] `TULNAD_DATA_DIR` on a persistent, backed-up volume.
- [ ] Google Maps key restricted to your production origins and to the four APIs (Maps JS, Places, Directions, Geocoding).
- [ ] If the two websites are on different hostnames, put them in `ALLOWED_ORIGINS` and serve `/api` and `/ws` from each site's own origin, so cookies stay first-party.
- [ ] Before going live: integrate SMS and email providers, a payment gateway and payout provider, and emergency alerting. These are not implemented yet. Don't set `SMS_PROVIDER` until SMS sending is integrated.

## 5. Scaling note
The server keeps WebSocket connections and rate-limit counters in memory and uses SQLite. Run **one instance**. To scale out, move to Postgres, add Redis (pub/sub for WebSocket fan-out plus shared rate limits) and run the dispatch loop on a single leader.
