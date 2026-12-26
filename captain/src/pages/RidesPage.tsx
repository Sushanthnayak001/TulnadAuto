import { useEffect, useState } from "react";
import { ArrowRight, Loader2, Star } from "lucide-react";
import { api, errorText } from "../services/api";
import { VehicleIcon } from "../components/RidePanels";
import type { Ride } from "../types";

const LABEL: Record<string, string> = { RIDE_COMPLETED: "Completed", CANCELLED: "Cancelled", REASSIGNED: "Reassigned", ACCEPTED: "Accepted", ARRIVING_AT_PICKUP: "To pickup", ARRIVED_AT_PICKUP: "At pickup", CUSTOMER_VERIFIED: "Verified", RIDE_STARTED: "On trip" };

export function RidesPage() {
  const [filter, setFilter] = useState<"all" | "completed" | "cancelled">("all");
  const [rides, setRides] = useState<Ride[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Ride | null>(null);
  useEffect(() => { setRides(null); api.rides(filter === "all" ? undefined : filter).then(setRides).catch((e) => setError(errorText(e))); }, [filter]);
  return (
    <div className="page">
      <header className="page-head"><div><span className="eyebrow">ನಮ್ಮ ಪ್ರಯಾಣ · RIDE HISTORY</span><h1>Your rides</h1></div></header>
      <div className="tabs inline-tabs">{(["all", "completed", "cancelled"] as const).map((f) => <button key={f} className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>)}</div>
      {error && <p className="cerror">{error}</p>}
      {!rides && !error && <div className="card center"><Loader2 className="spin" /></div>}
      {rides && rides.length === 0 && <div className="card empty">No rides here yet. Go online from the dashboard to receive requests.</div>}
      <div className="ride-list">
        {rides?.map((r) => (
          <button key={r.id} className="ride-row" onClick={() => setOpen(r)}>
            <span className="ride-row-icon"><VehicleIcon type={r.vehicle} /></span>
            <div className="ride-row-main">
              <b>{r.pickup?.address.split(",")[0]} <ArrowRight size={12} /> {r.destination?.address.split(",")[0]}</b>
              <small>{r.code} · {r.createdAt && new Date(r.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}{r.rating ? <> · <Star size={11} fill="currentColor" /> {r.rating}</> : null}</small>
            </div>
            <div className="ride-row-side">
              {r.status === "RIDE_COMPLETED" && r.earning && <b>₹{r.earning.net}</b>}
              <span className={`tag t-${(r.status || "").toLowerCase()}`}>{LABEL[r.status] || r.status}</span>
            </div>
          </button>
        ))}
      </div>
      {open && (
        <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && setOpen(null)}>
          <div className="modal wide" role="dialog" aria-label="Ride details">
            <button className="modal-x" onClick={() => setOpen(null)} aria-label="Close">×</button>
            <h2>Ride {open.code}</h2>
            <p className="muted">{open.vehicle} · {open.customer?.name} · {open.paymentMethod}</p>
            <div className="kv"><span>Pickup</span><b>{open.pickup?.address}</b></div>
            <div className="kv"><span>Destination</span><b>{open.destination?.address}</b></div>
            {open.final && <div className="kv"><span>Trip</span><b>{open.final.distanceKm} km · {open.final.durationMin} min</b></div>}
            {open.earning && open.status === "RIDE_COMPLETED" && (
              <div className="done-lines">
                <div><span>Gross fare</span><b>₹{open.earning.gross}</b></div>
                <div><span>Commission</span><b>− ₹{open.earning.commission}</b></div>
                <div><span>Platform fee</span><b>− ₹{open.earning.platformFee}</b></div>
                <div className="total"><span>Net earnings</span><b>₹{open.earning.net}</b></div>
              </div>
            )}
            {open.cancelReason && <div className="kv"><span>Cancelled</span><b>{open.cancelledBy}: {open.cancelReason}</b></div>}
            {open.feedback && <div className="kv"><span>Feedback</span><b>“{open.feedback}”</b></div>}
            <ol className="timeline">{open.timeline?.map((t, i) => <li key={i}><b>{t.status.replace(/_/g, " ").toLowerCase()}</b><small>{new Date(t.at).toLocaleTimeString("en-IN", { timeStyle: "short" })}{t.note ? ` · ${t.note}` : ""}</small></li>)}</ol>
          </div>
        </div>
      )}
    </div>
  );
}
