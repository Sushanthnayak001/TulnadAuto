# TULNAD Captain Website

The website for **Bike, Auto and Car captains** who drive with TULNAD. Captains register and get verified. Once approved they can go online with live GPS, receive nearby ride requests in real time, see the customer's pickup on a Google Map, run the trip (arrival → OTP → start → complete) and track their earnings.

The Captain website has **no backend of its own**. It talks to the same shared server (`../server`) as the Customer website, so both apps use the same bookings, the same database and the same real-time hub.

```
Customer website ──┐                   ┌── Captain website
  (book, track)    │   REST + WebSocket │   (accept, navigate, earn)
                   └──► server/ ◄───────┘
                        PostgreSQL · dispatch engine · /ws hub
```

---

## 1. Status at a glance

| Area | Status | Notes |
| :--- | :--- | :--- |
| Registration (personal, vehicle, identity, documents, submit) | ✅ Implemented | 4-step wizard; resumes where you left off |
| Mobile OTP verification | ✅ Implemented (demo SMS) | No SMS gateway yet: the code is shown on screen (`SMS_PROVIDER` unset) |
| Document uploads with preview, validation, re-upload | ✅ Implemented | JPG/PNG/WebP/PDF, checked by file signature on the server |
| Verification workflow (Pending → Approved/Rejected/Suspended → Active) | ✅ Implemented | Reviewed in the Management website ([management/README.md](../management/README.md)) |
| Login (mobile OTP, email + password), remember me, forgot password, logout | ✅ Implemented | Separate captain session cookie (`tulnad_csid`) |
| Role-based access | ✅ Implemented | Customer sessions get `401` on every captain endpoint (tested) |
| Online / offline with real browser GPS | ✅ Implemented | Blocked mid-ride; auto-offline after 10 min without GPS |
| Nearby matching (category, radius, status, availability, freshness) | ✅ Implemented | Sequential or batch dispatch, configurable. The radius only controls automatic notifications |
| Available-requests board: accept any open request, at any distance | ✅ Implemented | Shows pickup distance/ETA, trip, earnings and an "Outside your service radius" badge; Accept is never disabled by distance |
| Real-time ride requests with countdown, accept / reject, expiry | ✅ Implemented | WebSocket `ride.offer`; atomic assignment |
| Google Map with live position, pickup, destination, stops, road routes | ✅ Implemented, **not tested live** | Code complete; the Maps key in `Customer/.env` is commented out, so tests ran against the fallback view (see §6) |
| Customer details after assignment (masked phone), in-app chat | ✅ Implemented | Masked **calling** is planned (needs a telephony provider) |
| Arrive (GPS-checked) → trip OTP → start → complete | ✅ Implemented | Server validates every transition |
| Live GPS shared with the customer | ✅ Implemented | Customer map updates on each fix |
| Final fare from the GPS trail, commission, earnings ledger | ✅ Implemented | |
| Earnings dashboard, wallet, payouts, incentives, CSV statement | ✅ Implemented | Payouts are recorded by management; no bank API |
| Ratings & feedback | ✅ Implemented | |
| Notification centre (in-app, browser notifications, read/unread) | ✅ Implemented | Browser notifications need permission and only fire while the tab is open |
| Cancellation with reasons (captain and customer) | ✅ Implemented | Captain cancel re-dispatches to another captain |
| SOS | ⚠️ Partial | Logged with GPS for the safety team (visible in management console); no automatic call or SMS to emergency services |
| Support tickets | ⚠️ Partial | Captains can create tickets; there is no staff reply UI yet |
| Real payments (UPI/cards) and bank payouts | 🗓️ Planned | Online payment is demo-only; cash rides are real-world cash |
| Background GPS when the tab is closed | ❌ Not possible in a browser | Needs a native app; the UI tells captains to keep the tab open |

---

## 2. Folder structure

