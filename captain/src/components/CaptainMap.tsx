// The captain's primary map. Real Google Map with live GPS position, pickup/destination/stop markers
// and real road routes. Every position comes from live GPS or booking coordinates; nothing is simulated.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Crosshair, Loader2, Maximize2, Navigation } from "lucide-react";
import { DEFAULT_CENTER, loadGoogleMaps, markerIcon, TULNAD_MAP_STYLES } from "../services/maps";
import type { GeoPoint, LatLng, StopPoint } from "../types";
import { haversineKm, estimateRoad } from "../../../shared/fare.js";

export type MapPhase = "idle" | "offer" | "to-pickup" | "at-pickup" | "to-destination";
export type RouteLeg = { km: number; min: number; text: string; source: "google" | "estimate" };
export type RouteInfo = { primary: RouteLeg | null; trip: RouteLeg | null };

type Props = {
  captain: LatLng | null;
  accuracy?: number | null;
  pickup?: GeoPoint;
  destination?: GeoPoint;
  stops?: StopPoint[];
  phase: MapPhase;
  onRouteInfo?: (info: RouteInfo) => void;
};

const estimateLeg = (a: LatLng, b: LatLng): RouteLeg => {
  const e = estimateRoad(a, b);
  return { km: e.distanceKm, min: e.durationMin, text: `${e.distanceKm} km · ${e.durationMin} min`, source: "estimate" };
};

