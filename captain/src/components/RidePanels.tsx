import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Bike, Car, CheckCircle2, Clock3, Inbox, IndianRupee, Loader2, MapPin, MapPinOff, MessageCircle, Navigation,
  Phone, Route, Send, ShieldCheck, Siren, StickyNote, Wallet, X,
} from "lucide-react";
import { api, errorText } from "../services/api";
import { realtime } from "../services/realtime";
import { navigationUrl } from "../services/maps";
import { useCaptain } from "../context/CaptainContext";
import { useCountdown } from "../hooks/useCountdown";
import type { ChatMessage, Offer, OpenRequest, Ride } from "../types";
import type { RouteInfo } from "./CaptainMap";

export const VehicleIcon = ({ type, size = 18 }: { type?: string; size?: number }) =>
  type?.includes("Bike") ? <Bike size={size} /> : type?.includes("Auto") ? <AutoIcon size={size} /> : <Car size={size} />;
function AutoIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 16V10.5C5 7.5 7.2 5 10.5 5H15.5C17.8 5 19.5 6.8 19.5 9.2V16" /><path d="M3.5 16H20.5" /><path d="M8.5 5V11H19" />
      <circle cx="7" cy="17.5" r="2" /><circle cx="17" cy="17.5" r="2" />
    </svg>
  );
}
const short = (a?: string) => (a || "").split(",")[0];

/* ------------------------------ New ride request ------------------------------ */

export function RideRequestPanel({ offer, route }: { offer: Offer; route: RouteInfo | null }) {
  const { acceptOffer, rejectOffer } = useCaptain();
  const left = useCountdown(offer.expiresAt);
  const [busy, setBusy] = useState<"accept" | "reject" | null>(null);
  const pct = Math.max(0, Math.min(1, left / offer.timeoutSec));
  const toPickup = route?.primary;
  return (
    <section className="req" role="alertdialog" aria-labelledby={`req-${offer.id}`}>
      <header className="req-head">
        <div>
          <span className="req-flash">NEW RIDE REQUEST</span>
          <h2 id={`req-${offer.id}`}><VehicleIcon type={offer.vehicle} size={20} /> {offer.vehicle}</h2>
          <small>Booking {offer.code} · {offer.payment === "Cash" ? "Cash payment" : "Paid online"}</small>
        </div>
        <div className="req-timer" style={{ ["--p" as string]: pct }} aria-label={`${Math.ceil(left)} seconds to respond`}>
          <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" /><circle cx="18" cy="18" r="16" className="req-timer-fill" /></svg>
          <b>{Math.ceil(left)}</b>
        </div>
      </header>

      <div className="req-earn">
        <div><small>Estimated earnings</small><strong>₹{offer.estEarning}</strong></div>
        <div><small>Trip fare</small><b>₹{offer.estFare}</b></div>
      </div>

      <div className="req-route">
        <div className="req-point pickup">
          <i />
          <div>
            <small>Pickup · {toPickup ? toPickup.text : `${offer.distanceToPickupKm} km · ${offer.etaToPickupMin} min`} away{toPickup?.source === "estimate" || !toPickup ? " (est.)" : ""}</small>
            <b>{offer.pickup.address}</b>
          </div>
        </div>
        {offer.stops.map((s, i) => <div className="req-point stop" key={i}><i /><div><small>Stop {i + 1}</small><b>{s}</b></div></div>)}
        <div className="req-point drop">
          <i />
          <div>
            <small>Destination · trip {route?.trip ? route.trip.text : `${offer.tripDistanceKm} km · ${offer.tripDurationMin} min`}</small>
            <b>{offer.destination.address}</b>
          </div>
        </div>
      </div>
      {offer.instructions && <p className="req-note"><StickyNote size={14} /> “{offer.instructions}”</p>}
      <p className="req-privacy"><ShieldCheck size={13} /> Customer details are shared once you accept.</p>

      <div className="req-actions">
        <button className="cbtn cbtn-ghost" disabled={busy !== null} onClick={async () => { setBusy("reject"); await rejectOffer(offer.id); }}>
          {busy === "reject" ? <Loader2 size={16} className="spin" /> : <X size={18} />} Reject
        </button>
        <button className="cbtn cbtn-accept" disabled={busy !== null || left <= 0} onClick={async () => { setBusy("accept"); await acceptOffer(offer.id); setBusy(null); }}>
          {busy === "accept" ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={19} />} Accept ride
        </button>
      </div>
    </section>
  );
}

