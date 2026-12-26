import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, LocateFixed, Minus, Plus, Route as RouteIcon } from "lucide-react";
import {
  DEFAULT_CENTER,
  LatLngLiteral,
  loadGoogleMaps,
  RouteInfo,
  TULNAD_MAP_STYLES,
} from "./googleMaps";

type GoogleBookingMapProps = {
  pickup: string;
  destination: string;
  stops: string[];
  pickupCoords: LatLngLiteral | null;
  destinationCoords: LatLngLiteral | null;
  onLocateCurrent: () => void;
  locating: boolean;
  onRouteComputed: (info: RouteInfo | null) => void;
  routeInfo: RouteInfo | null;
};

export function GoogleBookingMap({
  pickup,
  destination,
  stops,
  pickupCoords,
  destinationCoords,
  onLocateCurrent,
  locating,
  onRouteComputed,
  routeInfo,
}: GoogleBookingMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const directionsRendererRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [routeIndex, setRouteIndex] = useState(0);
  const [directionsResult, setDirectionsResult] = useState<any>(null);
  const [routingError, setRoutingError] = useState("");

  useEffect(() => {
    let active = true;
    loadGoogleMaps()
      .then((google) => {
        if (!active || !containerRef.current) return;
        const map = new google.maps.Map(containerRef.current, {
          center: DEFAULT_CENTER,
          zoom: 13,
          disableDefaultUI: true,
          gestureHandling: "greedy",
          styles: TULNAD_MAP_STYLES,
        });
        const renderer = new google.maps.DirectionsRenderer({
          map,
          suppressMarkers: true,
          polylineOptions: {
            strokeColor: "#079B79",
            strokeOpacity: 0.92,
            strokeWeight: 6,
          },
        });
        mapRef.current = map;
        directionsRendererRef.current = renderer;
        setStatus("ready");
      })
      .catch((err: Error) => {
        if (!active) return;
        setStatus("error");
        setErrorMsg(err.message || "Google Maps could not be initialized.");
      });

    return () => {
      active = false;
    };
  }, []);

  // Recalculate route whenever pickup, destination, stops, or explicit coords change
  useEffect(() => {
    if (status !== "ready" || !window.google?.maps || !mapRef.current) return;
    const google = window.google;
    const origin = pickupCoords || pickup.trim();
    const dest = destinationCoords || destination.trim();

    if (!origin || !dest) {
      directionsRendererRef.current?.setDirections({ routes: [] });
      setDirectionsResult(null);
      onRouteComputed(null);
      return;
    }

    const activeStops = stops.map((s) => s.trim()).filter(Boolean);
    const waypoints = activeStops.map((location) => ({ location, stopover: true }));
    const service = new google.maps.DirectionsService();
    let cancelled = false;

    const timer = window.setTimeout(() => {
      service.route(
        {
          origin,
          destination: dest,
          waypoints,
          travelMode: google.maps.TravelMode.DRIVING,
          provideRouteAlternatives: true,
          region: "IN",
        },
        (result: any, dirStatus: string) => {
          if (cancelled) return;
          if (dirStatus === "OK" && result?.routes?.length) {
            setRoutingError("");
            setRouteIndex(0);
            setDirectionsResult(result);
            directionsRendererRef.current?.setDirections(result);
            directionsRendererRef.current?.setRouteIndex(0);
            updateMarkersFromRoute(google, result.routes[0]);
            emitRouteStats(result.routes[0]);
          } else {
            setDirectionsResult(null);
            setRoutingError("Could not calculate route for these locations.");
            onRouteComputed(null);
          }
        },
      );
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status, pickup, destination, stops.join("|"), pickupCoords?.lat, pickupCoords?.lng, destinationCoords?.lat, destinationCoords?.lng]);

  const clearMarkers = () => {
    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];
  };

  const updateMarkersFromRoute = (google: any, route: any) => {
    if (!mapRef.current || !route?.legs?.length) return;
    clearMarkers();
    const legs = route.legs;
    const startLoc = legs[0].start_location;
    const endLoc = legs[legs.length - 1].end_location;

    const makeIcon = (fillColor: string, scale = 9) => ({
      path: google.maps.SymbolPath.CIRCLE,
      scale,
      fillColor,
      fillOpacity: 1,
      strokeColor: "#ffffff",
      strokeWeight: 2.5,
    });

    const pickupMarker = new google.maps.Marker({
      position: startLoc,
      map: mapRef.current,
      title: `Pickup: ${legs[0].start_address}`,
      icon: makeIcon("#079B79", 10),
    });
    markersRef.current.push(pickupMarker);

    for (let i = 0; i < legs.length - 1; i += 1) {
      const stopMarker = new google.maps.Marker({
        position: legs[i].end_location,
        map: mapRef.current,
        title: `Stop ${i + 1}: ${legs[i].end_address}`,
        icon: makeIcon("#F4B942", 8),
      });
      markersRef.current.push(stopMarker);
    }

    const dropMarker = new google.maps.Marker({
      position: endLoc,
      map: mapRef.current,
      title: `Destination: ${legs[legs.length - 1].end_address}`,
      icon: makeIcon("#DC3030", 10),
    });
    markersRef.current.push(dropMarker);

    if (route.bounds) {
      mapRef.current.fitBounds(route.bounds, { top: 44, right: 44, bottom: 56, left: 44 });
    }
  };

  const emitRouteStats = (route: any) => {
    if (!route?.legs?.length) return;
    let totalMeters = 0;
    let totalSeconds = 0;
    for (const leg of route.legs) {
      totalMeters += leg.distance?.value || 0;
      totalSeconds += leg.duration?.value || 0;
    }
    const distanceKm = Math.round((totalMeters / 1000) * 10) / 10;
    const durationMin = Math.max(1, Math.round(totalSeconds / 60));
    onRouteComputed({
      distanceKm,
      durationMin,
      distanceText: `${distanceKm.toFixed(1)} km`,
      durationText: `${durationMin} min`,
      summary: route.summary || "Fastest coastal route",
    });
  };

  const selectAlternative = (idx: number) => {
    if (!directionsResult?.routes?.[idx] || !window.google?.maps) return;
    setRouteIndex(idx);
    directionsRendererRef.current?.setRouteIndex(idx);
    updateMarkersFromRoute(window.google, directionsResult.routes[idx]);
    emitRouteStats(directionsResult.routes[idx]);
  };

  const adjustZoom = (delta: number) => {
    if (!mapRef.current) return;
    const current = mapRef.current.getZoom() || 13;
    mapRef.current.setZoom(Math.min(19, Math.max(8, current + delta)));
  };

  if (status === "error") {
    return (
      <div className="map-demo map-unavailable">
        <div className="map-unavailable-card">
          <span className="map-error-icon"><AlertTriangle size={24} /></span>
          <h3>Live Map Unavailable</h3>
          <p>{errorMsg}</p>
          <small>
            Add your Google Maps key to <code>.env</code> as <code>VITE_GOOGLE_MAPS_API_KEY</code> with
            Maps JavaScript, Places, Directions, and Geocoding APIs enabled.
          </small>
        </div>
      </div>
    );
  }

  return (
    <div className="map-demo real-gmap-wrap">
      <div ref={containerRef} className="gmap-canvas" />

      {status === "loading" && (
        <div className="map-loading-overlay">
          <Loader2 size={22} className="spin" />
          <span>Loading live Tulunad map...</span>
        </div>
      )}

      {routeInfo && (
        <div className="map-route-pill">
          <RouteIcon size={14} />
          <b>{routeInfo.distanceText}</b>
          <span>|</span>
          <b>{routeInfo.durationText}</b>
          <small>{routeInfo.summary}</small>
        </div>
      )}

      {directionsResult?.routes?.length > 1 && (
        <div className="map-alt-routes" role="group" aria-label="Alternative routes">
          {directionsResult.routes.slice(0, 3).map((r: any, idx: number) => {
            const mins = Math.max(
              1,
              Math.round(r.legs.reduce((acc: number, l: any) => acc + (l.duration?.value || 0), 0) / 60),
            );
            return (
              <button
                key={idx}
                type="button"
                className={routeIndex === idx ? "active" : ""}
                onClick={() => selectAlternative(idx)}
              >
                Route {idx + 1} · {mins} min
              </button>
            );
          })}
        </div>
      )}

      {routingError && <div className="map-routing-error">{routingError}</div>}

      <div className="map-controls">
        <button type="button" aria-label="Zoom in" onClick={() => adjustZoom(1)}><Plus size={16} /></button>
        <button type="button" aria-label="Zoom out" onClick={() => adjustZoom(-1)}><Minus size={16} /></button>
        <button
          type="button"
          aria-label="Use current GPS location"
          title="Detect current location"
          onClick={onLocateCurrent}
          disabled={locating}
        >
          {locating ? <Loader2 size={16} className="spin" /> : <LocateFixed size={16} />}
        </button>
      </div>
    </div>
  );
}
