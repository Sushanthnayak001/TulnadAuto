// Live operations map. Real Google Map when configured; otherwise an honest schematic that plots the same
// real coordinates (labelled as not a road map). Positions always come from the backend: nothing is simulated.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, Maximize2 } from "lucide-react";
import { DEFAULT_CENTER, loadGoogleMaps, markerIcon, TULNAD_MAP_STYLES } from "../services/maps";

export type LatLng = { lat: number; lng: number };
export type MapCaptain = { id: string; name: string; vehicle?: string; location: LatLng & { at?: number }; busy?: boolean; stale?: boolean; withinRadius?: boolean };
export type MapRide = { id: string; code: string; status: string; pickup: LatLng & { address: string }; destination: LatLng & { address: string }; captainLocation?: (LatLng & { at?: number }) | null };

type Props = {
  captains: MapCaptain[];
  rides: MapRide[];
  selectedRideId?: string | null;
  onSelectRide?: (id: string) => void;
  onSelectCaptain?: (id: string) => void;
  track?: LatLng[];
  radiusKm?: number | null;
  height?: number | string;
};

const CAPTAIN_FREE = "#2563EB";
const CAPTAIN_BUSY = "#0B2C6B";
const waiting = (s: string) => ["REQUEST_RECEIVED", "ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"].includes(s);

function captainIcon(google: any, c: MapCaptain) {
  const color = c.stale ? "#94A3B8" : c.busy ? CAPTAIN_BUSY : CAPTAIN_FREE;
  const ring = c.busy ? `<circle cx="16" cy="16" r="14" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="3 2"/>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${ring}<circle cx="16" cy="16" r="8" fill="${color}" stroke="#fff" stroke-width="3"/></svg>`;
  return { url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, scaledSize: new google.maps.Size(32, 32), anchor: new google.maps.Point(16, 16) };
}