```
captain/
├── index.html                 # HTML shell, fonts, favicon
├── package.json               # React 18 + Vite 6 + TypeScript (same versions as Customer)
├── vite.config.ts             # /api and /ws proxy → :5180, envDir ../Customer (shared Maps key), base /captain/ in builds
├── tsconfig*.json
├── public/favicon.svg
└── src/
    ├── main.tsx               # Mounts <CaptainProvider><App/></CaptainProvider>
    ├── App.tsx                # Hash router + auth/verification gates
    ├── types/index.ts         # Captain, Offer, Ride, Earnings… types
    ├── services/
    │   ├── api.ts             # Typed REST client (captain + management APIs), upload validation
    │   ├── realtime.ts        # WebSocket client: auto-reconnect, heartbeat, offline/online handling
    │   └── maps.ts            # Reuses ../../shared/googleMaps.ts + Maps key; Google Maps navigation links
    ├── context/
    │   └── CaptainContext.tsx # Session, availability, GPS tracking, offers, active ride, notifications, toasts
    ├── hooks/useCountdown.ts  # Offer countdown
    ├── layouts/AppLayout.tsx  # Dark-teal sidebar, top bar (connection, GPS, online toggle, bell, profile)
    ├── components/
    │   ├── CaptainMap.tsx     # Google Map (markers, routes, recentre/fit) + honest no-map fallback
    │   ├── RidePanels.tsx     # New-request panel, active-ride panel, completion summary, chat, modals
    │   └── Common.tsx         # Brand, document uploader, form field, status labels
    ├── pages/
    │   ├── LoginPage.tsx      # OTP / password login, remember me, forgot password
    │   ├── RegisterPage.tsx   # 4-step application wizard + welcome screen
    │   ├── StatusPage.tsx     # Verification status + checklist
    │   ├── DashboardPage.tsx  # Map-first dashboard, stats, incentives
    │   ├── RidesPage.tsx      # Ride history + details/timeline
    │   ├── EarningsPage.tsx   # Earnings, wallet, payouts, incentives, ride breakdown, CSV statement
    │   ├── RatingsPage.tsx    # Rating summary + feedback
    │   ├── NotificationsPage.tsx
    │   ├── ProfilePage.tsx    # Profile, vehicle, documents, online/offline history, settings, logout
    │   ├── SupportPage.tsx    # FAQ, support tickets, SOS
    ├── assets/                # Tulunad cultural photos + vehicle photos (copied from Customer)
    └── styles/captain.css     # Captain design system (brand colours, responsive)
```

Shared code used by both websites and the server lives in `../shared/`:
- `shared/fare.js` (+ `fare.d.ts`): the single fare formula, haversine distance and road estimate.
- `shared/googleMaps.ts`: the Google Maps loader, map style and TULNAD marker icons.

---

## 3. Pages and routes (hash routing)

| Route | Page | Access |
| :--- | :--- | :--- |
| `#/login` | Login | Public |
| `#/register` | Application wizard (resumes for draft/rejected applications) | Public, or signed in with `DRAFT`/`REJECTED` status |
| `#/dashboard` | Map dashboard (or the status page while not approved) | Signed in |
| `#/status` | Application status | Signed in |
| `#/rides` | Ride history | Signed in |
| `#/earnings` | Earnings & wallet | Signed in |
| `#/ratings` | Ratings & feedback | Signed in |
| `#/notifications` | Notification centre | Signed in |
| `#/profile` | Profile, vehicle, documents, online history, settings | Signed in |
| `#/support` | Help, support & SOS | Signed in |
| `#/admin` | Redirects to the Management website (`/management/`) | — |

---

## 4. Authentication and verification

- **Separate accounts.** Captains live in the `captains` table, with sessions in `captain_sessions` and the cookie `tulnad_csid`. Customers use `users`, `sessions` and `tulnad_sid`. A customer account can never reach `/api/captain/*`, and a captain account can never reach customer bookings.
- **Registration** needs a valid mobile OTP (purpose `register`). Passwords are hashed with scrypt.
- **Remember me** off gives a browser-session cookie with a 12-hour server-side expiry. On, it's 30 days.
- **Forgot password** verifies a mobile OTP (purpose `reset`), sets the new password and signs out every session.
- **Statuses:**
  - `DRAFT`: the application isn't submitted yet.
  - `PENDING_VERIFICATION`: submitted and waiting for review.
  - `APPROVED`: approved by management.
  - `ACTIVE`: set automatically the first time the captain goes online.
  - `REJECTED`: the captain can edit and resubmit.
  - `SUSPENDED`: set by management.
- **Only `APPROVED`/`ACTIVE` captains** can go online or accept rides. The server enforces this; the UI just reflects it.
- **Required documents:**
  - **All categories:** profile photo, vehicle photo, driving licence, Aadhaar/ID, RC and insurance. PAN is optional.
  - **Auto and Car only:** commercial permit and fitness certificate.
