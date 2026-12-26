// Full ride detail used everywhere a booking is opened (live map, dispatch, rides, customer/captain pages).
import { useCallback, useEffect, useState } from "react";
import { Ban, Car, Clock3, IndianRupee, MapPin, Navigation, Send, UserRound } from "lucide-react";
import { errorText, get, post } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useLiveEvent } from "../hooks/useLive";
import { go } from "../hooks/useRoute";
import { dt, inr, label, time } from "../services/format";
import { Badge, Drawer, ErrorBox, KV, Loading } from "./ui";
import { OpsMap } from "./OpsMap";

export function RideDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useAuth();
  const [ride, setRide] = useState<any>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { get(`/rides/${id}`).then((r) => setRide(r.ride)).catch((e) => setError(errorText(e))); }, [id]);
  useEffect(load, [load]);
  useLiveEvent("ops.booking", (b) => { if (b.id === id) load(); });
  useLiveEvent("captain.location", (l) => {
    setRide((r: any) => (r?.captain && l.bookingId === id ? { ...r, captain: { ...r.captain, location: { lat: l.lat, lng: l.lng, at: l.at } }, track: r.status === "RIDE_STARTED" ? [...(r.track || []), { lat: l.lat, lng: l.lng }] : r.track } : r));
  });
  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    setMsg("");
    try { const r = await fn(); if (r?.ride) setRide(r.ride); setMsg(ok); } catch (e) { setMsg(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer title={ride ? <>Ride {ride.code} <Badge value={ride.status} /></> : "Ride"} onClose={onClose}>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!ride && !error && <Loading />}
      {ride && (
        <div className="ride-detail">
          {can("live.view") && (
            <OpsMap height={260}
              captains={ride.captain?.location ? [{ id: ride.captain.id, name: ride.captain.name, location: ride.captain.location, busy: true }] : (ride.nearbyCaptains || []).map((c: any) => ({ id: c.captainId, name: c.name, location: c.location, busy: !c.eligible }))}
              rides={[{ id: ride.id, code: ride.code, status: ride.status, pickup: ride.pickup, destination: ride.destination, captainLocation: ride.captain?.location || null }]}
              selectedRideId={ride.id} track={ride.track} radiusKm={ride.matchRadiusKm} />
          )}
          {msg && <p className="notice">{msg}</p>}
          <div className="grid2">
            <div className="box">
              <h3><MapPin size={15} /> Trip</h3>
              <KV k="Pickup" v={ride.pickup.address} />
              <KV k="Destination" v={ride.destination.address} />
              {ride.stops?.length > 0 && <KV k="Stops" v={ride.stops.join(" · ")} />}
              <KV k="Vehicle" v={ride.vehicle} />
              <KV k="Distance" v={`${ride.final?.distanceKm ?? ride.estimate.distanceKm} km${ride.final ? " (GPS)" : " (estimate)"}`} />
              <KV k="Duration" v={`${ride.final?.durationMin ?? ride.estimate.durationMin} min${ride.final ? "" : " (estimate)"}`} />
              {ride.instructions && <KV k="Instructions" v={ride.instructions} />}
            </div>
            <div className="box">
              <h3><IndianRupee size={15} /> Fare & payment</h3>
              <KV k={ride.final ? "Final fare" : "Estimated fare"} v={inr(ride.final?.fare ?? ride.estimate.fare)} />
              {ride.discount > 0 && <KV k={`Promo ${ride.promoCode}`} v={`− ${inr(ride.discount)}`} />}
              {ride.earnings && <><KV k="Customer paid" v={inr(ride.earnings.payable)} /><KV k="Commission" v={inr(ride.earnings.commission)} /><KV k="Platform fee" v={inr(ride.earnings.platformFee)} /><KV k="Captain net" v={inr(ride.earnings.captainNet)} /></>}
              <KV k="Payment" v={`${ride.paymentMethod} · ${label(ride.paymentStatus)}`} />
              {ride.cancelReason && <KV k="Cancelled" v={`${ride.cancelledBy}: ${ride.cancelReason}${ride.cancelFee ? ` (fee ${inr(ride.cancelFee)})` : ""}`} />}
              {ride.rating && <KV k="Rating" v={`${ride.rating}★ ${ride.feedback ? `“${ride.feedback}”` : ""}`} />}
            </div>
            <div className="box">
              <h3><UserRound size={15} /> Customer</h3>
              {ride.customer ? <>
                <KV k="Name" v={<button className="link" onClick={() => go(`/customers/${ride.customer.id}`)}>{ride.customer.name}</button>} />
                <KV k="Phone" v={ride.customer.phone} />
                <KV k="Email" v={ride.customer.email} />
                {ride.customer.masked && <small className="muted">Contact details are masked for your role.</small>}
              </> : "—"}
            </div>
            <div className="box">
              <h3><Car size={15} /> Captain</h3>
              {ride.captain ? <>
                <KV k="Name" v={<button className="link" onClick={() => go(`/captains/${ride.captain.id}`)}>{ride.captain.name}</button>} />
                <KV k="Phone" v={ride.captain.phone} />
                <KV k="Vehicle" v={ride.captain.vehicle ? `${ride.captain.vehicle.colour} ${ride.captain.vehicle.model} · ${ride.captain.vehicle.regNumber}` : "—"} />
                <KV k="Rating" v={ride.captain.rating ?? "New"} />
                {ride.captain.location && <KV k="Live location" v={`${ride.captain.location.lat.toFixed(5)}, ${ride.captain.location.lng.toFixed(5)} · ${time(ride.captain.location.at)}`} />}
              </> : <span className="muted">Not assigned yet</span>}
            </div>
          </div>

          {ride.status === "REQUEST_RECEIVED" && (
            <div className="box">
              <h3><Navigation size={15} /> Nearby captains ({ride.vehicle})</h3>
              <p className="muted small">Automatic offers go to eligible captains within {ride.matchRadiusKm} km. Captains further away can still accept from their board, and dispatchers can offer them the ride.</p>
              {ride.nearbyCaptains.length === 0 ? <p className="muted">No online {ride.vehicle} captains right now.</p> : (
                <div className="table-wrap"><table><thead><tr><th>Captain</th><th>Distance</th><th>ETA</th><th>Radius</th><th>Status</th><th /></tr></thead>
                  <tbody>{ride.nearbyCaptains.map((c: any) => (
                    <tr key={c.captainId}>
                      <td>{c.name}<small className="muted block">{c.regNumber}</small></td>
                      <td>{c.straightLineKm} km<small className="muted block">road ~{c.roadKm} km</small></td>
                      <td>{c.etaMin} min</td>
                      <td>{c.withinRadius ? <Badge value="INSIDE" tone="green" /> : <Badge value="OUTSIDE" tone="gold" />}</td>
                      <td>{c.reason ? <span className="muted">{c.reason}</span> : <Badge value="AVAILABLE" tone="green" />}</td>
                      <td>{can("rides.manage") && c.eligible && c.reason !== "Offer pending" && <button className="btn btn-ghost sm" disabled={busy} onClick={() => act(() => post(`/rides/${ride.id}/offer`, { captainId: c.captainId }), `Offer sent to ${c.name}.`)}><Send size={13} /> Offer</button>}</td>
                    </tr>
                  ))}</tbody></table></div>
              )}
            </div>
          )}

          <div className="box">
            <h3><Clock3 size={15} /> Timeline</h3>
            <ol className="timeline">{ride.timeline.map((t: any, i: number) => <li key={i}><b>{label(t.status)}</b><small>{dt(t.at)} · {t.actor}{t.note && !t.note.startsWith("captain:") ? ` · ${t.note}` : ""}</small></li>)}</ol>
          </div>
          {ride.offers.length > 0 && (
            <div className="box">
              <h3><Send size={15} /> Dispatch history</h3>
              <div className="table-wrap"><table><thead><tr><th>Captain</th><th>Offered</th><th>Distance</th><th>Result</th></tr></thead>
                <tbody>{ride.offers.map((o: any, i: number) => <tr key={i}><td>{o.captain}</td><td>{time(o.offeredAt)}</td><td>{o.distanceKm} km · {o.etaMin} min</td><td><Badge value={o.status} />{o.reason ? <small className="muted"> {label(o.reason)}</small> : null}</td></tr>)}</tbody></table></div>
            </div>
          )}
          {ride.cases.length > 0 && <div className="box"><h3>Support cases</h3>{ride.cases.map((c: any) => <button key={c.id} className="chip" onClick={() => go(`/support/${c.id}`)}>{c.code} · {label(c.category)} <Badge value={c.status} /></button>)}</div>}
          {can("rides.manage") && !["RIDE_COMPLETED", "CANCELLED"].includes(ride.status) && (
            <div className="box danger-zone">
              <h3><Ban size={15} /> Cancel this ride</h3>
              <div className="inline"><input placeholder="Reason shown to the customer and captain" value={reason} onChange={(e) => setReason(e.target.value)} /><button className="btn btn-danger" disabled={busy || !reason.trim()} onClick={() => act(() => post(`/rides/${ride.id}/cancel`, { reason }), "Ride cancelled.")}>Cancel ride</button></div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