export function OpsMap({ captains, rides, selectedRideId, onSelectRide, onSelectCaptain, track = [], radiusKm, height = 520 }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<Map<string, any>>(new Map());
  const overlays = useRef<any[]>([]);
  const fitted = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    loadGoogleMaps().then((google) => {
      if (!alive || !el.current) return;
      map.current = new google.maps.Map(el.current, { center: DEFAULT_CENTER, zoom: 12, disableDefaultUI: true, zoomControl: true, fullscreenControl: true, gestureHandling: "greedy", clickableIcons: false, styles: TULNAD_MAP_STYLES });
      setStatus("ready");
    }).catch((e: Error) => { if (alive) { setStatus("error"); setError(e.message); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const google = window.google;
    if (status !== "ready" || !google) return;
    const seen = new Set<string>();
    const put = (key: string, pos: LatLng, icon: any, title: string, onClick?: () => void, z = 5) => {
      seen.add(key);
      let m = markers.current.get(key);
      if (!m) {
        m = new google.maps.Marker({ map: map.current, position: pos, icon, title, zIndex: z });
        if (onClick) m.addListener("click", onClick);
        markers.current.set(key, m);
      } else {
        m.setPosition(pos);
        m.setIcon(icon);
      }
    };
    for (const c of captains) put(`c:${c.id}`, c.location, captainIcon(google, c), `${c.name}${c.vehicle ? ` · ${c.vehicle}` : ""}${c.busy ? " (on a ride)" : ""}`, () => onSelectCaptain?.(c.id), 20);
    for (const r of rides) {
      const sel = r.id === selectedRideId;
      if (waiting(r.status)) put(`p:${r.id}`, r.pickup, markerIcon(google, "pickup", "C"), `${r.code}: customer waiting at ${r.pickup.address}`, () => onSelectRide?.(r.id), sel ? 15 : 8);
      if (sel || r.status === "RIDE_STARTED") put(`d:${r.id}`, r.destination, markerIcon(google, "destination"), `${r.code}: destination ${r.destination.address}`, () => onSelectRide?.(r.id), sel ? 14 : 7);
      if (r.captainLocation && !captains.some((c) => c.location.lat === r.captainLocation!.lat && c.location.lng === r.captainLocation!.lng)) {
        put(`rc:${r.id}`, r.captainLocation, captainIcon(google, { id: r.id, name: r.code, location: r.captainLocation, busy: true }), `${r.code}: captain`, () => onSelectRide?.(r.id), 19);
      }
    }
    for (const [k, m] of markers.current) if (!seen.has(k)) { m.setMap(null); markers.current.delete(k); }

    // Selected ride: GPS trail, line to target, matching radius.
    overlays.current.forEach((o) => o.setMap(null));
    overlays.current = [];
    const sel = rides.find((r) => r.id === selectedRideId);
    if (sel) {
      if (track.length > 1) overlays.current.push(new google.maps.Polyline({ map: map.current, path: track, strokeColor: "#079B79", strokeWeight: 5, strokeOpacity: 0.9 }));
      const from = sel.captainLocation || null;
      const to = sel.status === "RIDE_STARTED" ? sel.destination : sel.pickup;
      if (from) overlays.current.push(new google.maps.Polyline({ map: map.current, path: [from, to], strokeOpacity: 0, icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.8, strokeColor: "#073B3A", scale: 3 }, offset: "0", repeat: "12px" }] }));
      if (sel.status === "REQUEST_RECEIVED" && radiusKm) overlays.current.push(new google.maps.Circle({ map: map.current, center: sel.pickup, radius: radiusKm * 1000, strokeColor: "#079B79", strokeOpacity: 0.5, strokeWeight: 1, fillColor: "#079B79", fillOpacity: 0.06 }));
      const b = new google.maps.LatLngBounds();
      [sel.pickup, sel.destination, from].forEach((p) => p && b.extend(p));
      map.current.fitBounds(b, 80);
    } else if (!fitted.current && (captains.length || rides.length)) {
      const b = new google.maps.LatLngBounds();
      captains.forEach((c) => b.extend(c.location));
      rides.forEach((r) => b.extend(r.pickup));
      map.current.fitBounds(b, 60);
      fitted.current = true;
    }
  }, [status, captains, rides, selectedRideId, track, radiusKm, onSelectRide, onSelectCaptain]);

  const fitAll = () => {
    const google = window.google;
    if (!google || !map.current) return;
    const b = new google.maps.LatLngBounds();
    captains.forEach((c) => b.extend(c.location));
    rides.forEach((r) => { b.extend(r.pickup); b.extend(r.destination); });
    if (!b.isEmpty()) map.current.fitBounds(b, 60);
  };

  return (
    <div className="opsmap" style={{ height }}>
      {status !== "error" && <div ref={el} className="opsmap-canvas" />}
      {status === "loading" && <div className="opsmap-loading"><Loader2 className="spin" /> Loading map…</div>}
      {status === "error" && <Schematic captains={captains} rides={rides} selectedRideId={selectedRideId} onSelectRide={onSelectRide} onSelectCaptain={onSelectCaptain} track={track} error={error} />}
      {status === "ready" && <button className="opsmap-fit" onClick={fitAll} title="Fit everything" aria-label="Fit everything"><Maximize2 size={16} /></button>}
      <div className="opsmap-legend">
        <span><i className="lg-cap" /> Captain available</span>
        <span><i className="lg-busy" /> Captain on a ride</span>
        <span><i className="lg-pick" /> Customer / pickup</span>
        <span><i className="lg-drop" /> Destination</span>
      </div>
    </div>
  );
}