- **Privacy:** only the **last 4 characters** of Aadhaar/ID and PAN numbers are stored.

---

## 5. Ride matching (server: `server/lib/rides.mjs`)

When a customer books, the booking is created with status `REQUEST_RECEIVED` and the dispatcher looks for **eligible captains**. A captain is eligible only if all of these are true:
- Online, with a GPS fix fresher than `LOCATION_FRESH_SEC` (default 90 s).
- Status `APPROVED` or `ACTIVE`.
- Vehicle category matches the booking: a Bike request never goes to Auto or Car captains.
- Within `DISPATCH_RADIUS_KM` (default 6 km) of the pickup.
- Not on an active ride, not already holding another offer, and not previously offered this booking.

The pickup must also be inside the service area (`SERVICE_RADIUS_KM`, default 120 km around Mangaluru).

Candidates are sorted nearest first:
- **Sequential** (default): one captain at a time.
- **Batch** (`DISPATCH_STRATEGY=batch`): up to `DISPATCH_BATCH_SIZE` captains at once, and the first to accept wins.

Each offer expires after `OFFER_TIMEOUT_SEC` (default 20 s). On reject or timeout, the next captain is tried at once. If nobody is found within `SEARCH_TIMEOUT_SEC` (default 180 s), the booking is cancelled by the system and the customer is told.

**The radius notifies; it never restricts.** `DISPATCH_RADIUS_KM` only decides who receives *automatic* ride notifications. Every online, eligible captain also sees an **Available requests** board (`GET /api/captain/requests/open`): all searching requests for their vehicle category, at any distance, nearest first. Each entry shows:
- the road distance and ETA to the pickup;
- the trip distance and duration;
- the estimated earnings;
- an `outsideRadius` flag, shown as **"Outside your service radius"**.

The captain decides whether a far pickup is worth it. Claiming (`POST /api/captain/requests/:bookingId/accept`) runs the **same eligibility checks and atomic assignment** as accepting an automatic offer:
- approved/active account;
- online;
- matching vehicle category;
- no active ride;
- the booking still searching and unassigned;
- not a ride this captain cancelled earlier.

Distance is never a reason to refuse. Claiming also releases any automatic offer the captain was holding for another booking, so that booking is re-dispatched. The board updates live through the `requests.changed` WebSocket signal (plus a 15 s refresh).

**Atomic assignment.** Accepting runs a single conditional update inside a `BEGIN IMMEDIATE` transaction:
`UPDATE bookings SET captain_id=?, status='ACCEPTED' … WHERE id=? AND status='REQUEST_RECEIVED' AND captain_id IS NULL`.
Only one captain can win. The others get `409` and a `ride.offer.closed` event. The simultaneous-accept test fires three accepts at once and checks that exactly one succeeds.

**Before acceptance** the captain sees only what's needed to decide: pickup/destination addresses and coordinates, stops, distances, ETA, estimated fare and earnings, cash/online and instructions. They don't see the customer's name or phone.

---

## 6. Google Maps

The captain map (`components/CaptainMap.tsx`) reuses the TULNAD Maps integration:
- **One loader:** the shared `shared/googleMaps.ts`.
- **One key:** `VITE_GOOGLE_MAPS_API_KEY` from `Customer/.env`, via Vite `envDir`.

**What the map shows:**
- **Markers:** captain in **blue** (live GPS, with an accuracy ring), pickup in **emerald**, destination in **red**, stops in **gold** (stop addresses are geocoded).
- **During an offer:** the road route from the captain to the pickup (solid), plus the trip route as a dashed preview, with distances and ETAs from Directions.
- **After acceptance:** the route to the pickup. **After the trip starts:** the route to the destination. It re-routes after the captain moves 150 m (at most every 20 s).
- **Controls:** zoom, recentre on my location, and fit the whole route.
- **Navigate:** **Navigate to pickup/destination** opens turn-by-turn directions in Google Maps.

**Required APIs:** Maps JavaScript, Places, Directions and Geocoding. Allow the captain origin in the key's referrer list, e.g. `http://localhost:5176/*`.

**When Maps can't load** (no key, auth failure, network), the dashboard does **not** pretend to be a map. It shows a labelled *relative-position view* instead:
- the captain's live GPS at the centre, and the customer's real pickup and destination coordinates plotted by direction and distance;
- distance and ETA estimates from straight-line distance × 1.35.

