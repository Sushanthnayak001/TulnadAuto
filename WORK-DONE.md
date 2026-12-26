# TULNAD: what has been done

A record of everything built in this project so far, in the order it was done, plus the current state, what is still open and how to check it yourself. Setup instructions are in [README.md](README.md); technical details are in [`docs/`](docs/).

Last updated: 27 Dec 2026.

---

## At a glance

| Area | State |
| :--- | :--- |
| Customer website (`Customer/`) | Built and connected to the backend |
| Captain website (`captain/`) | Built and connected to the same backend |
| Management website (`management/`) | Built and connected to the same backend |
| Shared backend (`server/`) | Node.js + PostgreSQL, REST API, WebSockets, dispatch engine |
| Database | PostgreSQL. **Your hosted database isn't connected yet**: `server/.env` still holds the placeholder `DATABASE_URL`. A local database works (`cd server && npm run db:local`) |
| Google Maps | A key is in `Customer/.env`, but Google refuses Places, Geocoding and Directions for its project (see [Open items](#open-items)) |
| Automated tests | 60 / 60 backend tests pass; 16 / 16 browser checks pass; all three websites build |
| GitHub | Commit `27f2000` is pushed to `main`. **Everything from the database work onwards is not committed yet** |

---

## Work completed, step by step

### 1. Project folder
All the original code was moved into the `Customer/` folder.

### 2. Landing page
The TULNAD landing page was recreated from the reference design. It has coastal Karnataka imagery, Bike/Auto/Car services, safety and support sections, and Login and Register.

### 3. Saved Places
Saved Places became fully functional with a backend:
- create, edit and delete places;
- a map pin for each place;
- photo uploads that are checked and stored privately per customer.

### 4. Captain website (`captain/`)
A full website for Bike, Auto and Car captains, sharing one backend with the Customer website:
- **Registration:** mobile OTP, vehicle details, identity, document uploads, then verification by staff.
- **Login:** OTP or password, remember me, forgot password.
- **Going online:** online/offline with real browser GPS. Captains go offline automatically when GPS stops.
- **Ride requests:** live requests with a countdown, accept or reject, and atomic assignment so only one captain can win.
- **The ride:** live GPS shared with the customer, an arrival check, the customer's trip OTP, start, complete, and the final fare from the GPS trail.
- **Money:** earnings, wallet ledger, payouts, incentives, CSV statement.
- **Also:** notifications, chat with the customer, ratings, cancellations with re-dispatch.

### 5. Flexible radius rule
The matching radius now only decides who gets **automatic** notifications. Captains can still see and accept requests farther away. They see an "Outside your service radius" warning with the distance, ETA and earnings, and every other eligibility check still applies.

### 6. Management website (`management/`)
The staff operations website:
- **Access:**
  - First-run setup key that creates the Super Admin.
  - Six staff roles with configurable permissions.
  - Session timeouts and an audit log.
- **Operations:**
  - Live dashboard and map, a dispatch console with manual offers, and ride details with GPS trails.
  - Captain verification and document review (approve, reject, expire).
  - Customers, with phone and email masking and suspension.
- **Pricing and money:**
  - Vehicle categories and pricing, with a preview before saving and a change history.
  - Promotions applied to real bookings.
  - Finance: CSV exports, payouts confirmed only with a bank reference, and refunds.
- **People:**
  - Support cases and SOS from both apps.
  - Notifications to chosen audiences.
  - Dispatch settings: radius, visibility, auto-dispatch and service areas.

### 7. Super Admin setup key (question only)
Explained where the setup key comes from: your `ADMIN_KEY`, or a one-time key printed in the server log on first start. No project changes were made.

### 8. First push to GitHub
Commit `27f2000` ("TULNAD platform: shared backend, Customer, Captain and Management websites") was pushed to `main` on `Sushanthnayak001/TulnadAuto`. `.env` files, secrets and `server/data/` were not committed.

### 9. Real database (PostgreSQL)
The backend moved from a local SQLite file to PostgreSQL. All three websites read and write the same central database.
- **Schema and safety:**
  - Versioned migrations that only ever add; nothing is dropped automatically.
  - Money stored as exact numbers, plus foreign keys and checks.
  - Database rules that guarantee one active ride per captain, one accepted offer and one pending payout.
- **Consistency:** transactions for dispatch, assignment, payouts and refunds, so simultaneous actions can't double-book or double-pay.
- **Connection:**
  - `DATABASE_URL` lives only in `server/.env`, which is git-ignored.
  - The server refuses to start if it is missing or still the placeholder, and never prints the password.
  - `GET /api/health` reports whether the database is reachable.
- **Wallet:** the customer wallet moved from the browser to the database; wallet payments are debited at ride completion.
- **Tools:**
  - `npm run db:check` checks the connection.
  - `npm run db:local` runs a local database with no install.
  - `npm run db:import-sqlite` copies old SQLite data in. It reads the source only and refuses a non-empty target.
- **Tests:** each test run uses its own throwaway database, so real records are never touched.
- **Verification:** a copy of your existing SQLite data (users, captain, bookings, admin, categories) was imported and the server ran on it.
- **Docs:** [docs/DATABASE-CONNECTION-AND-INTEGRATION.md](docs/DATABASE-CONNECTION-AND-INTEGRATION.md).

### 10. Buttons, locations and fares
**Every button does something real:**
- Forgot password (one-time code) and change password now work.
- Settings shows real states: the browser's location permission, and emergency contacts saved to the account and included in SOS cases. Fake toggles were removed.
- The profile shows your real ride count; a fake rating was removed.
- "Share My Location" sends a map link of where you are.
- Pop-up `alert()` boxes were replaced by on-page messages.
- Buttons show loading and error states, and can't submit twice.

**Choosing locations:**
- **Ways to choose a point:** search, Enter to look up an address, tap the map, drag a pin, GPS, saved places, popular places, typed coordinates.
- **Stops and swap:** up to 2 stops (edit or remove), and swapping pickup and destination.
- **Coordinates:** every point is stored with coordinates, and trips start empty (no demo route).

**Coverage and routes:**
- If Google finds no road route, booking is blocked.
- A trip outside the service area is explained before confirming.
- If routing isn't available, the distance is clearly labelled "approximate". A route or ETA is never invented.

**Fares:**
- **One calculation, on the server:** every price on screen is a server quote, and prices sent by the browser are ignored.
- **Itemised breakdown:** base fare, distance, time, stops, each surcharge by name (night, peak, demand, area), minimum fare and platform fee.
- **Stored with the booking:** the quote is saved, so all three apps show the same amounts.
- **Pickup times:** come from captains who are actually online.

**Management pricing:**
- Everything is configurable, including the new per-stop charge and the platform fee (previously fixed at ₹5 in code).
- The preview includes a trip with a stop, and every change is recorded in the history.
- Each completed ride stores the fee it was charged, so past finance figures stay correct.

**Captain website:** stops are shown at the exact coordinates the customer chose.

**Database migrations:**
- 003 adds the per-stop charge and customer preferences.
- 004 adds the platform fee per booking.
- Both only add columns; existing data is unchanged.

**Docs:** [docs/LOCATIONS-FARES-AND-TESTING.md](docs/LOCATIONS-FARES-AND-TESTING.md).

---

## Test results (27 Dec 2026)

| Check | Result |
| :--- | :--- |
| `cd server && npm test` | **60 / 60 passed** (customers, captains, dispatch and radius, full ride lifecycle, management, database, locations and fares) |
| `npm run build` | Customer, Captain and Management all build with no TypeScript errors |
| Browser test (headless Chrome, isolated server, throwaway database) | **16 / 16 passed**, 0 console errors, no pop-ups, no sideways scrolling at 390 px phone width |

The browser test included one full booking: a triple-click on Confirm created exactly one booking, stored at the quoted ₹157 (base ₹45 + distance ₹70 + time ₹22 + stop ₹15 + platform fee ₹5).

Earlier rounds also browser-tested the full captain journey (registration through earnings) and the main Management journeys.

---

## Open items

1. **Google Maps APIs.**
   - **What happens now:** Google loads the map but refuses Places, Geocoding and Directions for the key in `Customer/.env` ("legacy API not enabled").
   - **Why:** the code uses Google's older Places Autocomplete and Directions services, which new Google Cloud projects can't enable.
   - **Options:** use a project that has them enabled, or move the code to **Places API (New)** and **Routes API**.
   - **Until then:** the site falls back to saved and popular places, GPS, coordinates and map taps, with fares labelled approximate.
   - **Not yet tested with a working key:** map taps, pin dragging, search and routes.
2. **Hosted database.** Put your PostgreSQL connection string in `server/.env` as `DATABASE_URL`, then run `cd server && npm run db:check`.
3. **Not connected yet (labelled as such in the apps):** SMS (codes are shown on screen), email, online payments, masked calling, emergency-services dispatch.
4. **Commit and push.** The work from step 9 onwards is local only.

---

## How to check it yourself

```bash
npm run install:all
cd server && npm run db:local      # local database, in its own terminal (or set DATABASE_URL in server/.env)
npm run dev                        # from the project root
npm test                           # backend tests
npm run build                      # builds all three websites
```

Websites in development:
- **Customer:** http://localhost:5173
- **Captain:** http://localhost:5176
- **Management:** http://localhost:5178
- **API:** http://localhost:5180

## Where to read more

| Topic | Document |
| :--- | :--- |
| Setup, features, folder structure | [README.md](README.md) |
| Architecture | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| API reference | [docs/API.md](docs/API.md) |
| Database tables | [docs/DATABASE.md](docs/DATABASE.md) |
| Database connection, migrations, backups, tests | [docs/DATABASE-CONNECTION-AND-INTEGRATION.md](docs/DATABASE-CONNECTION-AND-INTEGRATION.md) |
| Locations, fares and the latest test report | [docs/LOCATIONS-FARES-AND-TESTING.md](docs/LOCATIONS-FARES-AND-TESTING.md) |
| Google Maps setup | [docs/GOOGLE_MAPS.md](docs/GOOGLE_MAPS.md) |
| Deployment | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Captain website | [captain/README.md](captain/README.md) |
| Management website | [management/README.md](management/README.md) |
