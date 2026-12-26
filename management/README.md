# TULNAD Management website

The operations console for Tulnad staff. It runs on the **same backend, database, sessions model, bookings and WebSocket hub** as the Customer and Captain websites. Every number and list on it comes from the live database. There is no sample or dummy data.

| | |
| :--- | :--- |
| Folder | `management/` (React 18 + TypeScript + Vite) |
| API | `/api/mgmt/*` in [`server/routes/mgmt.mjs`](../server/routes/mgmt.mjs) |
| Realtime | `/ws?role=admin` (booking changes, captain GPS, presence, new support cases) |
| Dev URL | http://localhost:5178 (`npm run dev` at the repo root starts it) |
| Production URL | `/management/` on the main server |

---

## 1. First run

1. Start the platform (`npm run dev` at the repo root).
2. Open http://localhost:5178. With no staff accounts, the site shows **Set up the Management website**.
3. Enter the **setup key** and create the first **Super Admin**. The setup key is:
   - the `ADMIN_KEY` environment variable, if you set one; or
   - a one-time key printed in the server log at startup.
4. Create the other staff accounts in **Admins & roles**. Each new account gets a temporary password and must change it at first sign-in.

Customers and captains **cannot** sign in here. Staff use their own table (`admin_users`), their own session cookie (`tulnad_asid`, `SameSite=Strict`) and the `/api/mgmt` API. Customer and captain cookies are rejected with `401`.

## 2. Roles and permissions

Sessions end after **12 hours**, or after **30 minutes idle** (set the idle limit with `ADMIN_IDLE_MIN`). Passwords are scrypt-hashed. Sign-in is rate-limited.

Permissions are **configurable per role** in *Admins & roles → Role permissions*. Super Admin always has every permission. These are the defaults:

| Permission | Super | Ops | Captain Mgr | Support | Finance | Regional |
| :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| `dashboard.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `live.view` (live map, captain locations) | ✔ | ✔ | ✔ | ✔ | | ✔ |
| `rides.view` / `rides.manage` (cancel, manual offer) | ✔ | ✔ / ✔ | ✔ / – | ✔ / – | ✔ / – | ✔ / ✔ |
| `dispatch.configure` (radius, visibility, auto-dispatch, areas) | ✔ | ✔ | | | | |
| `captains.view` / `captains.verify` / `captains.manage` | ✔ | ✔ / – / – | ✔ / ✔ / ✔ | ✔ / – / – | ✔ / – / – | ✔ / ✔ / – |
| `documents.view` (open licence, ID and permit files) | ✔ | | ✔ | | | |
| `customers.view` / `customers.pii` / `customers.manage` | ✔ | ✔ / – / – | | ✔ / ✔ / ✔ | | ✔ / – / – |
| `pricing.view` / `pricing.edit` | ✔ | ✔ / – | | | ✔ / ✔ | |
| `finance.view` / `finance.manage` | ✔ | | | | ✔ / ✔ | |
| `promotions.manage` | ✔ | | | | ✔ | |
| `support.view` / `support.manage` | ✔ | ✔ / ✔ | ✔ / – | ✔ / ✔ | | ✔ / – |
| `notifications.send` | ✔ | ✔ | ✔ | | | |
| `admins.manage`, `audit.view` | ✔ | – / ✔ | | | | |

- **Regional Managers** are scoped to their city: captains, rides and customers within 25 km of the city centre.
- Without `customers.pii`, phone numbers and emails are **masked** in lists and details.
- Without `documents.view`, staff see a document's status but can't open the file. Every document view is written to the audit log.
- Every sensitive change records the admin, time, old value and new value in the **audit log**: approvals, suspensions, pricing, settings, refunds, payouts and role edits.

**Forgot password:** the sign-in page issues a one-time reset code that is valid for 30 minutes. No email provider is integrated yet, so the server **prints the code in its log**; give it to the staff member over a trusted channel. A Super Admin can also issue a new temporary password from *Admins & roles*.

## 3. Pages

| Page | What it does | Data source |
| :--- | :--- | :--- |
| **Dashboard** | Customers, captains, online captains, active and searching rides, bookings, revenue, commission, captain earnings, promo cost, trends, growth and status mix. Ranges: Today, Yesterday, 7 days, 30 days, Custom (IST days) | `GET /dashboard?range=` |
| **Live operations** | Map of online captains and active rides, grouped by stage, updated live over the admin WebSocket | `GET /live` plus `captain.location` / `ops.booking` events |
| **Dispatch & requests** | Searching and scheduled requests, offers sent, nearby captains, manual offer to a chosen captain | `GET /dispatch`, `POST /rides/:id/offer` |
| **Rides** | Search and filter all bookings; drawer with timeline, GPS trail, fare breakdown and offers; admin cancel with reason | `GET /rides`, `GET /rides/:id`, `POST /rides/:id/cancel` |
| **Captains** | List and filters; profile, vehicle, documents, wallet and rides; approve, reject, suspend, reactivate; review each document (Approved, Rejected, Expired, valid-until date) | `/captains/*` |
| **Customers** | List and detail with rides and cases; suspend (revokes sessions and cancels the open booking) and reactivate | `/customers/*` |
| **Support & SOS** | Cases from customers and captains plus SOS (urgent); assign, status, priority, internal notes, replies (sent to the requester as notifications), required resolution, refund request | `/support/cases/*` |
| **Notifications** | Send in-app notifications to all customers, all captains, chosen people, a region or a vehicle category; campaign history | `/notifications/*` |
| **Vehicles & pricing** | Categories with base, per-km, per-minute, minimum, waiting (after free minutes), cancellation, night, surge, peak windows, per-category matching radius and permit rule; **live preview before saving**; price history | `/pricing/*` |
| **Finance & payouts** | Commission rate; ride revenue, commission, platform fees, promo cost, cash vs online, captain balances; CSV export; payouts and refunds (see §4) | `/finance/*` |
| **Promotions** | Flat or percentage codes with minimum fare, cap, dates, vehicles, new-customers-only rule, total and per-customer limits; usage | `/promotions/*` |
| **Dispatch settings** | Matching radius, offer timeout, batch size, search timeout, visibility rule (All / within X km / radius only), auto-dispatch on or off, service areas with fare multipliers | `/settings/*` |
| **Admins & roles** | Staff accounts, roles, regions, enable or disable, temporary passwords, role permission matrix | `/admins/*`, `/roles/*` |
| **Audit log** | Who changed what, with old and new values | `GET /audit` |

## 4. How it connects to the rest of the platform

- **Pricing.** The `vehicle_categories` table is the single source of fares. The server prices every quote, booking and final fare with `computeFare` in [`shared/fare.js`](../shared/fare.js). The Customer website loads `/api/pricing` for on-screen estimates and asks the server for an authoritative quote (`POST /api/bookings/quote`) on the fare page. Disabling a category hides it from customers and from captain registration.
- **Flexible radius rule.** The matching radius (platform-wide or per category) only decides who gets an **automatic notification**. Captains can still accept from the open-requests board at any distance, marked "Outside your service radius". The visibility rule can narrow what the board shows. Turning auto-dispatch off stops pushed offers, but the board still works.
- **Promotions.** A code is checked at quote time. It is reserved when the booking is created, recalculated on the final fare, redeemed at completion and released if the ride is cancelled. Tulnad funds the discount: captains earn on the full fare, and the customer pays the discounted amount.
- **Support.** Customer *Help & Support*, captain *Support* and both SOS buttons create cases (`CS-00001`…) that appear here live. Replies reach the requester as notifications and in their case list. Internal notes are never shown to them.
- **Payouts.** Creating a payout records it as **Pending**. It is marked **Confirmed**, and only then debited from the captain's wallet, when finance enters the bank or UPI reference (UTR) from the actual transfer. No payout provider is connected, so the console never claims money moved.
- **Refunds.** A refund goes Requested → Approved (pending provider) → Completed. Completion needs the provider's refund reference.

## 5. Implementation status

| Area | Status |
| :--- | :--- |
| Staff auth, roles, configurable permissions, idle and absolute expiry, audit log | ✅ Implemented and tested |
| Dashboard, live map, dispatch console, rides, captains, documents, customers | ✅ Implemented and tested (API tests plus a browser run) |
| Vehicle categories and pricing with preview and history, used by real bookings | ✅ Implemented and tested |
| Promotions applied to real bookings | ✅ Implemented and tested |
| Support cases and SOS from both apps | ✅ Implemented and tested |
| In-app notifications to audiences | ✅ Implemented and tested |
| Payouts and refunds as a manual workflow with references | ✅ Implemented. ⚠️ No payment or payout provider is connected |
| Email and SMS channels for notifications and password reset | ⚠️ Partial. Notification email/SMS are reported as "not configured" and skipped; reset codes go to the server log |
| Google Maps on the live map | ⚠️ Coded, not verified. The Maps key in `Customer/.env` is commented out, so the map shows a labelled plain grid from real coordinates ("not a road map") |
| Customer ratings (captains rating customers) | ❌ Not collected; the dashboard says so |
| GST and tax reports, file attachments on cases | ❌ Planned |

## 6. Development

```bash
npm install          # in management/
npm run dev          # Vite on :5178, proxies /api and /ws to :5180
npm run build        # type-checks and builds to dist/ (base /management/)
```

The site reads `VITE_GOOGLE_MAPS_API_KEY` from `Customer/.env` (`envDir: "../Customer"`), like the Captain website. Server tests for this API are in [`server/test/management.test.mjs`](../server/test/management.test.mjs); run `npm test` at the repo root.
