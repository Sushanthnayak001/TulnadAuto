import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, LocateFixed, MousePointerClick, Minus, Plus, Route as RouteIcon } from "lucide-react";
import { DEFAULT_CENTER, getGoogleMapsApiKey, LatLngLiteral, loadGoogleMaps, RouteInfo, TULNAD_MAP_STYLES } from "./googleMaps";

/** Which point a map tap or marker drag sets. */
export type PickTarget = "pickup" | "destination" | `stop-${number}`;
export type RouteStatus = { state: "idle" | "loading" | "ok" | "no-route" | "unavailable"; message: string };
export type MapStop = { address: string; coords: LatLngLiteral | null };

type Props = {
  pickupCoords: LatLngLiteral | null;
  destinationCoords: LatLngLiteral | null;
  stops: MapStop[];
  onPick: (target: PickTarget, coords: LatLngLiteral, address: string) => void;
  onLocateCurrent: () => void;
  locating: boolean;
  onRouteComputed: (info: RouteInfo | null) => void;
  onRouteStatus: (status: RouteStatus) => void;
  routeInfo: RouteInfo | null;
};

const COLORS = { pickup: "#079B79", destination: "#DC3030", stop: "#F4B942" };

/** Address for a point via Google reverse geocoding; falls back to the exact coordinates (never an invented name). */
export async function reverseGeocode(coords: LatLngLiteral): Promise<string> {
  const fallback = `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
  try {
    const google = await loadGoogleMaps();
    return await new Promise((resolve) => {
      new google.maps.Geocoder().geocode({ location: coords }, (results: any[], status: string) => {
        resolve(status === "OK" && results?.[0]?.formatted_address ? results[0].formatted_address : fallback);
      });
    });
  } catch {
    return fallback;
  }
}

const DIRECTIONS_ERRORS: Record<string, RouteStatus> = {
  ZERO_RESULTS: { state: "no-route", message: "Google Maps can't find a road route between these points. Move a pin onto a road or choose another place." },
  NOT_FOUND: { state: "no-route", message: "One of the points couldn't be found on the road network. Choose it again from the suggestions or the map." },
  MAX_WAYPOINTS_EXCEEDED: { state: "no-route", message: "Too many stops for one route." },
  MAX_ROUTE_LENGTH_EXCEEDED: { state: "no-route", message: "This route is too long to calculate." },
  OVER_QUERY_LIMIT: { state: "unavailable", message: "Google Maps is busy (request limit reached). The fare below uses a straight-line estimate; try again in a moment for the exact route." },
  REQUEST_DENIED: { state: "unavailable", message: "The Directions API isn't enabled for this Google Maps key, so no road route can be drawn. Fares use a straight-line estimate." },
};

export function GoogleBookingMap({ pickupCoords, destinationCoords, stops, onPick, onLocateCurrent, locating, onRouteComputed, onRouteStatus, routeInfo }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const rendererRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const pickModeRef = useRef<PickTarget | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [directionsResult, setDirectionsResult] = useState<any>(null);
  const [routeIndex, setRouteIndex] = useState(0);
  const [routeMessage, setRouteMessage] = useState("");
  const [pickMode, setPickMode] = useState<PickTarget | null>(null);
  const [picking, setPicking] = useState(false);

  // Default tap target: whatever is still missing.
  const missing: PickTarget | null = !pickupCoords ? "pickup" : !destinationCoords ? "destination" : null;
  const effectiveMode = pickMode ?? missing;
  pickModeRef.current = effectiveMode;

  const pick = async (target: PickTarget, coords: LatLngLiteral) => {
    setPicking(true);
    const address = await reverseGeocode(coords);
    setPicking(false);
    onPickRef.current(target, coords, address);
  };

  useEffect(() => {
    let active = true;
    loadGoogleMaps()
      .then((google) => {
        if (!active || !containerRef.current) return;
        const map = new google.maps.Map(containerRef.current, {
          center: DEFAULT_CENTER, zoom: 13, disableDefaultUI: true, gestureHandling: "greedy", styles: TULNAD_MAP_STYLES, clickableIcons: false,
        });
        rendererRef.current = new google.maps.DirectionsRenderer({
          map, suppressMarkers: true, preserveViewport: true,
          polylineOptions: { strokeColor: "#079B79", strokeOpacity: 0.92, strokeWeight: 6 },
        });
        map.addListener("click", (e: any) => {
          const target = pickModeRef.current;
          if (!target || !e.latLng) return;
          pick(target, { lat: e.latLng.lat(), lng: e.latLng.lng() });
          setPickMode(null);
        });
        mapRef.current = map;
        setStatus("ready");
      })
      .catch((err: Error) => {
        if (!active) return;
        setStatus("error");
        setErrorMsg(err.message || "Google Maps could not be initialised.");
        // With no key the booking form already explains it; a configured key that fails to load is reported here.
        if (getGoogleMapsApiKey()) onRouteStatus({ state: "unavailable", message: "The map couldn't load, so no road route can be drawn. Fares use an approximate straight-line estimate." });
      });
    return () => { active = false; };
  }, []);

  // Markers sit at the exact chosen coordinates and can be dragged to fine-tune the point.
  const stopKey = stops.map((s) => (s.coords ? `${s.coords.lat},${s.coords.lng}` : "-")).join("|");
  useEffect(() => {
    if (status !== "ready" || !mapRef.current) return;
    const google = window.google;
    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];
    const icon = (fillColor: string, scale: number) => ({ path: google.maps.SymbolPath.CIRCLE, scale, fillColor, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 2.5 });
    const add = (target: PickTarget, position: LatLngLiteral, color: string, title: string, label?: string) => {
      const marker = new google.maps.Marker({
        position, map: mapRef.current, draggable: true, title, icon: icon(color, target === "pickup" || target === "destination" ? 11 : 9),
        label: label ? { text: label, color: "#ffffff", fontSize: "10px", fontWeight: "700" } : undefined,
      });
      marker.addListener("dragend", (e: any) => pick(target, { lat: e.latLng.lat(), lng: e.latLng.lng() }));
      markersRef.current.push(marker);
    };
    if (pickupCoords) add("pickup", pickupCoords, COLORS.pickup, "Pickup (drag to adjust)", "P");
    stops.forEach((s, i) => s.coords && add(`stop-${i}`, s.coords, COLORS.stop, `Stop ${i + 1} (drag to adjust)`, String(i + 1)));
    if (destinationCoords) add("destination", destinationCoords, COLORS.destination, "Destination (drag to adjust)", "D");
    const points = [pickupCoords, ...stops.map((s) => s.coords), destinationCoords].filter(Boolean) as LatLngLiteral[];
    if (points.length === 1) { mapRef.current.panTo(points[0]); mapRef.current.setZoom(15); }
    else if (points.length > 1) {
      const bounds = new google.maps.LatLngBounds();
      points.forEach((p) => bounds.extend(p));
      mapRef.current.fitBounds(bounds, { top: 60, right: 50, bottom: 70, left: 50 });
    }
  }, [status, pickupCoords?.lat, pickupCoords?.lng, destinationCoords?.lat, destinationCoords?.lng, stopKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Route from the exact coordinates (stops as waypoints). Distance and time come only from Google's answer.
  useEffect(() => {
    if (status !== "ready" || !mapRef.current) return;
    const google = window.google;
    const clear = () => { rendererRef.current?.set("directions", null); setDirectionsResult(null); onRouteComputed(null); };
    if (!pickupCoords || !destinationCoords) {
      clear();
      setRouteMessage("");
      onRouteStatus({ state: "idle", message: "" });
      return;
    }
    if (stops.some((s) => !s.coords)) {
      clear();
      const msg = "Choose each stop from the suggestions or tap it on the map to include it in the route.";
      setRouteMessage(msg);
      onRouteStatus({ state: "idle", message: msg });
      return;
    }
    let cancelled = false;
    onRouteStatus({ state: "loading", message: "Calculating the road route…" });
    const timer = window.setTimeout(() => {
      new google.maps.DirectionsService().route(
        {
          origin: pickupCoords,
          destination: destinationCoords,
          waypoints: stops.map((s) => ({ location: s.coords, stopover: true })),
          travelMode: google.maps.TravelMode.DRIVING,
          provideRouteAlternatives: stops.length === 0,
          region: "IN",
        },
        (result: any, dirStatus: string) => {
          if (cancelled) return;
          if (dirStatus === "OK" && result?.routes?.length) {
            setRouteMessage("");
            setRouteIndex(0);
            setDirectionsResult(result);
            rendererRef.current?.setDirections(result);
            rendererRef.current?.setRouteIndex(0);
            emitRouteStats(result.routes[0]);
            onRouteStatus({ state: "ok", message: "" });
          } else {
            clear();
            const s = DIRECTIONS_ERRORS[dirStatus] || { state: "unavailable" as const, message: "Google Maps couldn't calculate the route right now (network or service error). The fare uses a straight-line estimate; try again for the exact route." };
            setRouteMessage(s.message);
            onRouteStatus(s);
          }
        },
      );
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [status, pickupCoords?.lat, pickupCoords?.lng, destinationCoords?.lat, destinationCoords?.lng, stopKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const emitRouteStats = (route: any) => {
    let meters = 0;
    let seconds = 0;
    for (const leg of route.legs || []) {
      meters += leg.distance?.value || 0;
      seconds += leg.duration?.value || 0;
    }
    const distanceKm = Math.round((meters / 1000) * 10) / 10;
    const durationMin = Math.max(1, Math.round(seconds / 60));
    onRouteComputed({ distanceKm, durationMin, distanceText: `${distanceKm.toFixed(1)} km`, durationText: `${durationMin} min`, summary: route.summary || "Road route" });
  };

  const selectAlternative = (idx: number) => {
    if (!directionsResult?.routes?.[idx]) return;
    setRouteIndex(idx);
    rendererRef.current?.setRouteIndex(idx);
    emitRouteStats(directionsResult.routes[idx]);
  };
  const adjustZoom = (delta: number) => {
    if (!mapRef.current) return;
    mapRef.current.setZoom(Math.min(19, Math.max(5, (mapRef.current.getZoom() || 13) + delta)));
  };

  if (status === "error") {
    return (
      <div className="map-demo map-unavailable" role="alert">
        <div className="map-unavailable-card">
          <span className="map-error-icon"><AlertTriangle size={24} /></span>
          <h3>Map not available</h3>
          <p>{errorMsg}</p>
          <small>
            Set <code>VITE_GOOGLE_MAPS_API_KEY</code> in <code>Customer/.env</code> (Maps JavaScript, Places, Directions and Geocoding APIs enabled), then restart the website.
            Until then you can book with your current location, a saved place, a popular place or typed coordinates; fares use a straight-line estimate.
          </small>
        </div>
      </div>
    );
  }

  const targets: { key: PickTarget; label: string }[] = [
    { key: "pickup", label: "Pickup" },
    ...stops.map((_, i) => ({ key: `stop-${i}` as PickTarget, label: `Stop ${i + 1}` })),
    { key: "destination", label: "Destination" },
  ];

  return (
    <div className="map-demo real-gmap-wrap">
      <div ref={containerRef} className="gmap-canvas" />
      {status === "loading" && <div className="map-loading-overlay"><Loader2 size={22} className="spin" /><span>Loading map…</span></div>}

      {status === "ready" && (
        <div className="map-pick-bar" role="group" aria-label="Set a point by tapping the map">
          <MousePointerClick size={14} />
          <span>{picking ? "Finding address…" : effectiveMode ? `Tap the map to set ${targets.find((t) => t.key === effectiveMode)?.label.toLowerCase()}` : "Tap the map to set:"}</span>
          {targets.map((t) => (
            <button key={t.key} type="button" className={effectiveMode === t.key ? "active" : ""} onClick={() => setPickMode(effectiveMode === t.key && pickMode ? null : t.key)}>{t.label}</button>
          ))}
        </div>
      )}

      {routeInfo && <div className="map-route-pill"><RouteIcon size={14} /><b>{routeInfo.distanceText}</b><span>|</span><b>{routeInfo.durationText}</b><small>{routeInfo.summary}</small></div>}

      {directionsResult?.routes?.length > 1 && (
        <div className="map-alt-routes" role="group" aria-label="Alternative routes">
          {directionsResult.routes.slice(0, 3).map((r: any, idx: number) => {
            const mins = Math.max(1, Math.round(r.legs.reduce((acc: number, l: any) => acc + (l.duration?.value || 0), 0) / 60));
            return <button key={idx} type="button" className={routeIndex === idx ? "active" : ""} onClick={() => selectAlternative(idx)}>Route {idx + 1} · {mins} min</button>;
          })}
        </div>
      )}

      {routeMessage && <div className="map-routing-error" role="status">{routeMessage}</div>}

      <div className="map-controls">
        <button type="button" aria-label="Zoom in" onClick={() => adjustZoom(1)}><Plus size={16} /></button>
        <button type="button" aria-label="Zoom out" onClick={() => adjustZoom(-1)}><Minus size={16} /></button>
        <button type="button" aria-label="Use current GPS location" title="Use my current location as pickup" onClick={onLocateCurrent} disabled={locating}>
          {locating ? <Loader2 size={16} className="spin" /> : <LocateFixed size={16} />}
        </button>
      </div>
    </div>
  );
}
