# Locations, fares and functionality testing

This document covers how trip locations and fares work across the Customer, Captain and Management websites, and what was tested on 27 Dec 2026. API details are in [API.md](API.md).

## 1. Choosing locations (Customer website)

A trip starts empty. Each point (pickup, up to 2 stops, destination) is stored with coordinates. A point can be chosen in these ways:

| Method | Needs Google | Notes |
| :--- | :--- | :--- |
| Google Places search | Maps key with **Places** enabled | Used only after the site confirms that Places answers for the key |
| Press Enter on typed text | Maps key with **Geocoding** enabled | Looks the address up; says so if nothing is found |
| Tap the map ("Tap the map to set: Pickup / Stop / Destination") | Maps JavaScript | The address comes from reverse geocoding. If geocoding is unavailable, the exact coordinates are shown instead of a made-up name |
| Drag a pin | Maps JavaScript | Fine-tunes the point the same way |
| GPS ("use current location") | No | Permission denial, timeout and low accuracy are explained |
| Saved places | No | Places with coordinates appear in every location field |
| Popular places | No | Shown when Google search isn't available |
| Typed coordinates (`12.8698, 74.8430`) | No | Manual entry |
| Popular destination chips | No | |

The form also supports swapping pickup and destination, and adding up to 2 stops. Each stop can be edited or removed. A stop typed without being chosen blocks Continue until it is chosen or removed.

### Five separate questions

| Question | Where it's decided | What the customer sees |
| :--- | :--- | :--- |
| Can the place be found? | Google Places / Geocoding, saved or popular places, coordinates | Suggestions, or "We couldn't find that address" |
| Can a road route be calculated? | Google Directions, for exactly these points and stops | The route, or "Google Maps can't find a road route…". Continue is blocked when Google finds no route |
| Is the trip inside TULNAD's service area? | Server (`serviceAreas`, `maxTripKm`) | The quote says why the trip isn't serviceable. Continue and Confirm are blocked |
| Which captains are notified automatically? | Server matching radius (Management → Dispatch) | Approximate pickup time per vehicle ("~2 min", or "No captain nearby") |
| Can a farther captain still accept? | Captain website (voluntary acceptance, with a distance warning) | Unchanged |

