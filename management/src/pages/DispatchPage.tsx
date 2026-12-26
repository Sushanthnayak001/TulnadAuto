import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Radio, Settings } from "lucide-react";
import { errorText, get } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useAutoRefresh } from "../hooks/useLive";
import { go } from "../hooks/useRoute";
import { dur, label, short, time } from "../services/format";
import { Badge, Card, Empty, ErrorBox, KV, Loading, PageHead, Stat } from "../components/ui";
import { RideDrawer } from "../components/RideDrawer";

export function DispatchPage() {
  const { can } = useAuth();
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const [offerStatus, setOfferStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => { get(`/dispatch${offerStatus ? `?offerStatus=${offerStatus}` : ""}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [offerStatus]);
  useEffect(load, [load]);
  useAutoRefresh(load, ["ops.booking", "ops.presence"], 10_000);
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  const s = d.settings;
  const l = d.last24h;
  return (
    <div className="page">
      <PageHead eyebrow="RIDE REQUESTS" title="Dispatch & requests">{can("dispatch.configure") && <button className="btn btn-ghost" onClick={() => go("/settings")}><Settings size={15} /> Dispatch settings</button>}</PageHead>
      <div className="stats-grid">
        <Stat icon={<Radio size={16} />} label="Searching now" value={d.searching.length} sub={`${d.searching.filter((x: any) => x.searchingSec > 60).length} waiting over 1 min`} tone={d.searching.some((x: any) => x.searchingSec > 60) ? "gold" : ""} />
        <Stat label="Offers (24 h)" value={Object.values(l).reduce((a: number, b: any) => a + b, 0) as number} sub={`${l.ACCEPTED || 0} accepted · ${l.REJECTED || 0} rejected · ${l.EXPIRED || 0} expired`} />
        <Stat label="Automatic dispatch" value={s.autoDispatchEnabled ? "On" : "Off"} sub={`${s.dispatch.strategy} · ${s.dispatch.radiusKm} km radius · ${s.dispatch.offerTimeoutSec}s timeout`} tone={s.autoDispatchEnabled ? "green" : "gold"} />
        <Stat label="Request board visibility" value={label(s.visibility.mode)} sub={s.visibility.mode === "WITHIN_KM" ? `up to ${s.visibility.maxKm} km` : "Captains may accept outside the radius"} />
      </div>
      <Card title="Requests without a captain" icon={<AlertTriangle size={16} />}>
        {d.searching.length === 0 ? <Empty text="Every request has a captain." /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Booking</th><th>Pickup → destination</th><th>Vehicle</th><th>Waiting</th><th>Offers</th><th /></tr></thead>
            <tbody>{d.searching.map((b: any) => (
              <tr key={b.id} className={b.searchingSec > 60 ? "row-warn" : ""}>
                <td><b>{b.code}</b><small className="muted block">{b.customer?.name}</small></td>
                <td>{short(b.pickup.address)} → {short(b.destination.address)}</td>
                <td>{b.vehicle}</td>
                <td>{dur(b.searchingSec)}</td>
                <td>{b.offers.sent} sent · {b.offers.pending} pending · {b.offers.rejected} rejected · {b.offers.expired} expired</td>
                <td><button className="btn btn-primary sm" onClick={() => setOpen(b.id)}>Open · nearby captains</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="Dispatch & assignment history" actions={
        <select value={offerStatus} onChange={(e) => setOfferStatus(e.target.value)} aria-label="Filter by result">
          <option value="">All results</option>{["OFFERED", "ACCEPTED", "REJECTED", "EXPIRED", "CLOSED", "CANCELLED_BY_CAPTAIN"].map((x) => <option key={x} value={x}>{label(x)}</option>)}
        </select>}>
        {d.recentOffers.length === 0 ? <Empty text="No offers yet" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Time</th><th>Booking</th><th>Captain</th><th>Distance / ETA</th><th>Result</th></tr></thead>
            <tbody>{d.recentOffers.map((o: any, i: number) => (
              <tr key={i} onClick={() => setOpen(o.bookingId)} className="clickable">
                <td>{time(o.offeredAt)}</td><td>{o.code} · {o.vehicle}</td><td>{o.captain}</td><td>{o.distanceKm} km · {o.etaMin} min</td>
                <td><Badge value={o.status} />{o.reason === "SELF_SELECTED" ? <small className="muted"> from board</small> : o.reason ? <small className="muted"> {label(o.reason)}</small> : null}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="How dispatch works here">
        <KV k="Automatic offers" v={`Nearest eligible captains within ${s.dispatch.radiusKm} km (or the category's own radius) are notified, ${s.dispatch.strategy === "batch" ? `${s.dispatch.batchSize} at a time` : "one at a time"}.`} />
        <KV k="Voluntary acceptance" v="Captains outside the radius can still see and accept open requests (subject to the visibility rule). They're shown the distance and an “Outside your service radius” warning; Accept is never disabled by distance." />
        <KV k="Assignment" v="Atomic: exactly one captain can win a request; customer, captain and this console update in real time." />
      </Card>
      {open && <RideDrawer id={open} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}
