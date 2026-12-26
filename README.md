# TULNAD: Coastal Karnataka's Ride-Hailing Platform

**TULNAD** (`TulnadAuto`) is a ride-hailing platform for **Tulunad**: Mangaluru, Udupi, Manipal, Surathkal and Kasaragod. It has three websites that share one backend:

| App | Folder | Who it's for |
| :--- | :--- | :--- |
| **Customer website** | [`Customer/`](Customer/) | Riders: book Bike/Auto/Car rides, track the captain live, pay, rate, manage saved places |
| **Captain website** | [`captain/`](captain/) | Bike, Auto and Car captains: register and get verified, go online, receive nearby ride requests, navigate, complete trips, track earnings ([captain/README.md](captain/README.md)) |
| **Management website** | [`management/`](management/) | Tulnad staff: live operations, dispatch, captain verification, customers, pricing, finance, promotions, support and SOS, notifications, staff roles ([management/README.md](management/README.md)) |
| **Shared backend** | [`server/`](server/) | One Node.js server: REST API, WebSocket real-time hub, ride dispatch engine, SQLite database and file storage |
| **Shared code** | [`shared/`](shared/) | Fare formula, distance helpers and the Google Maps loader, used by the server and the websites |

> Supporting documentation: [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [API](docs/API.md) · [Google Maps](docs/GOOGLE_MAPS.md) · [Deployment](docs/DEPLOYMENT.md) · [Captain app](captain/README.md) · [Management app](management/README.md)

---

## 1. How the websites connect

All three websites talk to the **same server, database and booking records**. A booking created on the Customer website is the same row the Captain website accepts, updates and completes, and the Management website watches and manages. Every status change is pushed over WebSockets to the customer, the captain and staff (`/ws?role=admin`).

Fares, vehicle categories, dispatch settings and promotions are set in the Management website and stored in the database. The server applies them to every quote, booking, dispatch and final fare.

```mermaid
sequenceDiagram
  participant C as Customer website
  participant S as Shared server (server/)
  participant K as Captain website
  C->>S: POST /api/bookings (pickup + destination coordinates, vehicle)
  S->>S: Create booking (TN######), find nearby eligible captains
  S-->>K: ws ride.offer (pickup, destination, distances, earnings)
  K->>S: POST /api/captain/offers/:id/accept
  S->>S: Atomic assignment (only one captain can win)
  S-->>C: ws booking.updated (captain, vehicle, live location, trip OTP)
  K->>S: GPS fixes (ws location), every ~4 s while moving
  S-->>C: ws captain.location (live position on the customer's map)
  K->>S: arrived → verify OTP → start → complete
  S->>S: Final fare from the GPS trail, commission, captain earnings
  S-->>C: ws booking.updated (RIDE_COMPLETED, final fare) → customer rates
```

**Ride statuses** (validated by the server): `REQUEST_RECEIVED → ACCEPTED → ARRIVING_AT_PICKUP → ARRIVED_AT_PICKUP → CUSTOMER_VERIFIED → RIDE_STARTED → RIDE_COMPLETED`, or `CANCELLED`. `SCHEDULED` rides are released for dispatch shortly before pickup time.

---

## 2. Implementation status

### Implemented (full stack, tested)
- **Customer accounts:** register, log in with password or OTP (demo SMS), HttpOnly sessions, profile.
- **Saved places:** CRUD, map pin, validated photo uploads stored per customer.
- **Real bookings:**
  - The server recalculates the fare and validates coordinates and the service area.
  - Duplicate requests are refused (request key, plus one open booking per customer).
  - Scheduled rides are supported.
- **Dispatch:** automatic notifications to nearby captains (by vehicle category, radius, verification status, availability and GPS freshness). Sequential or batch, with offer timeouts and re-dispatch.
- **Available-requests board:** captains can also accept any open request at any distance. They see the pickup distance, ETA, trip and earnings, with an "Outside your service radius" badge; distance never blocks Accept, and all other eligibility checks still apply.
- **Atomic ride assignment:** concurrency-tested. Exactly one of several simultaneous accepts wins.
- **Captain registration:** mobile OTP, vehicle, identity and document uploads, then a management verification workflow (approve, reject, suspend).
- **Captain login:** OTP or password, remember me, forgot password. Separate captain sessions, so customers can't reach captain APIs.
- **Captain availability:** online/offline with **real browser GPS**, blocked mid-ride, automatic offline when GPS goes silent.
- **Live ride flow:** real-time ride requests with countdown, accept/reject, live GPS streamed to the customer, GPS-checked arrival, trip OTP, start, complete, final fare from the GPS trail.
- **Cancellations:** with reasons and a fee policy. A captain cancellation re-dispatches the ride to another captain.
- **Ratings and chat:** customer ratings, in-app customer–captain chat.
- **Captain money:** earnings, wallet ledger, payouts recorded by management, rule-based incentives, CSV statement.
- **Notification centre** for both roles: real-time, persistent, deduplicated, with browser notifications on the captain side.
- **Management website** (`management/`): staff accounts with six roles and configurable permissions, setup key, idle and absolute session expiry, audit log. Also: real-time dashboard and live map, dispatch console with manual offers, rides, captain verification and document review (Approved/Rejected/Expired), customers with PII masking and suspension, vehicle categories and pricing with preview and history, promotions applied to real bookings, finance with CSV export, payouts and refunds as a reference-confirmed workflow, support cases and SOS from both apps, audience notifications, and dispatch settings (radius, visibility, auto-dispatch, service areas). See [management/README.md](management/README.md).
- **Promotions and support on the Customer website:** live offers, promo codes checked by the server on the fare page, support cases with staff replies, and SOS that opens an urgent case.

### Partially implemented
- **Google Maps on the live-ride screens:**
  - The customer tracking map and the captain dashboard map are fully coded: markers, routes, ETAs, recentre and Navigate.
  - **They haven't been verified against the live Google API yet**, because the key line in `Customer/.env` is commented out.
  - Without a key, both apps show an honest no-map fallback (straight-line distances from real GPS).
- **OTP/SMS:** codes are shown on screen until an SMS provider (`SMS_PROVIDER`) is wired in.
- **Payments:** UPI, card and wallet are not connected to a gateway (no money moves online). Cash rides are recorded as cash collected. Captain payouts and customer refunds are a manual workflow: they are confirmed only when staff enter the bank/provider reference.
- **Calling:** numbers are masked and in-app chat works. Masked **calling** needs a telephony provider.
- **SOS:** opens an urgent support case with GPS for the Management website. Nothing is dispatched to emergency services automatically.
- **Email/SMS:** notifications are in-app only. Email and SMS are reported as "not configured"; staff password-reset codes are printed in the server log.
- **Customer wallet balance:** still a device-local demo feature.
- **Ratings of customers by captains:** not collected.

### Planned
- Payment gateway (UPI/cards) and automated bank payouts.
- SMS provider, masked calling and emergency-contact alerts.
- A native captain app for background GPS (browsers can't track a closed tab).
- Email provider, GST/tax reports and attachments on support cases.

---

## 3. Folder structure

```text
TulnadAuto/
├── README.md                  # This file
├── package.json               # Root scripts: install:all, dev, build, start, test
├── scripts/dev.mjs            # Runs server + Customer + Captain + Management dev servers together
├── docs/                      # Architecture, database, API, Google Maps, deployment
├── shared/                    # Used by the server AND the websites
│   ├── fare.js / fare.d.ts    # Single fare formula, haversine, road estimate
│   └── googleMaps.ts          # Google Maps loader, TULNAD map style, coloured marker icons
├── server/                    # Shared backend (Node.js ≥ 22.13, built-in SQLite, ws)
│   ├── index.mjs              # HTTP server, CSRF guard, routing, static hosting, WebSocket wiring
│   ├── lib/
│   │   ├── config.mjs         # All tunable rules (dispatch, fares, cancellation, incentives…)
│   │   ├── db.mjs             # SQLite schema (customers, captains, bookings, offers, ledger…)
│   │   ├── auth.mjs           # Passwords, OTPs, role-separated sessions, management key
│   │   ├── http.mjs           # Body parsing, validation, cookies, rate limiting
│   │   ├── files.mjs          # Upload validation (file signatures) and private storage
│   │   ├── realtime.mjs       # WebSocket hub (/ws), origin check, heartbeats
│   │   ├── rides.mjs          # Booking + dispatch + ride lifecycle + earnings engine
│   │   ├── notifications.mjs  # Persistent, deduplicated notifications + live push
│   │   ├── adminAuth.mjs      # Staff accounts, roles, permissions, admin sessions, audit
│   │   ├── settings.mjs       # Live platform settings (dispatch, visibility, service areas…)
│   │   ├── pricing.mjs        # Vehicle categories + server-side fare quotes
│   │   ├── promotions.mjs     # Promo validation, reservation, redemption
│   │   └── support.mjs        # Support cases + case events
│   ├── routes/
│   │   ├── customer.mjs       # /api/auth, /api/places, /api/bookings, /api/notifications
│   │   ├── captain.mjs        # /api/captain/*
│   │   ├── mgmt.mjs           # /api/mgmt/* (Management website)
│   │   └── admin.mjs          # /api/admin/* (legacy X-Admin-Key automation API)
│   ├── test/                  # End-to-end tests against a real server + throwaway database
│   └── data/                  # Runtime database + uploads (git-ignored)
├── Customer/                  # Customer website (React 18 + TypeScript + Vite)
│   ├── src/
│   │   ├── App.tsx            # Router, auth guard, pages (booking, fare, rides…)
│   │   ├── RideTracking.tsx   # Live ride tracking (real booking, captain GPS, OTP, chat, rating)
│   │   ├── realtime.ts        # Customer WebSocket client
│   │   ├── api.ts             # Typed API client (accounts, places, bookings, notifications)
│   │   ├── SavedPlaces.tsx, Landing.tsx, GoogleBookingMap.tsx, googleMaps.ts, …
│   │   └── assets/            # Tulunad cultural photography, vehicle photos
│   └── .env                   # VITE_GOOGLE_MAPS_API_KEY (git-ignored; shared with captain/)
├── captain/                   # Captain website (React 18 + TypeScript + Vite); see captain/README.md
└── management/                # Management website (React 18 + TypeScript + Vite); see management/README.md
```

---

## 4. Customer website pages

| Route | Page | Data |
| :--- | :--- | :--- |
| `#/` | Landing | Static |
| `#/login`, `#/register` | Accounts | `/api/auth/*` |
| `#/dashboard` | Home | Recent rides from `/api/bookings` |
| `#/book` | Book a Ride | Pickup/destination with coordinates (Places Autocomplete, saved places, GPS, or built-in coastal suggestions) |
| `#/fare` | Fare & payment | Server quote (`POST /api/bookings/quote`) with promo-code check; **Confirm** creates a real booking (`POST /api/bookings`) |
| `#/tracking` | Live ride | Real booking over WebSocket: searching, captain details + live GPS, trip OTP, chat, cancel, final fare, rating |
| `#/rides` | My Rides | `/api/bookings` (history; opens the live/receipt view) |
| `#/saved` | Saved Places | `/api/places` |
| `#/offers` | Offers | Live promotions (`/api/promotions/active`) |
| `#/support` | Help & Support | Support cases with staff replies (`/api/support/cases`) |
| `#/safety` | Safety & SOS | SOS with GPS (`POST /api/sos`) opens an urgent case |
| `#/profile`, `#/settings`, `#/wallet` | Account | Profile is stored on the server; wallet and settings toggles are demo |

---

## 5. Installation and running

Requirements: **Node.js 22.13 or newer** (built-in `node:sqlite`).

```bash
npm run install:all              # installs server/, Customer/, captain/ and management/ dependencies
cp Customer/.env.example Customer/.env   # then set VITE_GOOGLE_MAPS_API_KEY
npm run dev
```

`npm run dev` starts:
- **API + WebSockets:** http://localhost:5180
- **Customer website:** http://localhost:5173 (Vite picks the next free port if 5173 is busy)
- **Captain website:** http://localhost:5176
- **Management website:** http://localhost:5178. On first run, create the Super Admin with the setup key printed in the server log (or your `ADMIN_KEY`).

To try the full flow on one computer:
1. Register a captain on the Captain website.
2. Approve the captain in the Management website (Captains → the applicant → Approve).
3. Go online. The browser will ask to share your location.
4. In another browser profile or window, register a customer on the Customer website and book a ride near the captain's location.

---

## 6. Environment variables

| Variable | Where | Purpose |
| :--- | :--- | :--- |
| `VITE_GOOGLE_MAPS_API_KEY` | `Customer/.env` (read by both websites at build/dev time) | Google Maps JavaScript, Places, Directions, Geocoding |
| `PORT`, `TULNAD_DATA_DIR`, `COOKIE_SECURE`, `ADMIN_KEY`, `ALLOWED_ORIGINS` | Server | Core server settings. `ADMIN_KEY` is the Management setup key (and the legacy `/api/admin` key) |
| `ADMIN_IDLE_MIN` | Server | Staff session idle timeout in minutes (default 30; sessions also end after 12 h) |
| `REQUEST_VISIBILITY`, `REQUEST_VISIBILITY_KM`, `AUTO_DISPATCH` | Server | Defaults for board visibility and auto-dispatch (staff can change them live in Dispatch settings) |
| `SMS_PROVIDER` | Server | **Leave unset.** No SMS integration exists yet; setting it hides on-screen OTP codes without sending them |
| `DISPATCH_*`, `OFFER_TIMEOUT_SEC`, `SEARCH_TIMEOUT_SEC`, `LOCATION_FRESH_SEC`, `AUTO_OFFLINE_SEC`, `ARRIVAL_RADIUS_M`, `COMMISSION_RATE`, `FREE_CANCEL_SEC`, `CUSTOMER_CANCEL_FEE`, `SERVICE_*`, `INCENTIVE_*` | Server | Dispatch, ride and money rules (defaults in `server/lib/config.mjs`; full table in [captain/README.md](captain/README.md#13-environment-variables)) |
| `TULNAD_API_URL` | Vite (both websites) | Proxy target for `/api` and `/ws` in development |

Never commit real API keys or passwords. `.env` files and `server/data/` are git-ignored.

---

## 7. Security summary

- **Passwords and sessions:** scrypt password hashes. Sessions are 32-byte random tokens, stored hashed and sent as `HttpOnly; SameSite=Lax` cookies. Customers, captains and staff use **separate** session tables and cookies. Staff sessions are `SameSite=Strict` with 30-min idle and 12-h absolute expiry; staff permissions are checked on every `/api/mgmt` call, and sensitive actions are audited.
- **CSRF:** every state-changing request must carry `X-Tulnad-Client: web`. WebSockets check the `Origin` and require a valid session.
- **Authority:** the server owns every booking status, assignment, fare, OTP check and earnings calculation. Clients can only *request* transitions.
- **Data minimisation:** captains see only pickup/destination details before accepting. After assignment they get the customer's name and a masked phone number. The trip OTP is never sent to the captain. Only the last 4 digits of Aadhaar/PAN are stored.
- **Uploads:** type allowlist, size limits and file-signature checks. Files are stored outside the web root and served only to their owner, or to staff with the `documents.view` permission (each view is audited).
- **Rate limiting:** on logins and OTP requests.

---

## 8. Testing

```bash
npm test         # runs all server tests (46) against a real server with a throwaway database
npm run build    # type-checks and builds all three websites
```

See [captain/README.md §14](captain/README.md#14-testing) for what the tests cover. The full flow was also run in Chrome across both websites:
- captain registration and approval, going online, a customer booking, the request reaching the captain;
- accepting, live GPS to the pickup, OTP verification, starting, completing, the final fare and rating;
- network loss, GPS permission denied and role separation;
- Management website: setup, captain approval, live map, pricing change → customer quote, a ride reaching Rides and the Dashboard, a promotion reaching the Customer Offers page, a customer case reaching Support, mobile layout.

---

## 9. Deployment

`npm run build && npm start` serves everything from one Node process:
- Customer website at `/`
- Captain website at `/captain/`
- Management website at `/management/`
- the API at `/api`
- WebSockets at `/ws`

Put it behind HTTPS with WebSocket upgrades enabled, set `COOKIE_SECURE=true` and a strong `ADMIN_KEY`, and keep `TULNAD_DATA_DIR` on a persistent, backed-up volume. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
