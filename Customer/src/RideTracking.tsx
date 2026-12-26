import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle, ArrowRight, CalendarDays, Car, Check, CheckCircle2, Clock3, Loader2, MapPin, MessageCircle,
  Navigation, Phone, Send, ShieldCheck, Siren, Star, X,
} from "lucide-react";
import { bookingsApi, ApiError, type Booking, type ChatMessage } from "./api";
import { useConnectionState, useRealtimeEvent } from "./realtime";
import { loadGoogleMaps, markerIcon, TULNAD_MAP_STYLES } from "./googleMaps";
import { haversineKm, estimateRoad } from "../../shared/fare.js";
import "./rideTracking.css";

type Loc = { lat: number; lng: number; at: number };
const STEPS: { key: string; label: string; statuses: string[] }[] = [
  { key: "search", label: "Finding captain", statuses: ["SCHEDULED", "REQUEST_RECEIVED"] },
  { key: "assigned", label: "Captain on the way", statuses: ["ACCEPTED", "ARRIVING_AT_PICKUP"] },
  { key: "arrived", label: "Captain arrived", statuses: ["ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"] },
  { key: "trip", label: "On your trip", statuses: ["RIDE_STARTED"] },
  { key: "done", label: "Completed", statuses: ["RIDE_COMPLETED"] },
];
const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");
const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
};
const mapsLink = (from: { lat: number; lng: number } | null, to: { lat: number; lng: number }) =>
  `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lng}` : ""}&destination=${to.lat},${to.lng}`;

export function RideTracking({ bookingId, setNotice, navigate, onBookAgain }: {
  bookingId: string | null;
  setNotice: (s: string) => void;
  navigate: (p: string) => void;
  onBookAgain: (b: Booking) => void;
}) {
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [loc, setLoc] = useState<Loc | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [callInfo, setCallInfo] = useState(false);
  const [, tickClock] = useState(0);
  const connection = useConnectionState();

  const load = useCallback(async () => {
    try {
      const b = bookingId ? await bookingsApi.get(bookingId) : await bookingsApi.active();
      setBooking(b);
      if (b?.captain?.location) setLoc(b.captain.location);
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [bookingId, setNotice]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = window.setInterval(() => tickClock((n) => n + 1), 5000); return () => window.clearInterval(t); }, []);

  useRealtimeEvent("booking.updated", (b: Booking) => {
    setBooking((cur) => (!cur || cur.id === b.id ? b : cur));
    if (b.captain?.location) setLoc(b.captain.location);
  });
  const bookingIdRef = useRef<string | null>(null);
  bookingIdRef.current = booking?.id ?? null;
  useRealtimeEvent("captain.location", (d: { bookingId: string; lat: number; lng: number; at: number }) => {
    if (d.bookingId === bookingIdRef.current) setLoc({ lat: d.lat, lng: d.lng, at: d.at });
  });
  useRealtimeEvent("reconnected", () => load());

  if (loading) return <div className="page rt-page"><div className="panel rt-empty"><Loader2 className="spin" /> Loading your ride…</div></div>;
  if (!booking) {
    return (
      <div className="page rt-page">
        <div className="panel rt-empty">
          <span className="rt-empty-icon"><Navigation size={26} /></span>
          <h2>No active ride right now</h2>
          <p>Book a ride and follow your captain live on the map here.</p>
          <button className="btn btn-green" onClick={() => navigate("/book")}>Book a Ride <ArrowRight size={16} /></button>
        </div>
      </div>
    );
  }

  const b = booking;
  const stepIndex = STEPS.findIndex((s) => s.statuses.includes(b.status));
  const live = ["ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED", "RIDE_STARTED"].includes(b.status);
  const target = b.status === "RIDE_STARTED" ? b.destination : b.pickup;
  const roadEta = loc && live ? estimateRoad(loc, target) : null;
  const canCancel = ["SCHEDULED", "REQUEST_RECEIVED", "ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"].includes(b.status);

  return (
    <div className="page rt-page">
      <header className="rt-head">
        <div>
          <span className="rt-eyebrow">ನೇರ ಟ್ರ್ಯಾಕಿಂಗ್ · LIVE RIDE · {b.code}</span>
          <h1>{headline(b)}</h1>
          <p>{b.pickup.address.split(",")[0]} <ArrowRight size={13} /> {b.destination.address.split(",")[0]} · {b.vehicle}</p>
        </div>
        <span className={`rt-conn ${connection}`}><i /> {connection === "open" ? "Live" : connection === "connecting" ? "Connecting…" : "Reconnecting…"}</span>
      </header>

      {b.status !== "CANCELLED" && (
        <ol className="rt-steps">
          {STEPS.map((s, i) => (
            <li key={s.key} className={i < stepIndex ? "done" : i === stepIndex ? "current" : ""}>
              <span>{i < stepIndex ? <Check size={12} /> : i + 1}</span>{s.label}
            </li>
          ))}
        </ol>
      )}

      <div className="rt-layout">
        <section className="rt-side">
          {(b.status === "REQUEST_RECEIVED" || b.status === "SCHEDULED") && (
            <div className="panel rt-search">
              <div className="rt-radar"><span /><span /><Car size={22} /></div>
              {b.status === "SCHEDULED" ? (
                <>
                  <h3><CalendarDays size={16} /> Scheduled for {new Date(b.scheduledFor!).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</h3>
                  <p>We'll start finding a {b.vehicle.replace("Tulnad ", "")} captain shortly before your pickup time.</p>
                </>
              ) : (
                <>
                  <h3>Finding a nearby {b.vehicle.replace("Tulnad ", "")} captain…</h3>
                  <p>We're offering your ride to the closest available captains. Searching for {Math.round((Date.now() - (b.searching?.since || b.createdAt)) / 1000)}s.</p>
                </>
              )}
            </div>
          )}

          {b.captain && live && (
            <div className="panel rt-captain">
              <div className="rt-captain-top">
                {b.captain.photoUrl ? <img src={b.captain.photoUrl} alt={`Captain ${b.captain.name}`} /> : <span className="rt-avatar">{b.captain.name[0]}</span>}
                <div>
                  <b>{b.captain.name}</b>
                  <small><Star size={12} fill="currentColor" /> {b.captain.rating ?? "New"} {b.captain.ratingCount ? `(${b.captain.ratingCount})` : ""}</small>
                  {b.captain.vehicle && <small>{b.captain.vehicle.colour} {b.captain.vehicle.model}</small>}
                </div>
                {b.captain.vehicle && <span className="rt-plate">{b.captain.vehicle.regNumber}</span>}
              </div>
              {b.otp && (
                <div className="rt-otp">
                  <span>Trip OTP</span>
                  <strong>{b.otp.split("").map((d, i) => <i key={i}>{d}</i>)}</strong>
                  <small>Share this with your captain at pickup. Never share it before you meet.</small>
                </div>
              )}
              {roadEta && (
                <div className="rt-eta">
                  <Clock3 size={15} />
                  <span>{b.status === "RIDE_STARTED" ? "Arriving at destination" : b.status === "ARRIVED_AT_PICKUP" ? "Captain is at the pickup" : "Captain reaches you"} in about <b>{roadEta.durationMin} min</b> · {roadEta.distanceKm} km</span>
                </div>
              )}
              {loc && <small className="rt-updated">Captain location updated {ago(loc.at)}</small>}
              <div className="rt-actions">
                <button className="btn btn-soft" onClick={() => setCallInfo(true)}><Phone size={15} /> Call</button>
                <button className="btn btn-soft" onClick={() => setChatOpen(true)}><MessageCircle size={15} /> Chat</button>
                <button className="btn btn-soft rt-sos" onClick={() => navigate("/safety")}><Siren size={15} /> SOS</button>
              </div>
            </div>
          )}

          {b.status === "RIDE_COMPLETED" && <CompletedCard booking={b} onRated={setBooking} setNotice={setNotice} onBookAgain={() => onBookAgain(b)} />}

          {b.status === "CANCELLED" && (
            <div className="panel rt-cancelled">
              <span className="rt-cancel-icon"><X size={22} /></span>
              <h3>{b.cancelledBy === "system" ? "No captain was available" : b.cancelledBy === "customer" ? "You cancelled this ride" : b.cancelledBy === "admin" ? "Cancelled by Tulnad" : "Ride cancelled"}</h3>
              <p>{b.cancelReason}</p>
              {b.cancelFee > 0 && <p className="rt-fee">A cancellation fee of ₹{b.cancelFee} applies.</p>}
              <button className="btn btn-green" onClick={() => onBookAgain(b)}>Book again <ArrowRight size={15} /></button>
            </div>
          )}

          <div className="panel rt-trip">
            <div className="rt-point"><i className="legend-dot green" /><div><small>Pickup</small><b>{b.pickup.address}</b></div></div>
            {b.stops.map((s, i) => <div className="rt-point" key={i}><i className="legend-dot gold" /><div><small>Stop {i + 1}</small><b>{s}</b></div></div>)}
            <div className="rt-point"><i className="legend-dot red" /><div><small>Destination</small><b>{b.destination.address}</b></div></div>
            <div className="rt-trip-meta">
              <span>{b.final ? "Final fare" : "Estimated fare"} <b>₹{b.final ? (b.finalPayable ?? b.final.fare) : b.estimate.fare - (b.discount || 0)}</b></span>
              <span>{b.paymentMethod}</span>
            </div>
            {canCancel && <button className="rt-cancel-link" onClick={() => setCancelOpen(true)}>Cancel ride</button>}
          </div>
        </section>

        <section className="rt-map-wrap">
          <LiveRideMap booking={b} captainLoc={live ? loc : null} />
          {live && (
            <div className="rt-map-foot">
              <span><i className="legend-dot captain" /> Captain</span>
              <span><i className="legend-dot green" /> Pickup</span>
              <span><i className="legend-dot red" /> Destination</span>
              <a href={mapsLink(loc, target)} target="_blank" rel="noreferrer">Open in Google Maps <ArrowRight size={12} /></a>
            </div>
          )}
        </section>
      </div>

      {cancelOpen && <CancelDialog booking={b} onClose={() => setCancelOpen(false)} onCancelled={(nb) => { setBooking(nb); setCancelOpen(false); setNotice("Your ride was cancelled."); }} />}
      {chatOpen && <ChatPanel bookingId={b.id} onClose={() => setChatOpen(false)} />}
      {callInfo && b.captain && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setCallInfo(false)}>
          <div className="confirm-modal">
            <button className="modal-close" onClick={() => setCallInfo(false)} aria-label="Close"><X size={17} /></button>
            <span className="modal-sos wallet-modal-icon"><Phone size={22} /></span>
            <h2>Contact {b.captain.name}</h2>
            <p>To protect both of you, numbers stay private ({b.captain.maskedPhone}). Masked calling needs a telephony provider that isn't connected yet, so please use in-app chat for now.</p>
            <div className="modal-actions"><button className="btn btn-green" onClick={() => { setCallInfo(false); setChatOpen(true); }}><MessageCircle size={15} /> Open chat</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

function headline(b: Booking) {
  switch (b.status) {
    case "SCHEDULED": return "Your ride is scheduled";
    case "REQUEST_RECEIVED": return "Finding your captain";
    case "ACCEPTED": case "ARRIVING_AT_PICKUP": return `${b.captain?.name || "Your captain"} is on the way`;
    case "ARRIVED_AT_PICKUP": return "Your captain has arrived";
    case "CUSTOMER_VERIFIED": return "OTP verified, starting your ride";
    case "RIDE_STARTED": return "Enjoy your ride";
    case "RIDE_COMPLETED": return "You've arrived";
    default: return "Ride cancelled";
  }
}

/* ------------------------------ Map ------------------------------ */

function LiveRideMap({ booking, captainLoc }: { booking: Booking; captainLoc: Loc | null }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const markers = useRef<Record<string, any>>({});
  const renderer = useRef<any>(null);
  const lastRoute = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [routeText, setRouteText] = useState("");

  useEffect(() => {
    let alive = true;
    loadGoogleMaps().then((google) => {
      if (!alive || !el.current) return;
      map.current = new google.maps.Map(el.current, { center: booking.pickup, zoom: 14, disableDefaultUI: true, zoomControl: true, gestureHandling: "greedy", styles: TULNAD_MAP_STYLES });
      renderer.current = new google.maps.DirectionsRenderer({ map: map.current, suppressMarkers: true, preserveViewport: true, polylineOptions: { strokeColor: "#079B79", strokeWeight: 6, strokeOpacity: 0.9 } });
      setStatus("ready");
    }).catch((e: Error) => { if (alive) { setStatus("error"); setError(e.message); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Markers + route follow the booking phase and the captain's live position.
  useEffect(() => {
    const google = window.google;
    if (status !== "ready" || !google) return;
    const put = (key: string, pos: { lat: number; lng: number } | null, kind: "captain" | "pickup" | "destination") => {
      if (!pos) { markers.current[key]?.setMap(null); delete markers.current[key]; return; }
      if (!markers.current[key]) markers.current[key] = new google.maps.Marker({ map: map.current, position: pos, icon: markerIcon(google, kind), zIndex: kind === "captain" ? 10 : 5 });
      else markers.current[key].setPosition(pos);
    };
    const started = booking.status === "RIDE_STARTED";
    put("pickup", started ? null : booking.pickup, "pickup");
    put("destination", booking.destination, "destination");
    put("captain", captainLoc, "captain");

    const origin = captainLoc || booking.pickup;
    const dest = captainLoc ? (started ? booking.destination : booking.pickup) : booking.destination;
    const key = `${booking.status}`;
    const now = Date.now();
    if (key !== lastRoute.current.key || now - lastRoute.current.at > 30_000) {
      lastRoute.current = { key, at: now };
      new google.maps.DirectionsService().route({ origin, destination: dest, travelMode: google.maps.TravelMode.DRIVING, region: "IN" }, (res: any, st: string) => {
        if (st === "OK") {
          renderer.current.setDirections(res);
          const leg = res.routes[0].legs[0];
          setRouteText(`${leg.distance.text} · ${leg.duration.text}`);
        }
      });
      const bounds = new google.maps.LatLngBounds();
      [origin, dest].forEach((p) => bounds.extend(p));
      map.current.fitBounds(bounds, 70);
    }
  }, [status, booking.status, booking.pickup, booking.destination, captainLoc]);

  if (status === "error") {
    const distance = captainLoc ? haversineKm(captainLoc, booking.status === "RIDE_STARTED" ? booking.destination : booking.pickup) : null;
    return (
      <div className="rt-map rt-map-off">
        <AlertTriangle size={22} />
        <b>Live map unavailable</b>
        <p>{error}</p>
        {distance !== null && <p className="rt-map-off-dist"><MapPin size={14} /> Captain is {distance < 1 ? `${Math.round(distance * 1000)} m` : `${distance.toFixed(1)} km`} away in a straight line (live GPS).</p>}
      </div>
    );
  }
  return (
    <div className="rt-map">
      <div ref={el} className="rt-map-canvas" />
      {status === "loading" && <div className="rt-map-loading"><Loader2 className="spin" size={20} /> Loading map…</div>}
      {routeText && <span className="rt-route-pill"><Navigation size={12} /> {routeText}</span>}
    </div>
  );
}

/* ------------------------------ Cancel / chat / rating ------------------------------ */

function CancelDialog({ booking, onClose, onCancelled }: { booking: Booking; onClose: () => void; onCancelled: (b: Booking) => void }) {
  const [reason, setReason] = useState(booking.cancelReasons[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const late = Boolean(booking.acceptedAt) && (["ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"].includes(booking.status) || Date.now() - (booking.acceptedAt || 0) > booking.freeCancelSec * 1000);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="confirm-modal rt-cancel-modal">
        <button className="modal-close" onClick={onClose} aria-label="Close" disabled={busy}><X size={17} /></button>
        <h2>Cancel this ride?</h2>
        <p>{late ? `Your captain is already on the way, so a ₹${booking.cancelFeeAmount} cancellation fee applies.` : "Cancelling now is free."}</p>
        <div className="rt-reasons">
          {booking.cancelReasons.map((r) => (
            <label key={r} className={reason === r ? "active" : ""}><input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>
          ))}
        </div>
        {error && <p className="auth-error">{error}</p>}
        <div className="modal-actions">
          <button className="btn btn-soft" onClick={onClose} disabled={busy}>Keep ride</button>
          <button className="btn btn-danger" disabled={busy} onClick={async () => {
            setBusy(true);
            try { onCancelled(await bookingsApi.cancel(booking.id, reason)); } catch (e) { setError(errorText(e)); setBusy(false); }
          }}>{busy ? <Loader2 size={15} className="spin" /> : <X size={15} />} Cancel ride</button>
        </div>
      </div>
    </div>
  );
}

function ChatPanel({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { bookingsApi.messages(bookingId).then(setMessages).catch((e) => setError(errorText(e))); }, [bookingId]);
  useRealtimeEvent("chat.message", (m: ChatMessage) => { if (m.bookingId === bookingId) setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m])); });
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [messages]);
  const quick = ["I'm at the pickup point", "Please wait 2 minutes", "Where are you?", "Call me on arrival"];
  const send = async (body: string) => {
    if (!body.trim()) return;
    setText("");
    try {
      const m = await bookingsApi.sendMessage(bookingId, body);
      setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
    } catch (e) { setError(errorText(e)); }
  };
  return (
    <div className="rt-chat" role="dialog" aria-label="Chat with your captain">
      <header><b><MessageCircle size={16} /> Chat with captain</b><button onClick={onClose} aria-label="Close chat"><X size={17} /></button></header>
      <div className="rt-chat-list">
        {messages.length === 0 && <p className="rt-chat-empty">Messages stay inside Tulnad. Your number is never shared.</p>}
        {messages.map((m) => <div key={m.id} className={`rt-msg ${m.sender === "customer" ? "mine" : ""}`}>{m.body}<small>{new Date(m.createdAt).toLocaleTimeString("en-IN", { timeStyle: "short" })}</small></div>)}
        <div ref={end} />
      </div>
      {error && <p className="rt-chat-error">{error}</p>}
      <div className="rt-quick">{quick.map((q) => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Type a message" aria-label="Message" />
        <button type="submit" aria-label="Send"><Send size={16} /></button>
      </form>
    </div>
  );
}

function CompletedCard({ booking, onRated, setNotice, onBookAgain }: { booking: Booking; onRated: (b: Booking) => void; setNotice: (s: string) => void; onBookAgain: () => void }) {
  const [stars, setStars] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const f = booking.final!;
  const payable = booking.finalPayable ?? f.fare;
  const discount = Math.max(0, f.fare - payable);
  return (
    <div className="panel rt-done">
      <span className="rt-done-icon"><CheckCircle2 size={26} /></span>
      <h3>Ride completed</h3>
      <p>{booking.paymentMethod.startsWith("Cash") ? `Please pay ₹${payable} in cash to your captain.` : `₹${payable} due via ${booking.paymentMethod}. Online payment isn't connected yet, so no money was charged online.`}</p>
      <div className="rt-fare">
        <div><span>Base fare</span><b>₹{f.breakdown.baseFare}</b></div>
        <div><span>Distance ({f.distanceKm} km)</span><b>₹{f.breakdown.distanceCharge}</b></div>
        <div><span>Time ({f.durationMin} min)</span><b>₹{f.breakdown.timeCharge}</b></div>
        {f.breakdown.stopsFee > 0 && <div><span>Stops</span><b>₹{f.breakdown.stopsFee}</b></div>}
        {(f.breakdown.waitingCharge || 0) > 0 && <div><span>Waiting{booking.waitingMin ? ` (${booking.waitingMin} min)` : ""}</span><b>₹{f.breakdown.waitingCharge}</b></div>}
        {(f.breakdown.surcharge || 0) > 0 && <div><span>Night / peak surcharge</span><b>₹{f.breakdown.surcharge}</b></div>}
        {(f.breakdown.minFareAdjustment || 0) > 0 && <div><span>Minimum fare adjustment</span><b>₹{f.breakdown.minFareAdjustment}</b></div>}
        <div><span>Platform fee</span><b>₹{f.breakdown.platformFee}</b></div>
        {discount > 0 && <div><span>Promo {booking.promoCode}</span><b>− ₹{discount}</b></div>}
        <div className="total"><span>{discount > 0 ? "You pay" : "Total"}</span><b>₹{payable}</b></div>
      </div>
      {booking.rating ? (
        <p className="rt-rated"><Star size={14} fill="currentColor" /> You rated {booking.captain?.name || "your captain"} {booking.rating}/5. Thank you!</p>
      ) : (
        <div className="rt-rate">
          <b>How was your ride with {booking.captain?.name || "your captain"}?</b>
          <div className="rt-stars" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={stars === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} className={n <= stars ? "on" : ""} onClick={() => setStars(n)}><Star size={26} fill="currentColor" /></button>)}
          </div>
          <textarea value={feedback} maxLength={500} onChange={(e) => setFeedback(e.target.value)} placeholder="Tell us more (optional)" rows={2} />
          <button className="btn btn-green full" disabled={!stars || busy} onClick={async () => {
            setBusy(true);
            try { onRated(await bookingsApi.rate(booking.id, stars, feedback)); setNotice("Thanks for rating your captain!"); } catch (e) { setNotice(errorText(e)); } finally { setBusy(false); }
          }}><ShieldCheck size={15} /> Submit rating</button>
        </div>
      )}
      <button className="text-button rt-again" onClick={onBookAgain}>Book this route again <ArrowRight size={14} /></button>
    </div>
  );
}