export function CaptainMap({ captain, accuracy, pickup, destination, stops = [], phase, onRouteInfo }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<Record<string, any>>({});
  const accuracyCircle = useRef<any>(null);
  const primary = useRef<any>(null);
  const secondary = useRef<any>(null);
  const routed = useRef<{ key: string; at: number; from: LatLng | null }>({ key: "", at: 0, from: null });
  const followed = useRef(false);
  const stopCache = useRef<Record<string, LatLng>>({});
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [stopPoints, setStopPoints] = useState<LatLng[]>([]);
  const onRouteRef = useRef(onRouteInfo);
  onRouteRef.current = onRouteInfo;
  const lastReport = useRef("");

  useEffect(() => {
    let alive = true;
    loadGoogleMaps()
      .then((google) => {
        if (!alive || !el.current) return;
        map.current = new google.maps.Map(el.current, {
          center: captain || DEFAULT_CENTER,
          zoom: captain ? 15 : 12,
          disableDefaultUI: true,
          zoomControl: true,
          zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_CENTER },
          gestureHandling: "greedy",
          clickableIcons: false,
          styles: TULNAD_MAP_STYLES,
        });
        primary.current = new google.maps.DirectionsRenderer({ map: map.current, suppressMarkers: true, preserveViewport: true, polylineOptions: { strokeColor: "#079B79", strokeWeight: 7, strokeOpacity: 0.92 } });
        secondary.current = new google.maps.DirectionsRenderer({
          map: map.current, suppressMarkers: true, preserveViewport: true,
          polylineOptions: { strokeOpacity: 0, icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.8, strokeColor: "#073B3A", scale: 3 }, offset: "0", repeat: "14px" }] },
        });
        setStatus("ready");
      })
      .catch((e: Error) => {
        if (!alive) return;
        setStatus("error");
        setError(e.message);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stops carry the exact coordinates the customer chose; only old text-only stops are geocoded.
  useEffect(() => {
    const google = window.google;
    if (status !== "ready" || !google || !stops.length) { setStopPoints([]); return; }
    const geocoder = new google.maps.Geocoder();
    Promise.all(stops.map((s) => s.lat != null && s.lng != null ? Promise.resolve({ lat: s.lat, lng: s.lng }) : stopCache.current[s.address] ? Promise.resolve(stopCache.current[s.address]) : new Promise<LatLng | null>((resolve) => {
      geocoder.geocode({ address: s.address, region: "IN" }, (res: any[], st: string) => {
        if (st === "OK" && res[0]) {
          const p = { lat: res[0].geometry.location.lat(), lng: res[0].geometry.location.lng() };
          stopCache.current[s.address] = p;
          resolve(p);
        } else resolve(null);
      });
    }))).then((pts) => setStopPoints(pts.filter(Boolean) as LatLng[]));
  }, [status, stops.map((s) => `${s.address}@${s.lat},${s.lng}`).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markers.
  useEffect(() => {
    const google = window.google;
    if (status !== "ready" || !google) return;
    const put = (key: string, pos: LatLng | null | undefined, kind: "captain" | "pickup" | "destination" | "stop", title: string, label = "") => {
      if (!pos) { markers.current[key]?.setMap(null); delete markers.current[key]; return; }
      if (!markers.current[key]) markers.current[key] = new google.maps.Marker({ map: map.current, position: pos, title, icon: markerIcon(google, kind, label), zIndex: kind === "captain" ? 20 : 10 });
      else markers.current[key].setPosition(pos);
    };
    put("captain", captain, "captain", "You (live GPS)");
    put("pickup", phase === "to-destination" || phase === "idle" ? null : pickup, "pickup", "Customer pickup");
    put("destination", phase === "idle" ? null : destination, "destination", "Destination");
    Object.keys(markers.current).filter((k) => k.startsWith("stop")).forEach((k) => put(k, null, "stop", ""));
    if (phase !== "idle") stopPoints.forEach((p, i) => put(`stop${i}`, p, "stop", `Stop ${i + 1}`, String(i + 1)));
    // GPS accuracy ring.
    if (captain && accuracy && accuracy > 30) {
      if (!accuracyCircle.current) accuracyCircle.current = new google.maps.Circle({ map: map.current, strokeColor: "#2563EB", strokeOpacity: 0.3, strokeWeight: 1, fillColor: "#2563EB", fillOpacity: 0.08, clickable: false });
      accuracyCircle.current.setCenter(captain);
      accuracyCircle.current.setRadius(accuracy);
    } else accuracyCircle.current?.setMap(null), (accuracyCircle.current = null);
    if (phase === "idle" && captain && !followed.current) {
      map.current.panTo(captain);
      map.current.setZoom(15);
      followed.current = true;
    }
  }, [status, captain, accuracy, pickup, destination, phase, stopPoints]);

  // Routes (re-requested on phase change, or when the captain has moved > 150 m and 20 s have passed).
  useEffect(() => {
    const google = window.google;
    // Report only real changes, so the parent's state update can't loop back into this effect.
    const report = (info: RouteInfo) => {
      const key = JSON.stringify(info);
      if (key === lastReport.current) return;
      lastReport.current = key;
      onRouteRef.current?.(info);
    };
    const target = phase === "to-destination" ? destination : pickup;
    if (phase === "idle" || !target) {
      primary.current?.setDirections({ routes: [] });
      secondary.current?.setDirections({ routes: [] });
      routed.current = { key: "", at: 0, from: null };
      report({ primary: null, trip: null });
      return;
    }
    const fallback = () => report({
      primary: captain ? estimateLeg(captain, target) : null,
      trip: pickup && destination && phase !== "to-destination" ? estimateLeg(pickup, destination) : null,
    });
    if (status !== "ready" || !google) { fallback(); return; }

    const key = `${phase}|${target.lat},${target.lng}`;
    const movedKm = captain && routed.current.from ? haversineKm(captain, routed.current.from) : Infinity;
    const due = key !== routed.current.key || (movedKm > 0.15 && Date.now() - routed.current.at > 20_000);
    if (!due) return;
    const phaseChanged = key !== routed.current.key;
    routed.current = { key, at: Date.now(), from: captain };
    const svc = new google.maps.DirectionsService();
    const info: RouteInfo = { primary: null, trip: null };
    const legOf = (res: any): RouteLeg => {
      const legs = res.routes[0].legs;
      const m = legs.reduce((s: number, l: any) => s + l.distance.value, 0);
      const sec = legs.reduce((s: number, l: any) => s + l.duration.value, 0);
      return { km: Math.round(m / 100) / 10, min: Math.max(1, Math.round(sec / 60)), text: `${(m / 1000).toFixed(1)} km · ${Math.max(1, Math.round(sec / 60))} min`, source: "google" };
    };
    const jobs: Promise<void>[] = [];
    if (captain) {
      jobs.push(new Promise((resolve) => svc.route({ origin: captain, destination: target, travelMode: google.maps.TravelMode.DRIVING, region: "IN" }, (res: any, st: string) => {
        if (st === "OK") { primary.current.setDirections(res); info.primary = legOf(res); } else { primary.current.setDirections({ routes: [] }); info.primary = estimateLeg(captain, target); }
        resolve();
      })));
    } else primary.current.setDirections({ routes: [] });
    if (phase !== "to-destination" && pickup && destination) {
      jobs.push(new Promise((resolve) => svc.route({ origin: pickup, destination, travelMode: google.maps.TravelMode.DRIVING, region: "IN" }, (res: any, st: string) => {
        if (st === "OK") { secondary.current.setDirections(res); info.trip = legOf(res); } else { secondary.current.setDirections({ routes: [] }); info.trip = estimateLeg(pickup, destination); }
        resolve();
      })));
    } else secondary.current.setDirections({ routes: [] });
    Promise.all(jobs).then(() => report(info));
    if (phaseChanged) {
      const bounds = new google.maps.LatLngBounds();
      [captain, pickup && phase !== "to-destination" ? pickup : null, destination].forEach((p) => p && bounds.extend(p));
      map.current.fitBounds(bounds, { top: 80, bottom: 60, left: 60, right: 60 });
    }
  }, [status, phase, captain?.lat, captain?.lng, pickup?.lat, pickup?.lng, destination?.lat, destination?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const recenter = () => { if (captain && map.current) { map.current.panTo(captain); map.current.setZoom(16); } };
  const fitAll = () => {
    const google = window.google;
    if (!google || !map.current) return;
    const bounds = new google.maps.LatLngBounds();
    [captain, pickup, destination, ...stopPoints].forEach((p) => p && bounds.extend(p));
    if (!bounds.isEmpty()) map.current.fitBounds(bounds, 70);
  };

  if (status === "error") return <RelativeView captain={captain} pickup={phase === "to-destination" || phase === "idle" ? undefined : pickup} destination={phase === "idle" ? undefined : destination} error={error} />;

  return (
    <div className="cmap">
      <div ref={el} className="cmap-canvas" aria-label="Map" />
      {status === "loading" && <div className="cmap-loading"><Loader2 className="spin" size={22} /> Loading map…</div>}
      <div className="cmap-controls">
        <button type="button" onClick={recenter} disabled={!captain} aria-label="Centre on my location" title="My location"><Crosshair size={18} /></button>
        {phase !== "idle" && <button type="button" onClick={fitAll} aria-label="Show whole route" title="Show whole route"><Maximize2 size={17} /></button>}
      </div>
      {!captain && <div className="cmap-hint"><Navigation size={14} /> Go online to share your live location</div>}
    </div>
  );
}

/** Shown only when Google Maps can't load: real GPS positions drawn relative to the captain (not a map). */
function RelativeView({ captain, pickup, destination, error }: { captain: LatLng | null; pickup?: GeoPoint; destination?: GeoPoint; error: string }) {
  const points = [
    pickup && { key: "pickup", label: "Pickup", color: "#079B79", p: pickup },
    destination && { key: "dest", label: "Destination", color: "#DC3030", p: destination },
  ].filter(Boolean) as { key: string; label: string; color: string; p: GeoPoint }[];
  const origin = captain || points[0]?.p || null;
  const project = (p: LatLng) => {
    const dy = (p.lat - origin!.lat) * 111.32;
    const dx = (p.lng - origin!.lng) * 111.32 * Math.cos((origin!.lat * Math.PI) / 180);
    return { dx, dy, km: Math.hypot(dx, dy) };
  };
  const proj = origin ? points.map((pt) => ({ ...pt, ...project(pt.p) })) : [];
  const maxKm = Math.max(0.5, ...proj.map((p) => p.km));
  const scale = 40 / maxKm;
  return (
    <div className="cmap cmap-off">
      <div className="cmap-off-banner"><AlertTriangle size={15} /><span><b>Google Map unavailable.</b> {error} Showing your live GPS position and the customer's real coordinates relative to you. This is not a road map.</span></div>
      {origin ? (
        <svg viewBox="-50 -50 100 100" className="cmap-radar" role="img" aria-label="Relative positions">
          {[1, 2, 3].map((r) => <circle key={r} r={r * 14} fill="none" stroke="#CFE2DA" strokeDasharray="1.5 1.5" strokeWidth=".35" />)}
          <text x="0" y="-44" textAnchor="middle" className="cmap-radar-n">N</text>
          <text x="43" y="-1" className="cmap-radar-scale">{maxKm.toFixed(1)} km</text>
          {proj.map((p) => (
            <g key={p.key}>
              <line x1="0" y1="0" x2={p.dx * scale} y2={-p.dy * scale} stroke={p.color} strokeWidth=".5" strokeDasharray="1.2 1" />
              <circle cx={p.dx * scale} cy={-p.dy * scale} r="2.6" fill={p.color} stroke="#fff" strokeWidth=".8" />
              {/* Labels go on the side away from the centre so they never sit on "You". */}
              <text x={p.dx * scale} y={-p.dy * scale + (p.dy < 0 ? 6.5 : -4)} textAnchor="middle" className="cmap-radar-label">{p.label} · {p.km < 1 ? `${Math.round(p.km * 1000)} m` : `${p.km.toFixed(1)} km`}</text>
            </g>
          ))}
          {captain && <><circle r="5" fill="#2563EB" fillOpacity=".18" /><circle r="2.6" fill="#2563EB" stroke="#fff" strokeWidth=".8" /><text y={proj.some((p) => p.dy < 0 && Math.abs(p.dx * scale) < 8) ? -6 : 8.5} textAnchor="middle" className="cmap-radar-label">You</text></>}
        </svg>
      ) : (
        <p className="cmap-off-empty">Go online to see your live position here.</p>
      )}
      {captain && <small className="cmap-off-coords">You: {captain.lat.toFixed(5)}, {captain.lng.toFixed(5)}</small>}
    </div>
  );
}
