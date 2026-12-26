import { useCallback, useEffect, useMemo, useState } from "react";
import { Car, Filter } from "lucide-react";
import { errorText, get } from "../services/api";
import { useAutoRefresh, useLiveEvent } from "../hooks/useLive";
import { go } from "../hooks/useRoute";
import { ago, dur, short } from "../services/format";
import { Badge, ErrorBox, Loading, PageHead } from "../components/ui";
import { OpsMap } from "../components/OpsMap";
import { RideDrawer } from "../components/RideDrawer";

const GROUPS: [string, string, string[]][] = [
  ["searching", "Waiting for captain", ["REQUEST_RECEIVED"]],
  ["toPickup", "Captain going to pickup", ["ACCEPTED", "ARRIVING_AT_PICKUP"]],
  ["atPickup", "Captain at pickup", ["ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"]],
  ["onTrip", "On trip", ["RIDE_STARTED"]],
  ["done", "Completed (3 h)", ["RIDE_COMPLETED"]],
  ["cancelled", "Cancelled (3 h)", ["CANCELLED"]],
];

export function LivePage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<string>("active");
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => { get("/live").then((d) => { setData(d); setError(""); }).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  useAutoRefresh(load, ["ops.booking", "ops.presence"], 20_000);
  // Live GPS: move captain markers as fixes arrive.
  useLiveEvent("captain.location", (l) => setData((d: any) => d && ({
    ...d,
    captains: d.captains.map((c: any) => (c.id === l.captainId ? { ...c, location: { lat: l.lat, lng: l.lng, heading: l.heading, at: l.at }, stale: false } : c)),
    bookings: d.bookings.map((b: any) => (l.bookingId && b.id === l.bookingId ? { ...b, captainLocation: { lat: l.lat, lng: l.lng, at: l.at } } : b)),
  })));
  const visible = useMemo(() => {
    if (!data) return [];
    const active = ["REQUEST_RECEIVED", "ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED", "RIDE_STARTED"];
    if (filter === "active") return data.bookings.filter((b: any) => active.includes(b.status));
    const g = GROUPS.find((x) => x[0] === filter);
    return g ? data.bookings.filter((b: any) => g[2].includes(b.status)) : data.bookings;
  }, [data, filter]);
  if (error && !data) return <ErrorBox text={error} onRetry={load} />;
  if (!data) return <Loading />;
  const count = (sts: string[]) => data.bookings.filter((b: any) => sts.includes(b.status)).length;
  const free = data.captains.filter((c: any) => !c.busy && !c.stale).length;
  return (
    <div className="page wide">
      <PageHead eyebrow="LIVE OPERATIONS" title="Live map">
        <span className="pill-stat"><Car size={14} /> {data.captains.length} online · {free} available</span>
      </PageHead>
      <div className="seg wrap">
        <button className={filter === "active" ? "on" : ""} onClick={() => setFilter("active")}><Filter size={13} /> All active</button>
        {GROUPS.map(([k, l, sts]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l} <b>{count(sts)}</b></button>)}
      </div>
      <div className="live">
        <OpsMap height="calc(100vh - 230px)" captains={data.captains} rides={visible} selectedRideId={selected} track={[]} radiusKm={data.radiusKm}
          onSelectRide={(id) => { setSelected(id); setOpen(id); }} onSelectCaptain={(id) => go(`/captains/${id}`)} />
        <aside className="live-list">
          {visible.length === 0 && <p className="muted pad">No rides in this view.</p>}
          {visible.map((b: any) => (
            <button key={b.id} className={`live-item ${selected === b.id ? "on" : ""}`} onClick={() => { setSelected(b.id); setOpen(b.id); }}>
              <div><b>{b.code}</b><Badge value={b.status} /></div>
              <span>{short(b.pickup.address)} → {short(b.destination.address)}</span>
              <small>{b.vehicle} · {b.customer?.name}{b.captain ? ` · ${b.captain.name}` : ""}</small>
              <small className="muted">{b.searchingSec != null ? `Searching for ${dur(b.searchingSec)}` : b.captainLocation ? `Captain GPS ${ago(b.captainLocation.at)}` : ago(b.updatedAt)}</small>
            </button>
          ))}
        </aside>
      </div>
      {open && <RideDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