> ⚠️ In this repository the key line in `Customer/.env` is commented out, so the automated browser tests ran against this fallback view. The Google Maps code path is written but has **not yet been verified against the live Google API**. Uncomment the key (or add one) and open the captain dashboard to check it.

---

## 7. GPS tracking (`context/CaptainContext.tsx`)

- **When it runs:** GPS is requested on **Go online** (the browser asks for permission) and tracked only **while online or on an active ride**. It stops when the captain goes offline.
- **How it's sent:** through `watchPosition`. A fix is sent every 4 s while moving or every 15 m of movement. A fresh fix is also forced every 25 s when stationary, because `watchPosition` can go quiet.
- **Transport:** WebSocket `location` messages, falling back to `POST /api/captain/location` if the socket is down.
- **Server-side checks:**
  - coordinates in range;
  - accuracy no worse than 1.5 km;
  - timestamp no more than 30 s in the future or 2 min old;
  - out-of-order fixes dropped;
  - jumps over 2 km at more than 250 km/h rejected as glitches.
- **During a ride:** fixes are recorded in `ride_track`, streamed to the customer (`captain.location`), and used for the final distance.
- **Permission denied, or no answer:** the captain stays offline and sees why. The app gives up after 25 s, because the browser's own timeout doesn't start until permission is granted.
- **Background:** browsers can't track location in the background. The dashboard says so, and the server sets captains offline after `AUTO_OFFLINE_SEC` (default 10 min) without a fix, unless they're mid-ride.

---

## 8. Real-time (WebSocket `/ws?role=captain`)

- **Authentication:** the HttpOnly session cookie. The `Origin` header must match the host or `ALLOWED_ORIGINS`, which blocks cross-site WebSocket hijacking.
- **Heartbeats:** the server pings every 25 s. The client sends `ping` every 15 s and reconnects with backoff if nothing arrives for 35 s, or as soon as the browser reports `offline`/`online`.

| Direction | Event | Payload |
| :--- | :--- | :--- |
| server → captain | `ride.offer` | Offer (see §5) |
| server → captain | `ride.offer.closed` | `{ offerId, bookingId, reason: EXPIRED \| TAKEN \| CANCELLED \| CAPTAIN_OFFLINE \| CAPTAIN_BUSY }` |
| server → captain | `requests.changed` | `{ vehicle }`: the open-requests pool changed (no personal data); the board refetches |
| server → captain | `booking.updated` | Ride view (customer details only after assignment) |
| server → captain | `chat.message` | `{ id, bookingId, sender, body, createdAt }` |
| server → captain | `notification` | Notification row |
| server → captain | `presence.updated` / `account.updated` | Availability / account changes (e.g. approval) |
| server → captain | `location.ack` / `location.rejected` | Result of a GPS fix |
| captain → server | `location` | `{ lat, lng, accuracy, heading, speed, timestamp }` |
| captain → server | `ping` | Answered with `pong` |

The customer socket (`/ws?role=customer`) receives `booking.updated`, `captain.location`, `chat.message` and `notification`.

---

## 9. API used by this app

All endpoints are under `/api/captain`. State-changing requests need the header `X-Tulnad-Client: web` (CSRF guard).