/* ------------------------------ Active ride ------------------------------ */

const STEPS = [
  { label: "To pickup", statuses: ["ACCEPTED", "ARRIVING_AT_PICKUP"] },
  { label: "At pickup", statuses: ["ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"] },
  { label: "On trip", statuses: ["RIDE_STARTED"] },
];

export function ActiveRidePanel({ ride, route }: { ride: Ride; route: RouteInfo | null }) {
  const { setActiveRide, toast, gps } = useCaptain();
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [callInfo, setCallInfo] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const step = STEPS.findIndex((s) => s.statuses.includes(ride.status));
  const toDestination = ride.status === "RIDE_STARTED";
  const target = toDestination ? ride.destination! : ride.pickup!;
  const here = gps.fix ? { lat: gps.fix.lat, lng: gps.fix.lng } : null;

  useEffect(() => realtime.on("chat.message", (m: ChatMessage) => { if (m.bookingId === ride.id && m.sender === "customer" && !chatOpen) { setUnreadChat((n) => n + 1); toast(`Customer: ${m.body}`); } }), [ride.id, chatOpen, toast]);

  const run = async (fn: () => Promise<Ride>, success?: string) => {
    setBusy(true);
    setError("");
    try {
      const r = await fn();
      setActiveRide(r);
      if (success) toast(success, "success");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ride">
      <ol className="ride-steps">
        {STEPS.map((s, i) => <li key={s.label} className={i < step ? "done" : i === step ? "current" : ""}><span>{i + 1}</span>{s.label}</li>)}
      </ol>

      <div className="ride-customer">
        <span className="ride-avatar">{ride.customer?.name?.[0] || "C"}</span>
        <div>
          <b>{ride.customer?.name}</b>
          <small>{ride.code} · {ride.vehicle} · {ride.paymentMethod?.startsWith("Cash") ? "Collect cash" : "Paid online"}</small>
        </div>
        <button className="ride-icon-btn" onClick={() => setCallInfo(true)} aria-label="Call customer"><Phone size={17} /></button>
        <button className="ride-icon-btn" onClick={() => { setChatOpen(true); setUnreadChat(0); }} aria-label="Chat with customer">
          <MessageCircle size={17} />{unreadChat > 0 && <i>{unreadChat}</i>}
        </button>
      </div>

      <div className="ride-target">
        <span className={`ride-dot ${toDestination ? "drop" : "pickup"}`} />
        <div>
          <small>{toDestination ? "Drop at" : "Pick up at"}</small>
          <b>{target.address}</b>
          {route?.primary && <em><Route size={12} /> {route.primary.text} {route.primary.source === "estimate" ? "(estimate)" : "remaining"}</em>}
        </div>
      </div>
      {!toDestination && <div className="ride-sub"><span className="ride-dot drop" /> <span>Then to <b>{short(ride.destination?.address)}</b></span></div>}
      {ride.instructions && <p className="req-note"><StickyNote size={14} /> “{ride.instructions}”</p>}

      <a className="cbtn cbtn-nav" href={navigationUrl(target, here)} target="_blank" rel="noreferrer">
        <Navigation size={17} /> Navigate to {toDestination ? "destination" : "pickup"}
      </a>

      {["ACCEPTED", "ARRIVING_AT_PICKUP"].includes(ride.status) && (
        <button className="cbtn cbtn-primary" disabled={busy} onClick={() => run(() => api.arrived(ride.id), "Arrival confirmed. Ask the customer for their trip OTP.")}>
          {busy ? <Loader2 size={17} className="spin" /> : <MapPin size={17} />} Arrived at pickup
        </button>
      )}
      {ride.status === "ARRIVED_AT_PICKUP" && (
        <form className="ride-otp" onSubmit={(e) => { e.preventDefault(); run(() => api.verifyTripOtp(ride.id, otp), "Customer verified."); }}>
          <label htmlFor="trip-otp">Ask the customer for their 4-digit trip OTP</label>
          <div>
            <input id="trip-otp" inputMode="numeric" autoComplete="one-time-code" maxLength={4} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} placeholder="• • • •" />
            <button className="cbtn cbtn-primary" disabled={busy || otp.length !== 4}>{busy ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />} Verify</button>
          </div>
        </form>
      )}
      {ride.status === "CUSTOMER_VERIFIED" && (
        <button className="cbtn cbtn-accept" disabled={busy} onClick={() => run(() => api.startRide(ride.id), "Ride started. Drive safe!")}>
          {busy ? <Loader2 size={17} className="spin" /> : <ArrowRight size={18} />} Start ride
        </button>
      )}
      {ride.status === "RIDE_STARTED" && (
        <button className="cbtn cbtn-accept" disabled={busy} onClick={() => run(() => api.completeRide(ride.id), "Ride completed.")}>
          {busy ? <Loader2 size={17} className="spin" /> : <CheckCircle2 size={18} />} Complete ride
        </button>
      )}
      {error && <p className="cerror" role="alert">{error}</p>}

      <div className="ride-foot">
        <span><IndianRupee size={13} /> Fare ₹{ride.estimate?.fare} · you earn ~₹{ride.earning?.net}</span>
        {ride.status !== "RIDE_STARTED" ? <button className="link-danger" onClick={() => setCancelOpen(true)}>Cancel ride</button> : <a className="link-danger" href="#/support"><Siren size={13} /> SOS / help</a>}
      </div>

      {chatOpen && <ChatDrawer rideId={ride.id} onClose={() => setChatOpen(false)} />}
      {callInfo && (
        <Modal onClose={() => setCallInfo(false)} title={`Contact ${ride.customer?.name}`}>
          <p>Customer numbers stay private ({ride.customer?.maskedPhone}). Masked calling needs a telephony provider that isn't connected yet, so please use in-app chat.</p>
          <button className="cbtn cbtn-primary" onClick={() => { setCallInfo(false); setChatOpen(true); setUnreadChat(0); }}><MessageCircle size={16} /> Open chat</button>
        </Modal>
      )}
      {cancelOpen && <CancelRide ride={ride} onClose={() => setCancelOpen(false)} />}
    </section>
  );
}

