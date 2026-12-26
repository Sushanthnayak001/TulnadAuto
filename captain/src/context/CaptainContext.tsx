// Central captain state: session, availability, real browser GPS, ride offers, the active ride,
// notifications and toasts. Everything is driven by the shared backend + WebSocket events.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, errorText, type Fix } from "../services/api";
import { realtime, type ConnectionState } from "../services/realtime";
import type { Captain, Meta, Notification, Offer, OpenRequest, Presence, Ride } from "../types";
import { haversineKm } from "../../../shared/fare.js";

const ACTIVE = ["ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED", "RIDE_STARTED"];
const SEND_EVERY_MS = 4000; // while moving
const MIN_MOVE_M = 15;
const HEARTBEAT_MS = 25_000; // fresh fix even when stationary (watchPosition may go quiet)
export const POOR_ACCURACY_M = 100;

type Gps = { fix: Fix | null; error: string; tracking: boolean; lastSentAt: number | null };
type Toast = { id: number; text: string; tone: "info" | "success" | "error" };

type Ctx = {
  captain: Captain | null;
  loading: boolean;
  meta: Meta | null;
  setCaptain: (c: Captain | null) => void;
  refreshCaptain: () => Promise<void>;
  logout: () => Promise<void>;
  connection: ConnectionState;
  presence: Presence | null;
  gps: Gps;
  goOnline: () => Promise<void>;
  goOffline: () => Promise<void>;
  busyAvailability: boolean;
  offers: Offer[];
  acceptOffer: (id: string) => Promise<void>;
  rejectOffer: (id: string) => Promise<void>;
  openRequests: OpenRequest[];
  radiusKm: number | null;
  claimRequest: (bookingId: string) => Promise<boolean>;
  refreshOpenRequests: () => void;
  activeRide: Ride | null;
  setActiveRide: (r: Ride | null) => void;
  completedRide: Ride | null;
  dismissCompleted: () => void;
  notifications: Notification[];
  unread: number;
  markAllRead: () => void;
  toast: (text: string, tone?: Toast["tone"]) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  statsVersion: number;
};

const CaptainContext = createContext<Ctx | null>(null);
export const useCaptain = () => {
  const ctx = useContext(CaptainContext);
  if (!ctx) throw new Error("useCaptain outside provider");
  return ctx;
};

const toFix = (p: GeolocationPosition): Fix => ({
  lat: p.coords.latitude,
  lng: p.coords.longitude,
  accuracy: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null,
  heading: p.coords.heading ?? null,
  speed: p.coords.speed ?? null,
  timestamp: p.timestamp || Date.now(),
});
const geoErrorText = (e: GeolocationPositionError) =>
  e.code === 1
    ? "Location permission is blocked. Allow location for this site in your browser settings to go online."
    : e.code === 2
      ? "Your device couldn't determine its location. Check that GPS / location services are on."
      : "Getting your location timed out. Move to an open area and try again.";

function currentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share your location."));
    // The browser's own timeout only starts after permission is granted, so an unanswered
    // permission prompt would otherwise leave "Go online" spinning forever.
    const guard = window.setTimeout(() => reject(new Error("Still waiting for your location. Allow location access in the browser prompt, then tap Go Online again.")), 25000);
    navigator.geolocation.getCurrentPosition(
      (p) => { window.clearTimeout(guard); resolve(p); },
      (e) => { window.clearTimeout(guard); reject(new Error(geoErrorText(e))); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** Short chime for a new ride request (silently skipped if the browser blocks audio). */
function chime() {
  try {
    const ctx = new AudioContext();
    [0, 0.18].forEach((t, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = i ? 988 : 784;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.3);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.32);
    });
  } catch {
    /* no audio */
  }
}
function browserNotify(title: string, body: string, tag: string) {
  try {
    if ("Notification" in window && Notification.permission === "granted" && document.visibilityState !== "visible") {
      new Notification(title, { body, tag, icon: `${import.meta.env.BASE_URL}favicon.svg` });
    }
  } catch {
    /* unsupported */
  }
}