If Directions is **unavailable** (no key, the API isn't enabled, or a network error), the booking can continue. The server then uses the straight-line path through every stop × 1.35, and every screen labels this "approximate distance". The server never invents a route or an ETA. A route sent by the browser is used only when it is plausible for the exact points.

## 2. Fares

- **One calculation, on the server:** `POST /api/bookings/quote` and `POST /api/bookings` use the same function (`server/lib/pricing.mjs` → `shared/fare.js`).
- **Prices on screen:** every price on the booking and fare screens is a server quote. That covers each vehicle card, the breakdown and the total. Fare values sent by the browser are ignored.
- **Breakdown shown to the customer:**
  - base fare
  - distance charge
  - time charge
  - stops (count × per-stop charge)
  - each surcharge by name (night, peak hours, high demand, service area) with its multiplier
  - minimum-fare adjustment
  - platform fee
  - promo discount
  - estimated total
- **Labelled as an estimate:** the final fare is calculated after the ride from the GPS trail, trip time and waiting time.
- **Stored with the booking:** the booking keeps the quoted breakdown, so Customer, Captain and Management all show the same amounts.

## 3. Management pricing

Everything that affects a fare is configurable in Management:

| Setting | Where | History and audit |
| :--- | :--- | :--- |
| Base, per km, per minute, minimum fare, **per-stop charge**, waiting charges, late-cancellation charge, night multiplier and hours, peak windows, surge, seats, matching radius | Vehicles & pricing → Edit | Pricing history |
| **Platform fee** (₹0–100 per ride) | Vehicles & pricing → Platform fee | Pricing history and audit log |
| Service-area fare multiplier | Dispatch settings → Service areas | Pricing history |
| Commission | Finance | Pricing history and audit log |

The edit dialog previews 4 sample trips before saving, including "Typical trip + 1 stop", by day and night, with the change against current prices. Each completed ride stores the platform fee it was charged, so changing the fee doesn't alter past finance figures.

## 4. Other buttons made real

| Was | Now |
| :--- | :--- |
| Login "Forgot Password?" showed a demo-mode pop-up | Code-based reset (the code is shown on screen because SMS isn't connected) |
| Profile "Change password" said it was unavailable | Works; other devices are signed out |
| Profile showed fixed "12 rides" and "4.8 rating" | Real completed-ride count; rating removed (customers aren't rated) |
| Settings toggles were local only | Ride and safety alerts are labelled "always on" (that's how the platform behaves). Location shows the browser's real permission state, with an Allow button |
| Settings "Privacy settings" and "Emergency contacts" showed notices only | Emergency contacts are saved to the account and attached to SOS cases. The empty Privacy item is removed |
| Safety "Share Live Location" said not available | "Share My Location" shares or copies a map link of the current position. It doesn't track continuously, and isn't described as live |
| Terms / Privacy links on Register went nowhere | Plain text (no legal pages exist yet) |
| `window.alert` pop-ups in booking | Inline messages |
| Default demo route, invented 6.8 km / 18 min, fixed ₹76/142/186 and "3/5/6 min" | Removed. Fares are server quotes; pickup times come from online captains |
| Management Finance actions could be double-clicked | One action at a time |
| Management category save errors were hidden behind the preview | Shown above Save |

The Captain website now places stops using the coordinates the customer chose, instead of geocoding stop text.

## 5. Test results (27 Dec 2026)

| Check | Result |
| :--- | :--- |
| Backend suite `cd server && npm test` | **60 / 60 passed**. New: `locations-fares.test.mjs` (8 tests) for coverage, route plausibility, coordinate stops and the stop charge, itemised surcharges, ignored browser fares, the platform-fee setting, captain stop coordinates, pickup ETAs, password reset and change, and emergency contacts on SOS |
| TypeScript and production builds | Customer, Captain and Management all clean |
| Browser test, headless Chrome against an isolated server and a throwaway database | **16 / 16 passed**, 0 console errors, 0 `alert()` calls (details below) |

The browser test covered:
- password login;
- empty start, the "Map not available" configuration notice and Continue guidance;
- pickup from a popular place and destination by typed coordinates;
- vehicle-card fares equal to the API quote, the approximate-distance label, and a captain ETA ("~2 min") versus "No captain nearby";
- a typed stop blocking Continue, a chosen stop increasing the fare, the 2-stop limit and removing a stop;
- swap;
- inline fare info;
- the fare page breakdown (45 + 70 + 22 + 15 stop + 5 = ₹157), where a triple-click on Confirm created exactly one booking and the booking stored ₹157 with the stop's coordinates;
- a destination outside the service area blocked with an explanation;
- GPS allowed and denied;
- emergency contacts saved and reloaded;
- change password with wrong and right current passwords;
- forgot password, then login with the new password;
- Share My Location;
- no horizontal overflow at 390 px on Dashboard, Book (empty and filled), Fare, Settings, Profile, Safety and Rides;
- Management: per-stop charge and platform fee shown, the 1-stop preview row, and saving the platform fee changing customer quotes.

## 6. Not tested, and why

- **Google Maps features with a working key.**
  - The test build was made without a key, so tap-to-set, pin dragging, Places search, Directions routes, alternative routes and the "no road route" block are compiled and type-checked but untested in a browser.
  - **About your current key:** `Customer/.env` contains a key. During one test run (before the build was switched to keyless) Google refused the Places, Geocoding and Directions requests for it ("legacy API … not enabled for your project", `REQUEST_DENIED`).
  - The site handles this. The map loads, the booking form falls back to saved and popular places, GPS, coordinates and map taps, and fares are labelled approximate.
  - Google no longer lets new projects enable the *legacy* Places Autocomplete and Directions services that this code uses. Full search and routing will need either a project with those APIs enabled, or moving the code to **Places API (New)** and **Routes API**. That change should be tested with a working key.
- **Captain and Management button-by-button browser runs.** Captain journeys (registration through ride completion) and Management journeys were browser-tested earlier in this project. This round re-tested Management pricing in the browser; Captain changes (stop coordinates) are covered by API tests and the build.
- **Real SMS, email and online payments.** Not connected. Reset and OTP codes are shown on screen and labelled as such.
- **Your hosted PostgreSQL.** Still waiting for the connection string; see [DATABASE-CONNECTION-AND-INTEGRATION.md](DATABASE-CONNECTION-AND-INTEGRATION.md).