function CancelRide({ ride, onClose }: { ride: Ride; onClose: () => void }) {
  const { setActiveRide, toast } = useCaptain();
  const [reason, setReason] = useState(ride.cancelReasons?.[0] || "Other");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal onClose={onClose} title="Cancel this ride?">
      <p>The ride goes back to dispatch so another captain can pick up the customer. Frequent cancellations affect your account.</p>
      <div className="reasons">
        {(ride.cancelReasons || []).map((r) => <label key={r} className={reason === r ? "active" : ""}><input type="radio" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>)}
      </div>
      {error && <p className="cerror">{error}</p>}
      <div className="modal-row">
        <button className="cbtn cbtn-ghost" onClick={onClose} disabled={busy}>Keep ride</button>
        <button className="cbtn cbtn-danger" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await api.cancelRide(ride.id, reason); setActiveRide(null); toast("Ride cancelled. It has been offered to another captain."); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); }
        }}>{busy ? <Loader2 size={15} className="spin" /> : <X size={15} />} Cancel ride</button>
      </div>
    </Modal>
  );
}

/* ------------------------------ Completed summary ------------------------------ */

export function CompletedPanel({ ride, onClose }: { ride: Ride; onClose: () => void }) {
  const f = ride.final!;
  const e = ride.earning!;
  const cash = ride.paymentMethod?.startsWith("Cash");
  return (
    <section className="done">
      <span className="done-icon"><CheckCircle2 size={30} /></span>
      <h2>Ride completed</h2>
      <p>{ride.code} · {f.distanceKm} km · {f.durationMin} min</p>
      {cash && <div className="done-cash"><Wallet size={18} /> Collect <b>₹{f.fare}</b> in cash from {ride.customer?.name}</div>}
      <div className="done-lines">
        <div><span>Trip fare (gross)</span><b>₹{e.gross}</b></div>
        <div><span>Tulnad commission</span><b>− ₹{e.commission}</b></div>
        <div><span>Platform fee</span><b>− ₹{e.platformFee}</b></div>
        <div className="total"><span>Your earnings</span><b>₹{e.net}</b></div>
      </div>
      <button className="cbtn cbtn-primary" onClick={onClose}>Back to dashboard</button>
    </section>
  );
}

