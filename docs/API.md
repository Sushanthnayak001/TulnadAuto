# TULNAD API

Base URL: the shared server (`http://localhost:5180` in development; the Vite dev servers proxy `/api` and `/ws`).

**Conventions**
- JSON in and out; errors look like `{ "error": "message", ...extra }` with a proper HTTP status.
- **CSRF:** every non-GET request must send `X-Tulnad-Client: web`.
- **Auth:** HttpOnly cookies. Customer cookie `tulnad_sid`; captain cookie `tulnad_csid`; staff cookie `tulnad_asid` (Management website). The legacy automation API uses the header `X-Admin-Key`.
- **File uploads:** `PUT` with the raw file as the body and the correct `Content-Type`.

## Customer (`/api`)

| Method & path | Purpose |
| :--- | :--- |
| `GET /auth/me` | Current customer |
| `POST /auth/register` `{name, mobile, email, password}` | Create account + session |
| `POST /auth/login` `{email, password}` | Password login |
| `POST /auth/otp/request` `{mobile}` → `{sent, demoCode?}` · `POST /auth/otp/verify` `{mobile, code}` | OTP login |
| `POST /auth/logout` · `PATCH /me` `{name, mobile, email}` | Logout, profile |
| `POST /auth/password/forgot` `{mobile}` → `{sent, demoCode?}` · `POST /auth/password/reset` `{mobile, code, password}` | Password reset with a one-time code (SMS isn't connected, so the code is returned as `demoCode`). Signs out every session |
| `POST /me/password` `{current, password}` | Change password; other sessions are signed out, this one stays |
| `GET /me/preferences` · `PUT /me/preferences` `{emergencyContacts: [{name, mobile}]}` | Emergency contacts (up to 3), included in SOS cases for the safety team |
| `GET /captains/eta?lat=&lng=` → `{etas: {"Tulnad Car": 4, "Tulnad Bike": null}}` | Approximate pickup minutes from the nearest eligible online captain per category (`null` = none within the matching radius). Signed-in customers only; no captain identity or location |
| `GET/POST /places`, `PATCH/DELETE /places/:id`, `GET/PUT/DELETE /places/:id/photo` | Saved places |
| `POST /bookings` | Create a booking (see body below) |
| `GET /bookings` · `GET /bookings/active` · `GET /bookings/:id` | History, open booking, one booking |
| `POST /bookings/:id/cancel` `{reason}` | Cancel (before the ride starts; a late fee may apply) |
| `POST /bookings/:id/rate` `{rating 1-5, feedback}` | Rate a completed ride (once) |
| `GET/POST /bookings/:id/messages` `{body}` | Chat with the assigned captain |
| `GET /bookings/:id/captain-photo` | Assigned captain's photo (booking owner only) |
| `GET /notifications` · `POST /notifications/read` `{all:true}` or `{ids}` | Notification centre |

`POST /bookings` body:

```json
{
  "vehicle": "Tulnad Bike",
  "pickup": { "address": "Hampankatta Circle, Mangaluru", "lat": 12.8698, "lng": 74.843 },
  "destination": { "address": "Kadri Hills, Mangaluru", "lat": 12.8888, "lng": 74.8558 },
  "stops": [{ "address": "Lalbagh, Mangaluru", "lat": 12.881, "lng": 74.842 }],
  "paymentMethod": "Cash to Captain",
  "instructions": "Near the bus stand",
  "routeDistanceKm": 3.4,
  "routeDurationMin": 9,
  "scheduledFor": 1767000000000,
  "requestKey": "uuid-per-checkout"
}
```

How the server handles a booking:
- **Points:** pickup, destination and every stop (up to 2) must have coordinates. Any valid point can be quoted; a text-only stop gets `400`.
- **Service area:** checked separately. Quotes return `serviceable: false` with a `coverageMessage`; `POST /bookings` is refused with that message.
- **Distance and duration:** the client's `routeDistanceKm`/`routeDurationMin` (from Google Directions for exactly these points, stops included) are used only if plausible (`distanceSource: "route"`); otherwise the server uses the straight-line path through every stop × 1.35 (`distanceSource: "estimate"`). The server never invents a route.
- **Fare:** always calculated by the server.
- **Duplicates:** the same `requestKey` returns the existing booking (`200`, `duplicate: true`). A second open booking gets `409`.
- **Response:** `201 { booking }`. The booking includes `status`, `estimate`, `captain` (once assigned), `otp` (from assignment until the customer is verified), `timeline`, `final` (when completed) and `cancelReasons`.

### Pricing, promotions, support (customer)

| Method & path | Purpose |
| :--- | :--- |
| `GET /api/pricing` | Public: enabled vehicle categories and fare rules (for on-screen estimates only) |
| `POST /api/bookings/quote` | Server quote for a trip (same body as a booking, without payment): `distanceKm`, `durationMin`, `distanceSource`, `serviceable`, `coverageMessage`, `serviceArea`, `fare` (base, distance, time, `stopsFee` + `stopFeeEach`, `surcharge` + itemised `surcharges[{label, multiplier}]`, `minFareAdjustment`, `platformFee`, `estimatedTotal`), `promoCode`, `discount`, `payable`, `promoError`. Fare fields sent by the browser are ignored |
| `GET /api/promotions/active` | Live promo codes the customer can use |
| `GET /api/wallet` | Customer wallet from the database: `{ balance, topUpAvailable: false, topUpNote, transactions[] }`. Paying with "Tulnad Wallet" is refused unless the balance covers the fare |
| `GET /api/health` | Public: `{ ok, database: "connected" \| "unreachable" }` (503 when the database is down). No host names or credentials |
| `GET /api/support/cases` · `POST /api/support/cases` `{category, subject, message, bookingId?}` | The customer's cases (with staff replies) / open a case |
| `POST /api/sos` `{note?, lat?, lng?}` | Opens an urgent SOS case (linked to the active ride if any) |

`POST /api/bookings` also accepts `promoCode`. Bookings include `promoCode`, `discount`, `finalPayable`, `waitingMin` and `serviceArea`.

## Captain (`/api/captain`)

Ride requests arrive two ways:
- **Automatic offers** go to captains within `DISPATCH_RADIUS_KM`.
- **The open-requests board** (`GET /api/captain/requests/open`, `POST /api/captain/requests/:bookingId/accept`) lets any eligible captain accept at any distance. Requests outside the radius are flagged `outsideRadius`.

See [captain/README.md §9](../captain/README.md#9-api-used-by-this-app) for the full table: registration and OTP, login, password reset, profile, vehicle, verification, documents, application submit, dashboard, availability and GPS, offers, rides and transitions, chat, earnings and the CSV statement, ratings, notifications, SOS and support.

## Management website (`/api/mgmt`, cookie `tulnad_asid`)

Every route checks a permission (see [management/README.md §2](../management/README.md#2-roles-and-permissions)). A missing or expired session returns `401` with `code: "NO_SESSION" | "SESSION_EXPIRED"`; a missing permission returns `403`.

| Area | Routes |
| :--- | :--- |
| Setup & auth | `GET/POST /setup` (setup key), `POST /auth/login`, `POST /auth/forgot`, `POST /auth/reset`, `GET /auth/me`, `POST /auth/logout`, `POST /auth/change-password`, `PATCH /auth/profile` |
| Overview | `GET /dashboard?range=today\|yesterday\|7d\|30d\|custom&from=&to=`, `GET /live`, `GET /dispatch` |
| Rides | `GET /rides`, `GET /rides/:id` (timeline, GPS trail, offers, nearby captains), `POST /rides/:id/cancel` `{reason}`, `POST /rides/:id/offer` `{captainId}` |
| Captains | `GET /captains`, `GET /captains/:id`, `PATCH /captains/:id`, `POST /captains/:id/status` `{status, reason}`, `GET /captains/:id/documents/:type/file`, `POST /captains/:id/documents/:type/review` `{status: APPROVED\|REJECTED\|EXPIRED, note, expiresOn}` |
| Customers | `GET /customers` (masked without `customers.pii`), `GET /customers/:id`, `POST /customers/:id/status` `{status, reason}` |
| Pricing | `GET /pricing`, `POST /pricing/preview` `{key, rules}` (includes a 1-stop sample trip), `POST /pricing/categories`, `PUT /pricing/categories/:key` (incl. `stopFee`; writes price history), `PUT /pricing/platform-fee` `{platformFee}` (₹0–100, `pricing.edit`; writes price history; each completed ride stores the fee it was charged) |
| Finance | `GET /finance`, `GET /finance/rides`, `GET /finance/export.csv?type=rides\|payouts`, `PUT /finance/commission`, `POST /finance/payouts` (PENDING), `POST /finance/payouts/:id/confirm` `{utr}`, `POST /finance/payouts/:id/fail`, `POST /finance/refunds/:id/approve\|reject\|complete` `{providerRef}` |
| Promotions | `GET/POST /promotions`, `GET /promotions/:id` (with redemptions), `PUT /promotions/:id` |
| Support | `GET /support/cases`, `GET /support/cases/:id`, `POST /support/cases/:id/update` (status, priority, assign, note, reply, resolution), `POST /support/cases/:id/refund` |
| Notifications | `POST /notifications/send` `{audience, title, body, channels}`, `GET /notifications/campaigns`, `GET /lookup` |
| Administration | `GET/POST /admins`, `PATCH /admins/:id`, `POST /admins/:id/reset-password`, `GET /roles`, `PUT /roles/:role`, `GET /settings`, `PUT /settings/dispatch\|ride\|visibility\|serviceAreas\|autoDispatchEnabled`, `GET /audit` |

## Legacy automation API (`/api/admin`, header `X-Admin-Key`)

Kept for scripts and tests: `GET /overview`, `GET /captains?status=`, and captain status and document review under `/captains/:id/…`. Staff should use the Management website.

## WebSocket (`/ws?role=customer|captain|admin`)

Authenticated by the role's session cookie; the `Origin` must match. Captain events are listed in [captain/README.md §8](../captain/README.md#8-real-time-websocket-wsrolecaptain). Staff sockets receive `ops.booking`, `captain.location`, `ops.presence` and `ops.case`.

## Common error codes

| Code | Meaning |
| :--- | :--- |
| `400` | Validation failed (message explains) |
| `401` | Not signed in for this role, staff session expired, or wrong setup/automation key |
| `403` | Missing CSRF header, the captain isn't approved, the account is suspended, or the staff role lacks the permission |
| `404` | Not found, or not yours (other accounts' data looks missing) |
| `409` | State conflict: ride already taken, status changed, already rated, open booking exists |
| `413` / `415` | Upload too large / wrong file type |
| `422` | GPS fix rejected (stale, future, inaccurate, impossible jump) |
| `429` | Too many attempts (login, OTP, trip OTP) |
