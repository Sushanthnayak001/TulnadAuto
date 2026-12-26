# Google Maps Integration Guide

## 1. Overview

Google Maps runs client-side in both websites and shares one integration:
- `shared/googleMaps.ts`: the single script loader, map theme (`TULNAD_MAP_STYLES`), `DEFAULT_CENTER` (Mangaluru: `12.9141, 74.856`) and TULNAD marker icons (captain blue `#2563EB`, pickup emerald `#079B79`, destination red `#DC3030`, stop gold `#F4B942`).
- `Customer/src/googleMaps.ts`: the Customer wrapper (key from `Customer/.env`) plus `calculateDynamicFare`, which delegates to `shared/fare.js`.
- `Customer/src/GoogleBookingMap.tsx`: interactive map for **Book a Ride** (`#/book`).
- `Customer/src/SavedPlaces.tsx`: `MapPicker` in the Add/Edit Saved Place modal (`#/saved`).
- `Customer/src/RideTracking.tsx`: **live ride map** with the captain's live GPS marker, pickup/destination and a road route that re-routes by phase.
- `captain/src/components/CaptainMap.tsx`: the **captain dashboard map**: live position with accuracy ring, customer pickup, destination, geocoded stops, routes captain→pickup and pickup→destination (preview), recentre/fit controls, and Navigate links that hand off to Google Maps.

The Captain website reads the **same key** from `Customer/.env` (Vite `envDir`).

> Status (27 Dec 2026): `Customer/.env` now contains a key. In one test, Google loaded the map but refused Places, Geocoding and Directions for that key's project ("legacy API … not enabled", `REQUEST_DENIED`). Until those work, the booking form falls back to saved and popular places, GPS, typed coordinates and map taps, and fares are labelled approximate. Map taps, pin dragging, search and routing have **not been verified against a working Google project**. See [LOCATIONS-FARES-AND-TESTING.md §6](LOCATIONS-FARES-AND-TESTING.md#6-not-tested-and-why).

## 2. Required Google Cloud APIs

Enable these APIs in your Google Cloud project and attach them to `VITE_GOOGLE_MAPS_API_KEY`:
1. **Maps JavaScript API**
2. **Places API** (the classic Autocomplete / AutocompleteService; Google lists it as "Places API (Legacy)")
3. **Directions API** (Google lists it as legacy; new projects may need Routes API instead, which this code doesn't use yet)
4. **Geocoding API**

## 3. Environment Variable & Security Restrictions

Configure the key in `Customer/.env` (never commit `.env` to Git):

```env
VITE_GOOGLE_MAPS_API_KEY=your_google_maps_api_key_here
```

Recommended Google Cloud Console restrictions:
- **Application restrictions**: HTTP referrers (websites), e.g., `http://localhost:5173/*`, `http://localhost:5176/*` (Captain), `http://localhost:5180/*`, and your production domain `https://yourdomain.com/*` (the Captain site is served at `/captain/`).
- **API restrictions**: Restrict key to the 4 APIs listed above.

## 4. Implemented Features

- **Places Autocomplete**: on the pickup, stop and destination inputs (`LocationInput.tsx`) and in `MapPicker`, restricted to India. It is enabled only after a one-time check (`placesAvailable()`) confirms that Places answers for the key; otherwise saved and popular places and typed coordinates are offered.
- **Map selection**: tap the map to set pickup, a stop or the destination; drag any pin to adjust. The address comes from reverse geocoding, or the exact coordinates if geocoding is unavailable.
- **Route Calculation**: `DirectionsService` routes between the exact coordinates, with stops as coordinate waypoints and alternatives when there are no stops. `ZERO_RESULTS`/`NOT_FOUND` blocks booking ("no road route"). `REQUEST_DENIED`, quota or network errors let the booking continue on the server's labelled straight-line estimate.
- **Custom Markers & Auto-Fit**: Renders green pickup (`#079B79`), gold stop (`#F4B942`), and red destination (`#DC3030`) circle markers and calls `map.fitBounds()`.
- **Geolocation & Reverse Geocoding**: Uses `navigator.geolocation.getCurrentPosition` + `google.maps.Geocoder` to populate the pickup address (or falls back to coordinates/error message if denied).
- **Fares**: every price shown while booking is a server quote (`POST /api/bookings/quote`) using Management's pricing: base, per km, per minute, per stop, surcharges, minimum fare and platform fee. Default rates are Bike ₹20 + ₹7.5/km + ₹1/min, Auto ₹30 + ₹13.5/km + ₹1.5/min and Car ₹45 + ₹17.5/km + ₹2/min, each with ₹15 per stop and a ₹5 platform fee; all are editable in Management. The final fare is recalculated at completion from the GPS trail and the actual trip time.
- **Graceful Error State**: If `VITE_GOOGLE_MAPS_API_KEY` is missing or `window.gm_authFailure` fires, `GoogleBookingMap` displays **Map not available** with setup steps instead of a fake map.