/* ------------------------------ Chat ------------------------------ */

export function ChatDrawer({ rideId, onClose }: { rideId: string; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { api.messages(rideId).then(setMessages).catch((e) => setError(errorText(e))); }, [rideId]);
  useEffect(() => realtime.on("chat.message", (m: ChatMessage) => { if (m.bookingId === rideId) setMessages((l) => (l.some((x) => x.id === m.id) ? l : [...l, m])); }), [rideId]);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [messages]);
  const quick = ["I've reached the pickup", "I'm 2 minutes away", "Please come to the main road", "Traffic is heavy, on my way"];
  const send = async (body: string) => {
    if (!body.trim()) return;
    setText("");
    try {
      const m = await api.sendMessage(rideId, body);
      setMessages((l) => (l.some((x) => x.id === m.id) ? l : [...l, m]));
    } catch (e) { setError(errorText(e)); }
  };
  return (
    <div className="chat" role="dialog" aria-label="Chat with customer">
      <header><b><MessageCircle size={16} /> Chat with customer</b><button onClick={onClose} aria-label="Close chat"><X size={18} /></button></header>
      <div className="chat-list">
        {messages.length === 0 && <p className="chat-empty">Messages stay inside Tulnad. Phone numbers are never shared.</p>}
        {messages.map((m) => <div key={m.id} className={`msg ${m.sender === "captain" ? "mine" : ""}`}>{m.body}<small>{new Date(m.createdAt).toLocaleTimeString("en-IN", { timeStyle: "short" })}</small></div>)}
        <div ref={end} />
      </div>
      {error && <p className="cerror">{error}</p>}
      <div className="chat-quick">{quick.map((q) => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Type a message" aria-label="Message" />
        <button aria-label="Send"><Send size={16} /></button>
      </form>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <button className="modal-x" onClick={onClose} aria-label="Close"><X size={17} /></button>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);
export { Clock3 };

/* ------------------------------ Open requests board ------------------------------ */

const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
};

/** Every searching request for your vehicle category, at any distance, nearest first. */
export function OpenRequestsList({ requests, radiusKm, onSelect }: { requests: OpenRequest[]; radiusKm: number | null; onSelect: (r: OpenRequest) => void }) {
  return (
    <section className="board">
      <header className="board-head">
        <h3><Inbox size={16} /> Available requests</h3>
        <small>{requests.length ? `${requests.length} open · nearest first` : "None right now"}</small>
      </header>
      <p className="board-note">Requests within {radiusKm ?? "your"} km are sent to you automatically. You can also pick any request below, even far ones. Check the pickup distance and decide if it's worth it.</p>
      {requests.length === 0 && <p className="board-empty">No open requests for your vehicle. New ones appear here instantly.</p>}
      <ul className="board-list">
        {requests.map((r) => (
          <li key={r.bookingId}>
            <button onClick={() => onSelect(r)}>
              <div className="board-top">
                <b>₹{r.estEarning}</b>
                <span className="board-dist"><Route size={12} /> {r.distanceToPickupKm} km · {r.etaToPickupMin} min to pickup</span>
              </div>
              <span className="board-addr"><i className="dot g" /> {short(r.pickup.address)}</span>
              <span className="board-addr"><i className="dot r" /> {short(r.destination.address)} · trip {r.tripDistanceKm} km</span>
              <div className="board-tags">
                {r.outsideRadius && <span className="tag-out"><MapPinOff size={11} /> Outside your service radius</span>}
                {r.offeredToYou && <span className="tag-offer">Sent to you</span>}
                <span className="tag-plain">{r.payment}</span>
                <span className="tag-plain">{ago(r.requestedAt)}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Full details of an open request before the captain decides. Accept is never disabled by distance. */
export function RequestPreviewPanel({ req, route, onBack }: { req: OpenRequest; route: RouteInfo | null; onBack: () => void }) {
  const { claimRequest } = useCaptain();
  const [busy, setBusy] = useState(false);
  const toPickup = route?.primary;
  const trip = route?.trip;
  return (
    <section className={`req preview ${req.outsideRadius ? "far" : ""}`} aria-labelledby={`pr-${req.bookingId}`}>
      <header className="req-head">
        <div>
          <button className="link back" onClick={onBack}><ArrowLeft size={14} /> All requests</button>
          <h2 id={`pr-${req.bookingId}`}><VehicleIcon type={req.vehicle} size={20} /> {req.vehicle}</h2>
          <small>Booking {req.code} · {req.payment === "Cash" ? "Cash payment" : "Paid online"}</small>
        </div>
      </header>
      {req.outsideRadius && (
        <div className="out-banner" role="note">
          <MapPinOff size={16} />
          <span><b>Outside your service radius</b> ({req.radiusKm} km). The pickup is {toPickup ? toPickup.text : `${req.distanceToPickupKm} km · ${req.etaToPickupMin} min`} away. You can still accept it if the trip is worth it to you.</span>
        </div>
      )}
      <div className="req-earn">
        <div><small>Estimated earnings</small><strong>₹{req.estEarning}</strong></div>
        <div><small>Trip fare</small><b>₹{req.estFare}</b></div>
      </div>
      <div className="facts">
        <div><small>To pickup</small><b>{toPickup ? `${toPickup.km} km` : `${req.distanceToPickupKm} km`}</b><em>{toPickup ? `${toPickup.min} min` : `${req.etaToPickupMin} min`}{!toPickup || toPickup.source === "estimate" ? " (est.)" : ""}</em></div>
        <div><small>Trip</small><b>{trip ? `${trip.km} km` : `${req.tripDistanceKm} km`}</b><em>{trip ? `${trip.min} min` : `${req.tripDurationMin} min`}</em></div>
        <div><small>Per km driven</small><b>₹{(req.estEarning / Math.max(0.5, (toPickup?.km ?? req.distanceToPickupKm) + (trip?.km ?? req.tripDistanceKm))).toFixed(1)}</b><em>incl. pickup leg</em></div>
      </div>
      <div className="req-route">
        <div className="req-point pickup"><i /><div><small>Pickup</small><b>{req.pickup.address}</b></div></div>
        {req.stops.map((s, i) => <div className="req-point stop" key={i}><i /><div><small>Stop {i + 1}</small><b>{s}</b></div></div>)}
        <div className="req-point drop"><i /><div><small>Destination</small><b>{req.destination.address}</b></div></div>
      </div>
      {req.instructions && <p className="req-note"><StickyNote size={14} /> “{req.instructions}”</p>}
      <p className="req-privacy"><ShieldCheck size={13} /> Customer details are shared once you accept.</p>
      <button className="cbtn cbtn-accept req-accept-wide" disabled={busy} onClick={async () => { setBusy(true); const ok = await claimRequest(req.bookingId); if (!ok) { setBusy(false); onBack(); } }}>
        {busy ? <Loader2 size={17} className="spin" /> : <CheckCircle2 size={19} />} Accept ride
      </button>
    </section>
  );
}
