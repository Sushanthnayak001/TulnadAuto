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

> Status: the booking map and saved-places picker were built and used earlier. The live-ride and captain maps are fully coded but have **not been verified against the live Google API yet**, because the key line in `Customer/.env` is commented out. Without a key, both show an honest fallback with no fake map.

## 2. Required Google Cloud APIs

Enable these APIs in your Google Cloud project and attach them to `VITE_GOOGLE_MAPS_API_KEY`:
1. **Maps JavaScript API**
2. **Places API**
3. **Directions API**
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

- **Places Autocomplete**: Bound to Pickup & Drop-off inputs in `Booking` and the search input in `MapPicker`, restricted to India (`componentRestrictions: { country: "in" }`).
- **Route Calculation**: `DirectionsService` calculates driving routes with `provideRouteAlternatives: true` and intermediate `waypoints` (up to 2 stops), debounced by 350 ms.
- **Custom Markers & Auto-Fit**: Renders green pickup (`#079B79`), gold stop (`#F4B942`), and red destination (`#DC3030`) circle markers and calls `map.fitBounds()`.
- **Geolocation & Reverse Geocoding**: Uses `navigator.geolocation.getCurrentPosition` + `google.maps.Geocoder` to populate the pickup address (or falls back to coordinates/error message if denied).
- **Dynamic Fare Calculation**: one formula in `shared/fare.js` is used for the customer's estimate *and* by the server, which recalculates the authoritative estimate at booking and the final fare at completion from the captain's GPS trail and the actual trip time:
  - `Tulnad Bike`: ₹20 base + ₹7.5/km + ₹1.0/min + ₹5 platform + ₹15/stop
  - `Tulnad Auto`: ₹30 base + ₹13.5/km + ₹1.5/min + ₹5 platform + ₹15/stop
  - `Tulnad Car`: ₹45 base + ₹17.5/km + ₹2.0/min + ₹5 platform + ₹15/stop
- **Graceful Error State**: If `VITE_GOOGLE_MAPS_API_KEY` is missing or `window.gm_authFailure` fires, `GoogleBookingMap` displays **Live Map Unavailable** instead of faking GPS.
