# TULNAD Architecture

TULNAD is one platform with **three websites and one shared backend**.

```mermaid
flowchart LR
  subgraph Browsers
    CW["Customer website\nCustomer/ (React 18 + Vite)"]
    KW["Captain website\ncaptain/ (React 18 + Vite)"]
    MW["Management website\nmanagement/ (React 18 + Vite)"]
  end
  subgraph Server["Shared backend: server/ (Node.js ≥ 22.13)"]
    API["REST API\n/api, /api/captain, /api/mgmt"]
    WS["WebSocket hub\n/ws?role=customer|captain|admin"]
    DISPATCH["Dispatch engine\n(tick every 1 s)"]
  end
  DB[("PostgreSQL\nDATABASE_URL (server/.env)")]
  FILES[("Private uploads\nserver/data/uploads/")]
  G["Google Maps Platform\n(client-side)"]
  CW <-->|fetch + cookies| API
  KW <-->|fetch + cookies| API
  CW <-->|live booking + captain GPS| WS
  KW <-->|offers, ride updates, GPS| WS
  MW <-->|fetch + staff cookie| API
  MW <-->|ops events, captain GPS| WS
  API --> DB
  DISPATCH --> DB
  DISPATCH --> WS
  API --> FILES
  CW --> G
  KW --> G
```

## Components

| Part | Location | Responsibility |
| :--- | :--- | :--- |
| Customer website | `Customer/src` | Booking, fare estimate, live tracking, ride history, saved places, accounts |
| Captain website | `captain/src` | Registration and verification, online/offline with GPS, ride requests, active ride, earnings, ratings, notifications, support |
| Management website | `management/src` | Staff console: dashboard, live map, dispatch, rides, captains, customers, pricing, finance, promotions, support, notifications, settings, roles, audit |
| Staff auth & settings | `server/lib/adminAuth.mjs`, `settings.mjs` | Staff accounts, roles, permissions, sessions, audit; live platform settings applied to the running config |
| Pricing & promotions | `server/lib/pricing.mjs`, `promotions.mjs` | Vehicle categories, server-side quotes (night/peak/surge/area multipliers, waiting, minimum fare), promo reserve/redeem/release |
| Support | `server/lib/support.mjs` | Cases and case events for both apps and SOS |
| Shared code | `shared/` | `fare.js` (the one fare formula, haversine, road estimate) and `googleMaps.ts` (loader, style, markers) |
| HTTP entry | `server/index.mjs` | CSRF guard, routing, error handling, static hosting of the three built websites, WebSocket wiring |
| Ride engine | `server/lib/rides.mjs` | Booking creation, candidate search, offers, atomic accept, transitions, GPS trail, cancellation, final fare, ledger, incentives |
| Real-time hub | `server/lib/realtime.mjs` | Cookie-authenticated WebSockets, origin check, heartbeats, per-account fan-out |
| Persistence | `server/lib/db.mjs` | Schema and transactions (`BEGIN IMMEDIATE`) |

## Key design decisions

- **One backend.** The original customer backend (`Customer/server`) was moved to `server/` and extended. Customer endpoints and their tests are unchanged.
- **Server authority.** Clients *request* actions. The server validates every status transition, the assignment, OTPs, GPS distances and fares, and computes the money.
- **Atomic assignment.** A conditional `UPDATE … WHERE status='REQUEST_RECEIVED' AND captain_id IS NULL` inside an immediate transaction, so only one captain can win a booking.
- **Polling dispatch loop + push.** A 1-second tick expires offers, releases scheduled rides, dispatches searching bookings and sets silent captains offline. Results are pushed over WebSockets, and a reconnecting client refetches its state.
- **Role-separated identity.** Customers (`users`, `sessions`, cookie `tulnad_sid`) and captains (`captains`, `captain_sessions`, cookie `tulnad_csid`) are separate. Staff use `admin_users`, `admin_sessions` and cookie `tulnad_asid`, with per-role permissions checked on every call. The `X-Admin-Key` header remains only for the legacy automation API.
- **Admin-managed rules, server-enforced.** Fares, categories, dispatch radius, visibility, auto-dispatch and service areas are edited in Management, stored in the database and applied by the server. Clients only show estimates.
- **Flexible radius rule.** The matching radius decides automatic notifications only. Captains can accept open requests at any distance from the board; all other eligibility checks still apply.
- **Honest degradation.** When Google Maps is unavailable, both apps say so and show distances computed from real GPS. Nothing is simulated.

## Known limits

- One Node process (in-memory WebSocket registry and rate limiter). The PostgreSQL database already supports several backend instances; scaling out also needs pub/sub (for example Redis) for WebSocket fan-out and shared rate limits. See [DATABASE-CONNECTION-AND-INTEGRATION.md](DATABASE-CONNECTION-AND-INTEGRATION.md).
- Browser GPS stops when the captain's tab is closed or backgrounded on many phones. A native app is planned.
- SMS, email, payments and payouts, masked calling and emergency dispatch are not connected (see README §2). Payouts and refunds are recorded only when staff enter a real reference.
