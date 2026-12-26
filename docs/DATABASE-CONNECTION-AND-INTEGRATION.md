# TULNAD AUTO: Database connection and integration

**Status:** The code is ready for PostgreSQL and has been tested against a real PostgreSQL 19 engine (PGlite). **Your hosted database is not connected yet.** `server/.env` still holds the placeholder. Connect it with [section 10](#10-setup-connect-your-database).

## 1. Technology choice

**PostgreSQL**, accessed with the `pg` (node-postgres) driver.

### What was there before

The backend used SQLite through `node:sqlite`, in a single file at `server/data/tulnad.db`:

- **Real data:** customers, captains, bookings, finance, promotions and support were already persisted. Only the customer wallet was a browser-side demo (see section 9).
- **Capability gaps:**
  - SQLite has no connection string, so the platform could not use a central database server.
  - It cannot be shared by more than one backend machine.
  - It stores money as floating point (`REAL`).

### Why PostgreSQL and not MongoDB

- **Relational records:** TULNAD's data is relational. Bookings link customers, captains, vehicles, offers, ledgers, payouts, refunds and promotions.
- **Atomic money and assignment changes:** completing a ride must update the booking, the promo redemption, the captain ledger and the wallet together.
- **Database-enforced rules:** constraints guarantee that a ride can't be assigned twice.
- **Exact money:** `NUMERIC` stores amounts exactly.

### Compatibility with the existing data

- **Schema:** all 33 SQLite tables and every column were carried over unchanged, and a script verified this column by column.
- **Existing data:** `npm run db:import-sqlite` copies your current data in one transaction. It was tested on a copy of your current database: every row imported and passed the new constraints.
- **Source file:** the SQLite file is only ever read and is kept as a backup. It is no longer used by the running server.

## 2. Architecture

```
Customer website  (Customer/,   Vite) ─┐
Captain website   (captain/,    Vite) ─┼─ HTTPS + WebSocket ─▶ Shared backend (server/) ─▶ One PostgreSQL database
Management website(management/, Vite) ─┘                       REST /api, /ws hub,         (DATABASE_URL)
                                                               dispatch loop
```

- **Frontends:** the three websites never connect to the database and never see its credentials. Every read and write goes through the backend API, which checks the session (customer, captain or staff role) and its permissions first.
- **Real-time updates:** the WebSocket hub sends change notifications only. Each event is emitted after the backend has written the change to PostgreSQL, and anything it displays is read from the database. Events cover bookings, assignments, ride status, captain presence, support cases and notifications.
- **Pricing and promotions:** read from the database for every quote. Management edits take effect on the next quote.
- **Uploaded files:** captain documents and saved-place photos are stored on disk in `TULNAD_DATA_DIR/uploads`, by default `server/data/uploads`. The database stores the reference (path, MIME type, version and review status).

## 3. Connection configuration

All settings live in **`server/.env`**. Only the backend reads it.

| Variable | Required | Meaning |
| :--- | :--- | :--- |
| `DATABASE_URL` | yes | `postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require` |
| `DATABASE_SSL` | no | Empty means follow `sslmode` in the URL. Without one, remote hosts use verified TLS and localhost uses none. Other values: `require` (verified TLS), `no-verify` (encrypted, certificate not checked), `disable` (local only). |
| `DB_POOL_MAX` | no | Connections per backend instance (default 10). Use `1` for the local PGlite database. |
| `DB_STATEMENT_TIMEOUT_MS` | no | Maximum query time (default 15000). |
| `DB_CONNECT_TIMEOUT_MS` | no | Maximum connection time (default 10000). |
| `DATABASE_SCHEMA` | no | Postgres schema to use (default `public`). |

Safeguards:

- **Git:** `server/.env` is git-ignored by the `.env` rule. `server/.env.example` holds placeholders only.
- **Start-up validation:** the server refuses to start, with a clear message, if `DATABASE_URL` is missing, still the placeholder, malformed, not `postgresql://`, or unreachable.
- **Logs:** the connection string is never printed in full. The password is masked, for example `postgresql://tulnad:****@db.example.com:5432/tulnad`, and query errors returned to browsers contain no SQL or credentials.
- **Environment precedence:** variables already set in the environment (for example by a hosting provider) override `server/.env`.
- **Frontend `.env` files:** the `ADMIN_KEY` line in `Customer/.env` is not read by the backend (it never was). Put `ADMIN_KEY` in `server/.env` if you want a fixed key.

## 4. Backend database access

`server/lib/db.mjs`:

- **`sql(text).get/all/run(...)`:** parameterised queries. Values are always sent separately from the SQL, so there's no string building with user input.
- **`tx(async () => …)`:** runs in a transaction on one dedicated connection. Every query inside it, including in called functions, uses that connection through `AsyncLocalStorage`. It rolls back on any error.
  - Write transactions take a transaction-scoped advisory lock, so they run one at a time across all backend instances. This is the same guarantee SQLite's `BEGIN IMMEDIATE` gave before.
  - Booking, dispatch, assignment, completion, wallet, payout and refund flows rely on it to stay race-free.
- **Connection pool:** pooled connections, with statement and connect timeouts and a handler that logs (rather than crashes on) a dropped idle connection.
- **Type conversion:** `BIGINT` and `NUMERIC` values reach JavaScript as numbers.
- **Error mapping:**

  | PostgreSQL error | HTTP response |
  | :--- | :--- |
  | Unique violation | 409 |
  | Foreign-key violation | 409 |
  | Check violation or bad input | 400 |
  | Timeout or connection loss | 503 |

- **Health check:** `GET /api/health` returns `{ ok, database: "connected" | "unreachable" }`, without host names.

## 5. Schema

Defined in **`server/lib/migrations.mjs`**. The types are:

| Data | PostgreSQL type |
| :--- | :--- |
| Money | `NUMERIC(12,2)` |
| Multipliers | `NUMERIC(6,3)` |
| Timestamps | `BIGINT`, epoch milliseconds |
| Coordinates and distances | `DOUBLE PRECISION` |
| IDs | UUID `TEXT`, or `BIGINT` identity |
| On/off flags | `INTEGER` 0/1, checked |

| Area | Tables |
| :--- | :--- |
| Customers | `users`, `sessions`, `otps`, `places`, `customer_wallet_ledger` |
| Captains | `captains`, `captain_sessions`, `captain_vehicles`, `captain_documents`, `captain_presence`, `captain_availability_log` |
| Rides | `bookings`, `booking_events`, `ride_offers`, `ride_track`, `booking_messages` |
| Captain money | `captain_ledger` (wallet; balance = SUM), `captain_payouts` |
| Safety & support | `notifications`, `sos_events`, `support_tickets`, `case_events` |
| Management | `admin_users`, `admin_sessions`, `admin_role_permissions`, `admin_password_resets`, `admin_audit`, `platform_settings` (dispatch, visibility, service areas, commission), `vehicle_categories` (fare rules), `pricing_history`, `promotions`, `promo_redemptions`, `refunds`, `notification_campaigns` |
| System | `schema_migrations` |

Column-level descriptions are in [DATABASE.md](DATABASE.md).

### Relationships (foreign keys)

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ places : saves
  users ||--o{ bookings : books
  users ||--o{ customer_wallet_ledger : wallet
  users ||--o{ promo_redemptions : redeems
  captains ||--|| captain_vehicles : drives
  captains ||--o{ captain_documents : uploads
  captains ||--|| captain_presence : "live location"
  captains ||--o{ bookings : "assigned to"
  captains ||--o{ ride_offers : receives
  captains ||--o{ captain_ledger : earns
  captains ||--o{ captain_payouts : "paid via"
  captain_payouts ||--o{ captain_ledger : "debits"
  bookings ||--o{ booking_events : timeline
  bookings ||--o{ ride_offers : "offered as"
  bookings ||--o{ ride_track : "GPS trail"
  bookings ||--o{ booking_messages : chat
  bookings ||--o| promo_redemptions : "uses promo"
  bookings ||--o{ refunds : refunded
  promotions ||--o{ promo_redemptions : "redeemed as"
  support_tickets ||--o{ case_events : thread
  support_tickets ||--o{ sos_events : "opened by"
  support_tickets ||--o{ refunds : "requested from"
  admin_users ||--o{ admin_sessions : has
```

### Integrity rules enforced by the database

| Rule | How |
| :--- | :--- |
| A captain holds at most one active ride | partial unique index `bookings_one_active_ride_per_captain` |
| A booking is accepted by only one captain | partial unique index `ride_offers_one_accepted`, plus the single `bookings.captain_id` column |
| The same captain is never offered a booking twice | `UNIQUE (booking_id, captain_id)` |
| One pending payout per captain | partial unique index `captain_payouts_one_pending` |
| No double ledger entries (ride earnings, payouts, incentives, wallet debits) | `UNIQUE (captain_id, dedupe_key)`, `UNIQUE (customer_id, dedupe_key)` |
| One promo redemption per booking | `promo_redemptions.booking_id UNIQUE` |
| Valid states | `CHECK` on booking, captain, payout, refund, redemption, promotion and priority status values |
| Valid amounts | `CHECK` that fares, discounts and payable amounts are ≥ 0, payout and refund amounts > 0, and ratings are 1–5 |
| Unique identities | customer and captain mobile and email, vehicle registration, booking code, promo code, support case code, staff email |
| Duplicate booking protection | `UNIQUE (customer_id, request_key)` |

### Indexes

Indexes cover every foreign key used for lookups and the hot query paths:
- bookings by customer, captain, status and vehicle, completion time and creation time;
- offers by captain and status, and by status and expiry;
- online captains;
- ledgers by captain and time;
- notifications by recipient;
- support cases by requester and status;
- promo redemptions by promo and customer;
- refunds by booking and case;
- audit and pricing history by time.

## 6. Transactions and concurrency

- **Accepting a ride:** a conditional `UPDATE … WHERE captain_id IS NULL AND status = 'REQUEST_RECEIVED'` inside a transaction. Exactly one captain wins, the others get "already taken", and the unique indexes stop a double assignment even if application code had a bug. Tested with three captains accepting at once.
- **Dispatch:** each booking's dispatch runs as one transaction, so the background loop and a request handler can't offer the same booking twice.
- **Status transitions:** validated on the backend (`transition()` only moves from allowed states, inside a transaction) and constrained by `CHECK`.
- **Completion:** the final fare, promo redemption, captain earnings, cash ledger entry and wallet debit are written in one transaction.
- **Payouts:**
  - Starting one runs the "no pending payout" check, the balance calculation and the insert in one transaction.
  - Confirming one requires a bank or provider reference (UTR) and a still-`PENDING` payout, and debits the captain wallet in the same transaction.
  - A payout is never marked paid without that reference.
- **Refunds:**
  - Requesting one checks the over-refund limit and inserts in one transaction.
  - Each step (approve, reject, complete) only moves from the expected state.
  - "Completed" requires the payment provider's reference.

## 7. Migrations

- **Location:** `server/lib/migrations.mjs`, an ordered list. Applied versions are recorded in `schema_migrations`.
- **When they run:** at every server start (and by `npm run db:check`). Each pending migration runs in its own transaction under an advisory lock, so two instances starting together can't race.
- **Current migrations:**
  - `001_initial_schema`
  - `002_customer_wallet_ledger`
  - `003_stop_fee_and_customer_preferences`: adds `vehicle_categories.stop_fee` (default ₹15, the old fixed value) and `users.preferences_json` (default `{}`)
  - `004_booking_platform_fee`: adds a nullable `bookings.platform_fee`. Completed rides record the fee they were charged; existing rows stay NULL, which means the earlier fixed ₹5
  - 003 and 004 only add columns; no existing data is changed.
- **Rules:**
  - Migrations only add.
  - Nothing drops, truncates or resets data automatically.
  - A future change that would alter or remove existing data must be explained and approved before it is added.
  - Never edit a migration that has already been applied; add a new one.
- **First-start seed data:**
  - The 3 default vehicle categories and their fare rules, and default role permissions, are inserted only if missing.
  - No customer, captain or admin accounts are created.
  - The first Super Admin is created by you in the Management website with the one-time setup key.

## 8. Data flow examples

| Action | Database effect | Who sees it |
| :--- | :--- | :--- |
| Management approves a captain | `captains.status = APPROVED`, audit row, notification | Captain website (status, can go online), Management lists |
| Management changes a fare rule | `vehicle_categories` row and `pricing_history` | Next `/api/pricing` and quote on the Customer website; the next booking's fare |
| Management creates a promotion | `promotions` row | Customer Offers page; validated server-side on quote and booking |
| Customer books | `bookings`, `booking_events`, `promo_redemptions` (reserved) | Captain offers or open requests; Management Rides, Dispatch and Live map (WebSocket `ops.booking`) |
| Captain accepts | booking `captain_id` and status, offer `ACCEPTED`, others `CLOSED` | Customer tracking, other captains (offer closed), Management |
| Ride completes | final fare, captain ledger, promo redeemed, wallet debit (if wallet) | Customer receipt, captain earnings, Management Finance |
| Support reply | `case_events` (REPLY) | The customer's or captain's Support page (internal notes are never sent to them) |

## 9. Changes to live (non-test) data handling

- **Customer wallet:** previously a browser-stored demo, with an invented ₹350 starting balance, hard-coded transactions, and an "Add money" button that added money without any payment. It is now stored in the database (`customer_wallet_ledger`):
  - The balance starts at ₹0 and history shows only real entries.
  - Wallet payment is accepted only when the balance covers the fare, and is debited in the completion transaction.
  - Top-ups are shown as unavailable until a payment provider is connected.
- **Ride receipt:** showed a fixed "UPI / Tulnad Demo" payment label. It now shows the booking's stored payment method and the amount actually payable.
- **Everything else:** no other mock data was found. Dashboards, finance, earnings, promotions, support and ride history all read from the database.
- **Browser storage that remains:** a few `sessionStorage` items hold UI state only: the page to return to after login, and a promo code typed on the Offers page.
- **Honest "not connected yet" labels that remain:**
  - online UPI/card payment (status `PAID_DEMO`, no money is charged);
  - SMS (one-time codes are shown on screen);
  - email (staff reset codes go to the server log).
- **Test data:** test fixtures exist only in `server/test/` and run against throwaway databases.

## 10. Setup: connect your database

1. **Create a PostgreSQL database.** PostgreSQL 14 or newer, on a hosted provider or your own server. Create an empty database and a user that owns it.
2. **Fill in the connection string.** Open `server/.env` (already created with the placeholder) and replace:
   ```env
   DATABASE_URL=PASTE_YOUR_POSTGRESQL_CONNECTION_STRING_HERE
   ```
   with your provider's connection string. Keep `?sslmode=require` if your provider includes it.
3. **Check the connection:** `cd server && npm run db:check`. It connects, applies the migrations and prints row counts.
4. **Optional: bring over your existing data** (your current Super Admin, customer, captain and 5 bookings):
   ```bash
   cd server
   npm run db:import-sqlite          # dry run: shows what would be copied
   npm run db:import-sqlite -- --yes # copies, in one transaction
   ```
   - It only writes into a database that has no customers, captains, bookings or admins yet.
   - It replaces the first-start default categories and permissions with your saved ones.
   - It never modifies `server/data/tulnad.db`.
5. **Start the platform:** `npm run dev` from the project root, or `npm start` in `server/` for production. The log shows `Database: connected to postgresql://…:****@…`.

### Local development without a hosted database

1. In a separate terminal, run `cd server && npm run db:local`. This starts a real PostgreSQL engine (PGlite) stored in `server/data/pglite` on `127.0.0.1:5433`.
2. Use the local block from `server/.env.example`:
   ```env
   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/postgres
   DATABASE_SSL=disable
   DB_POOL_MAX=1
   ```

This is for your own computer only.

## 11. Backup and recovery

- **Automated backups:** use your provider's automated daily backups and point-in-time recovery, with at least 7 days of retention.
- **Logical backup:** `pg_dump --format=custom --no-owner "$DATABASE_URL" > tulnad-$(date +%F).dump`. Store it encrypted, off the database host.
- **Restore:** `pg_restore --no-owner --dbname "$NEW_DATABASE_URL" tulnad-YYYY-MM-DD.dump`. Then run `npm run db:check` and point `DATABASE_URL` at the restored database.
- **Uploaded files:** back up `TULNAD_DATA_DIR/uploads` together with the database, since documents and photos are referenced by path.
- **Test restores:** test a restore into a separate database regularly. Never run tests or the import script against production.
- **Recommended access:** a database user with access only to the TULNAD database; TLS required; database network access limited to the backend's address.

## 12. Testing

Command: `cd server && npm test`. Each test server gets a fresh, isolated PostgreSQL (in-memory PGlite over the Postgres wire protocol), which is discarded afterwards. Test servers ignore `server/.env`, so tests never touch your database.

To run the suite against a real PostgreSQL server reserved for testing, set `TEST_DATABASE_URL`. Each test server then creates its own `tulnad_test_<random>` schema and drops only that schema afterwards.

### Results (26 Dec 2026)

| Check | Result |
| :--- | :--- |
| Backend test suite (`npm test`) | **52 / 52 passed**, twice in a row, with no background database errors. After the locations and fares work (27 Dec 2026): **60 / 60 passed** |
| Customer, Captain and Management builds (`npm run build`) | all three built (TypeScript clean) |
| Connectivity, migrations applied once, `/api/health` | passed (`database.test.mjs`) |
| Start-up refuses missing, placeholder or unreachable `DATABASE_URL`; password never printed | passed |
| Customer registration and retrieval, saved places | passed (`customer.test.mjs`, `database.test.mjs`) |
| Captain registration, documents, approval by Management seen by the Captain website | passed |
| Booking, assignment, full ride lifecycle, earnings, rating | passed (`rides.test.mjs`) |
| Three captains accepting at once: exactly one wins | passed (`dispatch.test.mjs`) |
| Pricing changes drive real quotes; promotion creation, reservation and redemption with usage limits | passed (`management.test.mjs`) |
| Support case creation, staff replies, internal notes hidden | passed |
| Payouts only debited after UTR confirmation; refund workflow | passed |
| Customer wallet: ₹0 start, wallet payment refused without funds | passed |
| Same data visible to Customer, Captain and Management | passed |
| Data survives a backend restart; migrations not re-run | passed |
| Database guards (NUMERIC money, one active ride, one accepted offer, one pending payout, status and amount checks) | passed |
| Schema parity with the old SQLite database (33 tables, every column) | passed |
| Import of a copy of your current SQLite data into PostgreSQL, refusal to import twice, `db:check`, server start on the imported data | passed |
| Local PGlite database keeps data after a forced stop and restart | passed |

### Not yet verified

- **Your hosted database:** the connection string hasn't been provided, so connection, TLS and permissions against your provider are untested. Run `npm run db:check` after filling in `server/.env`.
- **True parallel transactions:** PGlite runs one Postgres session, so tests use one pooled connection. The concurrency tests exercise the application's locking and the database constraints, but not parallel transactions across several connections on a full PostgreSQL server. Running `npm test` with `TEST_DATABASE_URL` covers that.
- **Multiple backend instances:** the WebSocket hub and rate limiter are in memory, so run one backend instance. The database itself is ready for several; scaling out also needs a shared pub/sub (for example Redis) for real-time events.