/** Fallback without Google Maps: real coordinates on a simple projection (clearly not a road map). */
function Schematic({ captains, rides, selectedRideId, onSelectRide, onSelectCaptain, track, error }: Omit<Props, "height" | "radiusKm"> & { error: string }) {
  const sel = rides.find((r) => r.id === selectedRideId);
  const pts: LatLng[] = [...captains.map((c) => c.location), ...rides.flatMap((r) => [r.pickup, ...(r.id === selectedRideId || r.status === "RIDE_STARTED" ? [r.destination] : [])]), ...(track || [])];
  if (!pts.length) pts.push(DEFAULT_CENTER);
  const minLat = Math.min(...pts.map((p) => p.lat)), maxLat = Math.max(...pts.map((p) => p.lat));
  const minLng = Math.min(...pts.map((p) => p.lng)), maxLng = Math.max(...pts.map((p) => p.lng));
  const padLat = Math.max(0.004, (maxLat - minLat) * 0.15), padLng = Math.max(0.004, (maxLng - minLng) * 0.15);
  const cos = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = (maxLng - minLng + 2 * padLng) * cos, spanY = maxLat - minLat + 2 * padLat;
  const W = 1000, H = Math.max(420, Math.min(900, (W * spanY) / Math.max(spanX, 1e-6)));
  const x = (p: LatLng) => ((p.lng - minLng + padLng) * cos / spanX) * W;
  const y = (p: LatLng) => H - ((p.lat - minLat + padLat) / spanY) * H;
  const kmPerUnit = (spanX * 111.32) / W;
  return (
    <div className="schematic">
      <div className="schematic-banner"><AlertTriangle size={14} /><span><b>Google Map unavailable.</b> {error} Showing live positions from real coordinates on a plain grid. This is not a road map.</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Live positions">
        <defs><pattern id="grid" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M 50 0 L 0 0 0 50" fill="none" stroke="#DCE8E2" strokeWidth="1" /></pattern></defs>
        <rect width={W} height={H} fill="url(#grid)" />
        {track && track.length > 1 && <polyline points={track.map((p) => `${x(p)},${y(p)}`).join(" ")} fill="none" stroke="#079B79" strokeWidth="5" strokeLinejoin="round" />}
        {sel?.captainLocation && <line x1={x(sel.captainLocation)} y1={y(sel.captainLocation)} x2={x(sel.status === "RIDE_STARTED" ? sel.destination : sel.pickup)} y2={y(sel.status === "RIDE_STARTED" ? sel.destination : sel.pickup)} stroke="#073B3A" strokeWidth="2" strokeDasharray="8 6" />}
        {rides.map((r) => (
          <g key={r.id} onClick={() => onSelectRide?.(r.id)} className="sch-ride">
            {(r.id === selectedRideId || r.status === "RIDE_STARTED") && <><line x1={x(r.pickup)} y1={y(r.pickup)} x2={x(r.destination)} y2={y(r.destination)} stroke="#DC3030" strokeWidth="1" strokeDasharray="3 5" opacity=".5" /><circle cx={x(r.destination)} cy={y(r.destination)} r={r.id === selectedRideId ? 11 : 8} fill="#DC3030" stroke="#fff" strokeWidth="3" /></>}
            {waiting(r.status) && <circle cx={x(r.pickup)} cy={y(r.pickup)} r={r.id === selectedRideId ? 12 : 9} fill="#079B79" stroke="#fff" strokeWidth="3" />}
            {r.id === selectedRideId && <text x={x(r.pickup)} y={y(r.pickup) - 16} textAnchor="middle" className="sch-label">{r.code}</text>}
          </g>
        ))}
        {captains.map((c) => (
          <g key={c.id} onClick={() => onSelectCaptain?.(c.id)} className="sch-cap">
            {c.busy && <circle cx={x(c.location)} cy={y(c.location)} r="15" fill="none" stroke={CAPTAIN_BUSY} strokeWidth="2" strokeDasharray="4 3" />}
            <circle cx={x(c.location)} cy={y(c.location)} r="9" fill={c.stale ? "#94A3B8" : c.busy ? CAPTAIN_BUSY : CAPTAIN_FREE} stroke="#fff" strokeWidth="3" />
            <text x={x(c.location)} y={y(c.location) + 26} textAnchor="middle" className="sch-label small">{c.name.split(" ")[0]}</text>
          </g>
        ))}
        <g transform={`translate(${W - 150}, ${H - 24})`}><line x1="0" x2={1 / kmPerUnit} y1="0" y2="0" stroke="#073B3A" strokeWidth="3" /><text x="0" y="-6" className="sch-label small">1 km</text></g>
      </svg>
    </div>
  );
}