| Method & path | Purpose |
| :--- | :--- |
| `GET /meta` | Languages, cities, ID types, document catalogue, offer timeout, commission rate |
| `POST /otp/request` `{mobile, purpose: register\|login\|reset}` | Send a code (returns `demoCode` while SMS isn't configured) |
| `POST /register` | Create the account (OTP required), starts a session |
| `POST /login` `{email, password, remember}` · `POST /otp/verify` `{mobile, code, remember}` | Log in |
| `POST /password/reset` `{mobile, code, password}` · `POST /logout` | Recovery, logout |
| `GET /me` · `PATCH /me` | Profile (address, city, language) |
| `PUT /vehicle` · `PATCH /verification` | Vehicle; licence + ID details (last 4 stored) |
| `PUT /documents/:type` (raw file body) · `GET /documents/:type/file` | Upload / view own documents |
| `POST /application/submit` | Submit for verification (checks required documents) |
| `GET /dashboard` | Today/week earnings, rides, rating, online minutes, wallet, incentives |
| `POST /availability` `{online, location}` · `POST /location` · `GET /availability/history` | Online/offline, GPS, history |
| `GET /offers` · `POST /offers/:id/accept` · `POST /offers/:id/reject` | Automatic ride requests (within the radius) |
| `GET /requests/open` · `POST /requests/:bookingId/accept` | Available-requests board: any distance, voluntary accept |
| `GET /rides/active` · `GET /rides?status=` · `GET /rides/:id` | Rides |
| `POST /rides/:id/arrived` · `/verify-otp` · `/start` · `/complete` · `/cancel` | Trip progress (server-validated) |
| `GET/POST /rides/:id/messages` | Chat |
| `GET /earnings` · `GET /earnings/statement.csv?from=&to=` | Earnings, ledger, payouts, CSV statement |
| `GET /ratings` · `GET /notifications` · `POST /notifications/read` | Ratings, notifications |
| `POST /sos` · `GET/POST /support` | Safety and support |

Management (`/api/admin`, header `X-Admin-Key`):
- `GET /overview`
- `GET /captains?status=` and `GET /captains/:id`
- `POST /captains/:id/status` (approve, reject, suspend)
- `GET /captains/:id/documents/:type/file` and `POST …/review`
- `POST /captains/:id/payout`
- `POST /announcements`

---

## 10. Database (shared, `server/lib/db.mjs`)

The captain tables live alongside the existing customer tables. There are no duplicate booking or customer tables.

| Table | Purpose |
| :--- | :--- |
| `captains` | Captain accounts, status, verification fields, rating totals |
| `captain_sessions` | Captain login sessions (hashed tokens) |
| `captain_vehicles` | One vehicle per captain (category, unique registration number) |
| `captain_documents` | Uploaded documents with review status |
| `captain_presence` | Online flag + latest GPS fix (live location) |
| `captain_availability_log` | Online/offline sessions (history, online hours) |
| `bookings` | **Shared** booking record used by both apps (status, coordinates, fares, OTP, earnings, rating) |
| `booking_events` | Status timeline / audit trail |
| `ride_offers` | Ride requests offered to captains (the dispatch log) |
| `ride_track` | GPS trail of the assigned captain during the ride |
| `booking_messages` | In-app chat |
| `captain_ledger` | Wallet entries: `EARNING`, `CASH_COLLECTED`, `INCENTIVE`, `CANCELLATION_COMPENSATION`, `PAYOUT` |
| `captain_payouts` | Payout records |
| `notifications` | Notification centre for both roles (deduplicated by key) |
| `sos_events`, `support_tickets` | Safety and support |

Relationships: `bookings.customer_id → users.id` and `bookings.captain_id → captains.id`. Every `captain_*` table points to `captains.id`, and the ride tables point to `bookings.id`.

---

## 11. Earnings

Everything comes from real backend records. Nothing is generated.

- **Final fare** is calculated by the server when the ride completes. It uses the shared formula, `shared/fare.js`, with:
  - **distance:** the GPS-trail distance (never less than the straight line from pickup to drop-off);
  - **time:** the actual trip time.
- **Commission** = `(fare − ₹5 platform fee) × COMMISSION_RATE` (default 15%).
- **Captain net** = fare − platform fee − commission.
- **Wallet ledger:**
  - Every ride: `EARNING +net`.
  - Cash rides: also `CASH_COLLECTED −fare`, because the captain already holds the cash, so the commission shows as owed.
- **Wallet balance:**
  - Positive: pending payout.
  - Negative: commission due on cash rides.
  - Management records payouts (`PAYOUT −amount`).
- **Incentives:** rule-based, from real completed rides:
  - 5 rides in a day → ₹50.
  - 30 rides in a week → ₹300.
  - Both are configurable, and each is paid once per period.
- **Late cancellations:** if a customer cancels after the free window (`FREE_CANCEL_SEC`, default 120 s) or after arrival, the fee (`CUSTOMER_CANCEL_FEE`, default ₹25) is credited to the captain as `CANCELLATION_COMPENSATION`.

---

## 12. Installation and running

Requirements: Node.js **22.13+**.

```bash
# from the repository root
npm run install:all      # server, Customer and captain dependencies
npm run dev              # API :5180 + Customer :5173 (or next free port) + Captain :5176
```

Or run the captain app on its own (the API must be running):

```bash
cd server && npm start
cd captain && npm run dev     # http://localhost:5176
```

Captains are verified in the **Management website** (http://localhost:5178 in development). On first run, create the Super Admin with the setup key printed in the server log (or your `ADMIN_KEY`).

---

## 13. Environment variables

The Captain website reads `VITE_GOOGLE_MAPS_API_KEY` from **`Customer/.env`**, the same key as the Customer website. All other settings belong to the server:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `5180` | API port |
| `DATABASE_URL` | (required) | PostgreSQL connection string, in `server/.env` |
| `TULNAD_DATA_DIR` | `server/data` | Uploaded documents and photos |
| `ADMIN_KEY` | random per run | Management console key (set a long random value in production) |
| `COOKIE_SECURE` | `false` | `true` behind HTTPS |
| `ALLOWED_ORIGINS` | – | Extra origins allowed to open WebSockets (comma separated) |
| `SMS_PROVIDER` | – | When unset, OTPs are returned to the UI (demo) |
| `DISPATCH_STRATEGY` | `sequential` | `sequential` or `batch` |
| `DISPATCH_RADIUS_KM` | `6` | Who gets **automatic** notifications (captains outside it can still accept from the board) |
| `DISPATCH_BATCH_SIZE` | `3` | Captains offered at once in batch mode |
| `OFFER_TIMEOUT_SEC` | `20` | Countdown for each ride request |
| `SEARCH_TIMEOUT_SEC` | `180` | Give up and cancel after this long |
| `LOCATION_FRESH_SEC` | `90` | GPS must be this recent to be matched |
| `AUTO_OFFLINE_SEC` | `600` | Set captains offline after this long without GPS |
| `ARRIVAL_RADIUS_M` | `300` | How close to the pickup "Arrived" requires |
| `COMMISSION_RATE` | `0.15` | Tulnad commission |
| `FREE_CANCEL_SEC` / `CUSTOMER_CANCEL_FEE` | `120` / `25` | Cancellation policy |
| `SERVICE_CENTER_LAT/LNG`, `SERVICE_RADIUS_KM` | Mangaluru, `120` | Service area |
| `INCENTIVE_DAILY_TARGET/BONUS`, `INCENTIVE_WEEKLY_TARGET/BONUS` | `5/50`, `30/300` | Incentive rules |

Never commit real keys or passwords. `.env` files are git-ignored.

---

## 14. Testing

```bash
npm test          # from the root: runs server/test/*.test.mjs against a real server + throwaway database
```

- **`server/test/customer.test.mjs`:** customer accounts and saved places (8 tests).
- **`server/test/rides.test.mjs`:** the full captain/customer flow (11 tests):
  - registration with OTP, documents, management approval, going online;
  - wrong category, search radius, rejection, timeout, duplicate requests and invalid bookings;
  - the complete ride lifecycle with live GPS, OTP, final fare, earnings, CSV statement and rating;
  - customer and captain cancellation, going offline, and role separation.
- **`server/test/openRequests.test.mjs`:** the radius notifies but never restricts (6 tests):
  - a far captain gets no automatic offer but sees the request with distance, ETA, trip and earnings, and can accept it;
  - wrong vehicle category, offline or unapproved captains are still refused;
  - a far claim racing a near captain's offer acceptance: exactly one wins;
  - a busy captain can't claim, and a captain can't reclaim a ride they cancelled.
- **`server/test/dispatch.test.mjs`:** edge cases (7 tests):
  - simultaneous accepts (batch mode), network disconnection and reconnection;
  - GPS validation and auto-offline, scheduled rides;
  - OTP login, remember me, forgot password and logout;
  - WebSocket origin and session checks.

A browser end-to-end run also drove both websites in Chrome, with emulated GPS, through all 14 platform scenarios plus network loss, GPS permission denied and role separation.

---

## 15. Deployment

1. `npm run build` at the root builds `Customer/dist` and `captain/dist`. The captain build uses base `/captain/`.
2. `npm start` runs the shared server:
   - Customer website at `/`
   - Captain website at `/captain/`
   - the API at `/api`
   - WebSockets at `/ws`
3. Put it behind HTTPS (Nginx/Caddy/load balancer) with WebSocket upgrade enabled, and set `COOKIE_SECURE=true`. Also set a strong `ADMIN_KEY`.
4. Set `DATABASE_URL` (PostgreSQL) and mount a persistent volume at `TULNAD_DATA_DIR` for uploaded documents. Back up both.
5. Add the production origin(s) to the Google Maps key's referrer restrictions **before** building.

If you host the two websites on different domains, add them to `ALLOWED_ORIGINS` and serve `/api` and `/ws` from the same origin as each site (for example with a reverse proxy), so the session cookies stay first-party.