export function CaptainProvider({ children }: { children: ReactNode }) {
  const [captain, setCaptain] = useState<Captain | null>(null);
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("closed");
  const [presence, setPresence] = useState<Presence | null>(null);
  const [gps, setGps] = useState<Gps>({ fix: null, error: "", tracking: false, lastSentAt: null });
  const [busyAvailability, setBusyAvailability] = useState(false);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [openRequests, setOpenRequests] = useState<OpenRequest[]>([]);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [activeRide, setActiveRideState] = useState<Ride | null>(null);
  const [completedRide, setCompletedRide] = useState<Ride | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [statsVersion, setStatsVersion] = useState(0);
  const lastSent = useRef<{ at: number; lat: number; lng: number } | null>(null);
  const activeRef = useRef<Ride | null>(null);

  const toast = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  const dismissToast = (id: number) => setToasts((t) => t.filter((x) => x.id !== id));

  const setActiveRide = useCallback((r: Ride | null) => {
    if (r && r.status === "RIDE_COMPLETED") {
      setCompletedRide(r);
      activeRef.current = null;
      setActiveRideState(null);
      setStatsVersion((v) => v + 1);
      return;
    }
    const next = r && r.assignedToYou && ACTIVE.includes(r.status) ? r : null;
    activeRef.current = next;
    setActiveRideState(next);
  }, []);

  /* ---------------- session ---------------- */
  const refreshCaptain = useCallback(async () => {
    try {
      const c = await api.me();
      setCaptain(c);
      setPresence(c.presence);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setCaptain(null);
    }
  }, []);
  useEffect(() => {
    api.meta().then(setMeta).catch(() => undefined);
    refreshCaptain().finally(() => setLoading(false));
  }, [refreshCaptain]);

  const loggedIn = Boolean(captain);
  useEffect(() => {
    if (!loggedIn) {
      realtime.stop();
      return;
    }
    realtime.start();
    const offState = realtime.onState(setConnection);
    const sync = () => {
      api.offers().then(setOffers).catch(() => undefined);
      api.activeRide().then(setActiveRide).catch(() => undefined);
      api.notifications().then((r) => setNotifications(r.notifications)).catch(() => undefined);
      refreshCaptain();
    };
    sync();
    const offs = [
      offState,
      realtime.on("reconnected", sync),
      realtime.on("ride.offer", (o: Offer) => {
        setOffers((list) => (list.some((x) => x.id === o.id) ? list : [...list, o]));
        chime();
        browserNotify("New ride request", `${o.pickup.address.split(",")[0]} → ${o.destination.address.split(",")[0]} · ₹${o.estEarning}`, `offer-${o.id}`);
      }),
      realtime.on("ride.offer.closed", (d: { offerId: string; reason: string }) => {
        setOffers((list) => list.filter((x) => x.id !== d.offerId));
        if (d.reason === "TAKEN") toast("That ride was taken by another captain.");
        if (d.reason === "CANCELLED") toast("The customer cancelled that request.");
        if (d.reason === "EXPIRED") toast("Ride request expired.");
      }),
      realtime.on("booking.updated", (r: Ride) => {
        const mine = activeRef.current?.id === r.id;
        if (r.assignedToYou) setActiveRide(r);
        else if (mine) {
          setActiveRide(null);
          if (r.status === "CANCELLED") toast("The customer cancelled the ride.", "error");
        }
      }),
      realtime.on("presence.updated", (p: Presence) => setPresence(p)),
      realtime.on("account.updated", (c: Captain) => { setCaptain(c); setPresence(c.presence); }),
      realtime.on("notification", (n: Notification) => {
        setNotifications((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list]));
        if (n.type !== "NEW_RIDE_REQUEST") {
          toast(n.title, n.type === "CUSTOMER_CANCELLED" || n.type === "ACCOUNT_ALERT" ? "error" : "info");
          browserNotify(n.title, n.body, `n-${n.id}`);
        }
        if (["EARNINGS_UPDATED", "INCENTIVE", "NEW_RATING"].includes(n.type)) setStatsVersion((v) => v + 1);
      }),
      realtime.on("location.rejected", (d: { message: string }) => setGps((g) => ({ ...g, error: d.message }))),
    ];
    return () => offs.forEach((off) => off());
  }, [loggedIn, refreshCaptain, setActiveRide, toast]);

  /* ---------------- GPS tracking (only while online or on a ride) ---------------- */
  const sendFix = useCallback(async (fix: Fix, force = false) => {
    const prev = lastSent.current;
    const moved = prev ? haversineKm(prev, fix) * 1000 : Infinity;
    if (!force && prev && Date.now() - prev.at < SEND_EVERY_MS && moved < MIN_MOVE_M) return;
    lastSent.current = { at: Date.now(), lat: fix.lat, lng: fix.lng };
    if (!realtime.send("location", fix)) {
      try {
        await api.sendLocation(fix);
      } catch (e) {
        setGps((g) => ({ ...g, error: errorText(e) }));
        return;
      }
    }
    setGps((g) => ({ ...g, lastSentAt: Date.now(), error: "" }));
  }, []);

  const trackingWanted = Boolean(captain && (presence?.online || activeRide));
  useEffect(() => {
    if (!trackingWanted || !navigator.geolocation) {
      setGps((g) => ({ ...g, tracking: false }));
      return;
    }
    setGps((g) => ({ ...g, tracking: true }));
    const onPos = (p: GeolocationPosition) => {
      const fix = toFix(p);
      setGps((g) => ({ ...g, fix, error: "" }));
      sendFix(fix);
    };
    const onErr = (e: GeolocationPositionError) => setGps((g) => ({ ...g, error: geoErrorText(e) }));
    const watch = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
    const beat = window.setInterval(() => {
      navigator.geolocation.getCurrentPosition((p) => { const fix = toFix(p); setGps((g) => ({ ...g, fix })); sendFix(fix, true); }, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    }, HEARTBEAT_MS);
    return () => {
      navigator.geolocation.clearWatch(watch);
      window.clearInterval(beat);
    };
  }, [trackingWanted, sendFix]);

  /* ---------------- availability ---------------- */
  const goOnline = async () => {
    setBusyAvailability(true);
    try {
      if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => undefined);
      const pos = await currentPosition();
      const fix = toFix(pos);
      setGps((g) => ({ ...g, fix, error: "" }));
      const p = await api.setAvailability(true, fix);
      lastSent.current = { at: Date.now(), lat: fix.lat, lng: fix.lng };
      setPresence(p);
      refreshCaptain();
      toast("You're online. Ride requests near you will appear here.", "success");
    } catch (e) {
      setGps((g) => ({ ...g, error: errorText(e) }));
      toast(errorText(e), "error");
    } finally {
      setBusyAvailability(false);
    }
  };
  const goOffline = async () => {
    setBusyAvailability(true);
    try {
      setPresence(await api.setAvailability(false));
      setOffers([]);
      toast("You're offline. Location sharing has stopped.");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusyAvailability(false);
    }
  };

  /* ---------------- open-requests board (any distance) ---------------- */
  const boardWanted = Boolean(captain?.canWork && presence?.online && !activeRide);
  const boardRef = useRef(boardWanted);
  boardRef.current = boardWanted;
  const refreshOpenRequests = useCallback(() => {
    if (!boardRef.current) { setOpenRequests([]); return; }
    api.openRequests().then((r) => { setOpenRequests(r.requests); setRadiusKm(r.radiusKm); }).catch(() => undefined);
  }, []);
  useEffect(() => {
    refreshOpenRequests();
    if (!boardWanted) return;
    const offs = [
      realtime.on("requests.changed", (d: { vehicle: string }) => { if (!captain?.vehicle || d.vehicle === captain.vehicle.category) refreshOpenRequests(); }),
      realtime.on("reconnected", refreshOpenRequests),
    ];
    const t = window.setInterval(refreshOpenRequests, 15_000); // backstop; also refreshes distances as you move
    return () => { offs.forEach((off) => off()); window.clearInterval(t); };
  }, [boardWanted, refreshOpenRequests, captain?.vehicle]);

  /** Voluntarily accept an open request. The server re-checks availability and assigns atomically. */
  const claimRequest = async (bookingId: string) => {
    try {
      const ride = await api.claimRequest(bookingId);
      setOffers([]);
      setOpenRequests([]);
      setActiveRide(ride);
      toast(`Ride ${ride.code} accepted. Head to the pickup.`, "success");
      return true;
    } catch (e) {
      setOpenRequests((list) => list.filter((x) => x.bookingId !== bookingId));
      toast(errorText(e), "error");
      return false;
    }
  };

  /* ---------------- offers ---------------- */
  const acceptOffer = async (id: string) => {
    try {
      const ride = await api.acceptOffer(id);
      setOffers([]);
      setActiveRide(ride);
      toast(`Ride ${ride.code} accepted. Head to the pickup.`, "success");
    } catch (e) {
      setOffers((list) => list.filter((x) => x.id !== id));
      toast(errorText(e), "error");
    }
  };
  const rejectOffer = async (id: string) => {
    setOffers((list) => list.filter((x) => x.id !== id));
    try {
      await api.rejectOffer(id, "Declined by captain");
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const logout = async () => {
    try {
      if (presence?.online && !activeRide) await api.setAvailability(false);
    } catch {
      /* keep logging out */
    }
    await api.logout().catch(() => undefined);
    realtime.stop();
    setCaptain(null);
    setPresence(null);
    setOffers([]);
    setActiveRideState(null);
    setNotifications([]);
  };

  const markAllRead = () => {
    setNotifications((l) => l.map((n) => ({ ...n, read: true })));
    api.markRead("all").catch(() => undefined);
  };

  return (
    <CaptainContext.Provider
      value={{
        captain, loading, meta, setCaptain, refreshCaptain, logout, connection, presence, gps, goOnline, goOffline, busyAvailability,
        offers, acceptOffer, rejectOffer, openRequests, radiusKm, claimRequest, refreshOpenRequests, activeRide, setActiveRide, completedRide, dismissCompleted: () => setCompletedRide(null),
        notifications, unread: notifications.filter((n) => !n.read).length, markAllRead, toast, toasts, dismissToast, statsVersion,
      }}
    >
      {children}
    </CaptainContext.Provider>
  );
}
