import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle, ArrowDownUp, ArrowRight, Bike, Check, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, CreditCard, Eye, EyeOff,
  Headphones, Heart, Home, KeyRound, Loader2, LocateFixed, LockKeyhole, LogOut,
  MapPin, Menu, Minus, Navigation, Plus, Search, Settings,
  Shield, ShieldCheck, Siren, Smartphone, Wallet as WalletIcon, X,
  Bell, CarFront, CalendarDays, Gift, Mail, Phone, UserRound,
} from "lucide-react";
import { cultureAssets } from "./cultureAssets";
import tulnadBikePhoto from "./assets/vehicles/tulnad-bike.jpg";
import tulnadAutoPhoto from "./assets/vehicles/tulnad-auto.jpg";
import tulnadCarPhoto from "./assets/vehicles/tulnad-car.jpg";
import { GoogleBookingMap, reverseGeocode, type PickTarget, type RouteStatus } from "./GoogleBookingMap";
import { LocationInput } from "./LocationInput";
import { Landing } from "./Landing";
import { SavedPlacesPage } from "./SavedPlaces";
import { api, bookingsApi, notificationsApi, platformApi, type AppNotification, type Booking, type LivePromotion, type BookingInput, type EmergencyContact, type Quote, type SavedPlace, type SupportCase, type User, type WalletState } from "./api";
import { RideTracking } from "./RideTracking";
import { realtime, useRealtimeEvent } from "./realtime";
import { calculateDynamicFare, getGoogleMapsApiKey, LatLngLiteral, pricingRules, RouteInfo, setPricingRules } from "./googleMaps";

type Ride = {
  id: string;
  bookingId?: string;
  pickupPoint?: LatLngLiteral;
  destinationPoint?: LatLngLiteral;
  pickup: string;
  destination: string;
  vehicle: string;
  fare: number;
  payment?: string;
  date: string;
  status: "Confirmed" | "Completed" | "Cancelled";
};
type UserProfile = { name: string; mobile: string; email: string };
const AFTER_LOGIN = "tulnad-after-login";
const PUBLIC_ROUTES = ["/", "/login", "/register"];
const navItems = [
  { label: "Home", path: "/dashboard", icon: Home },
  { label: "Book a Ride", path: "/book", icon: Navigation },
  { label: "My Rides", path: "/rides", icon: CarFront },
  { label: "Wallet", path: "/wallet", icon: WalletIcon },
  { label: "Offers", path: "/offers", icon: Gift },
  { label: "Saved Places", path: "/saved", icon: Heart },
  { label: "Help & Support", path: "/support", icon: Headphones },
  { label: "Settings", path: "/settings", icon: Settings },
];
export type TripStop = { address: string; coords: LatLngLiteral | null };
type TripBodyFn = () => Omit<BookingInput, "requestKey" | "paymentMethod">;
// Display details only: prices come from the server (Management pricing), never from this list.
const vehicles: { name: string; icon: typeof Bike | typeof AutoRickshawIcon; photo: string; capacity: number; fare: number | null; detail: string }[] = [
  { name: "Tulnad Bike", icon: Bike, photo: tulnadBikePhoto, capacity: 1, fare: null, detail: "Quick & affordable" },
  { name: "Tulnad Auto", icon: AutoRickshawIcon, photo: tulnadAutoPhoto, capacity: 3, fare: null, detail: "Local & convenient" },
  { name: "Tulnad Car", icon: CarFront, photo: tulnadCarPhoto, capacity: 4, fare: null, detail: "Comfort & spacious" },
];

/** Vehicle categories enabled by Management (falls back to the built-in three until /api/pricing loads). */
function availableVehicles() {
  const rules = pricingRules();
  if (!rules) return vehicles;
  return rules.map((r) => {
    const known = vehicles.find((v) => v.name === r.key);
    const fromFare = calculateDynamicFare(r.key, 2, 6, 0).estimatedTotal;
    if (known) return { ...known, capacity: r.capacity, fare: fromFare, detail: r.description || known.detail };
    return { name: r.key, icon: getVehicleIcon(r.key), photo: r.key.includes("Bike") ? tulnadBikePhoto : r.key.includes("Auto") ? tulnadAutoPhoto : tulnadCarPhoto, capacity: r.capacity, fare: fromFare, detail: r.description || r.label };
  });
}

function getVehicleIcon(vehicleName: string) {
  if (vehicleName.includes("Bike")) return Bike;
  if (vehicleName.includes("Auto")) return AutoRickshawIcon;
  return CarFront;
}

function AutoRickshawIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 16V10.5C5 7.5 7.2 5 10.5 5H15.5C17.8 5 19.5 6.8 19.5 9.2V16" />
      <path d="M3.5 16H20.5" />
      <path d="M8.5 5V11H19" />
      <path d="M12.5 5V11" />
      <circle cx="7" cy="17.5" r="2" />
      <circle cx="17" cy="17.5" r="2" />
      <path d="M5 11H8.5" />
    </svg>
  );
}
function toRide(b: Booking): Ride {
  return {
    id: b.code,
    bookingId: b.id,
    pickup: b.pickup.address,
    destination: b.destination.address,
    pickupPoint: { lat: b.pickup.lat, lng: b.pickup.lng },
    destinationPoint: { lat: b.destination.lat, lng: b.destination.lng },
    vehicle: b.vehicle,
    fare: b.finalPayable ?? b.final?.fare ?? b.estimate.fare,
    payment: b.paymentMethod,
    date: new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(b.createdAt)),
    status: b.status === "RIDE_COMPLETED" ? "Completed" : b.status === "CANCELLED" ? "Cancelled" : "Confirmed",
  };
}

function Brand({ inverse = false, withTagline = false }: { inverse?: boolean; withTagline?: boolean }) {
  return <a className={`brand ${inverse ? "inverse" : ""}`} href="#/">
    <span className="brand-mark"><span /></span>
    <span className="brand-text">
      <span>TULNAD<sup>®</sup></span>
      {withTagline && <small>Move with Tulnad</small>}
    </span>
  </a>;
}

function SidebarCoastalArt() {
  return (
    <svg className="sidebar-coastal-art" viewBox="0 0 220 120" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="sideSunset" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#092F30" stopOpacity="0" />
          <stop offset="45%" stopColor="#D97E38" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#F4B942" stopOpacity="0.72" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="220" height="120" fill="url(#sideSunset)" />
      <circle cx="136" cy="68" r="18" fill="#F4B942" opacity="0.88" />
      <path d="M0 84 Q55 76 115 83 T220 79 L220 120 L0 120 Z" fill="#082425" opacity="0.78" />
      <path d="M0 98 Q75 91 150 98 T220 94 L220 120 L0 120 Z" fill="#061D1E" />
      {/* Coastal palm silhouettes */}
      <path d="M24 98 Q30 66 20 38" stroke="#061D1E" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M20 38 Q6 32 0 42 M20 38 Q12 24 25 20 M20 38 Q36 28 42 40 M20 38 Q34 42 36 52" stroke="#061D1E" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M52 100 Q54 74 47 52" stroke="#061D1E" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M47 52 Q36 46 30 55 M47 52 Q42 39 52 36 M47 52 Q60 44 65 54" stroke="#061D1E" strokeWidth="2" strokeLinecap="round" />
      {/* Small coastal fishing boat */}
      <path d="M126 93 Q138 98 152 93 L147 97 L131 97 Z" fill="#061D1E" />
      <path d="M139 93 L139 81" stroke="#061D1E" strokeWidth="1.4" />
    </svg>
  );
}

function App() {
  const [route, setRoute] = useState(window.location.hash.replace("#", "") || "/");
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const rides = bookings.map(toRide);
  const [trackedId, setTrackedId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // Wallet balance and history come from the backend database (no browser-stored balance).
  const [walletState, setWalletState] = useState<WalletState | null>(null);
  const wallet = walletState?.balance ?? 0;
  // Trips start empty: the customer chooses every point (no pre-filled demo route).
  const [pickup, setPickupText] = useState("");
  const [destination, setDestinationText] = useState("");
  const [pickupCoords, setPickupCoords] = useState<LatLngLiteral | null>(null);
  const [destinationCoords, setDestinationCoords] = useState<LatLngLiteral | null>(null);
  const [stops, setStops] = useState<TripStop[]>([]);
  const [routeStatus, setRouteStatus] = useState<RouteStatus>({ state: "idle", message: "" });
  const [scheduleMode, setScheduleMode] = useState<"now" | "later">("now");
  const [scheduleTime, setScheduleTime] = useState("09:30");
  const [vehicle, setVehicle] = useState("Tulnad Car");
  const [city, setCity] = useState("Mangaluru");
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notice, setNotice] = useState("");

  // Typing a new address invalidates any exact coordinates attached to the old one.
  const setPickup = (value: string) => { setPickupText(value); setPickupCoords(null); };
  const setDestination = (value: string) => { setDestinationText(value); setDestinationCoords(null); };
  /** Sets a trip point together with its exact coordinates (search, saved place, GPS, map tap or marker drag). */
  const setPoint = (target: PickTarget, address: string, coords: LatLngLiteral | null) => {
    if (target === "pickup") { setPickupText(address); setPickupCoords(coords); }
    else if (target === "destination") { setDestinationText(address); setDestinationCoords(coords); }
    else {
      const idx = Number(target.slice(5));
      setStops((list) => list.map((s, i) => (i === idx ? { address, coords } : s)));
    }
  };
  const swapPoints = () => {
    setPickupText(destination); setPickupCoords(destinationCoords);
    setDestinationText(pickup); setDestinationCoords(pickupCoords);
  };

  const [, setPricingTick] = useState(0);
  useEffect(() => {
    platformApi.pricing().then((r) => {
      setPricingRules(r.categories, r.platformFee);
      setPricingTick((t) => t + 1);
      setVehicle((v) => (r.categories.some((c) => c.key === v) ? v : r.categories[0]?.key ?? v));
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    const onHash = () => setRoute(window.location.hash.replace("#", "") || "/");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    api.me()
      .then((existing) => {
        setUser(existing);
        // Already signed in: skip the login/register screens.
        if (["#/login", "#/register"].includes(window.location.hash)) window.location.hash = "/dashboard";
      })
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);
  const refreshWallet = () => { platformApi.wallet().then(setWalletState).catch(() => undefined); };
  useEffect(() => {
    if (!user) { setWalletState(null); return; }
    refreshWallet();
  }, [user?.id]);
  // Real bookings, notifications and the live connection belong to the signed-in customer.
  const refreshBookings = () => { bookingsApi.list().then(setBookings).catch(() => undefined); refreshWallet(); };
  useEffect(() => {
    if (!user) { realtime.stop(); setBookings([]); setNotifications([]); return; }
    realtime.start();
    refreshBookings();
    notificationsApi.list().then((r) => setNotifications(r.notifications)).catch(() => undefined);
    return () => realtime.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  useRealtimeEvent("booking.updated", (b: Booking) => setBookings((list) => (list.some((x) => x.id === b.id) ? list.map((x) => (x.id === b.id ? b : x)) : [b, ...list])));
  useRealtimeEvent("notification", (n: AppNotification) => {
    setNotifications((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list]));
    setNotice(n.title);
  });
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const navigate = (path: string) => { window.location.hash = path; };
  const isPublic = PUBLIC_ROUTES.includes(route);

  // Customer pages need a session: remember where they were going, then send them to login.
  useEffect(() => {
    if (!authChecked || isPublic || user) return;
    try { sessionStorage.setItem(AFTER_LOGIN, route); } catch { /* ignore */ }
    navigate("/login");
  }, [authChecked, isPublic, user, route]);

  const onAuthed = (signedIn: User) => {
    setUser(signedIn);
    let next = "/dashboard";
    try {
      next = sessionStorage.getItem(AFTER_LOGIN) || next;
      sessionStorage.removeItem(AFTER_LOGIN);
    } catch { /* ignore */ }
    navigate(PUBLIC_ROUTES.includes(next) ? "/dashboard" : next);
  };
  const logout = async () => {
    try { await api.logout(); } catch { /* the session is dropped locally either way */ }
    try { sessionStorage.removeItem(AFTER_LOGIN); } catch { /* ignore */ }
    // Move to the public landing page in the same render that clears the user,
    // so the login guard for customer pages doesn't fire on the way out.
    navigate("/");
    setRoute("/");
    setUser(null);
    setPickupText(""); setPickupCoords(null);
    setDestinationText(""); setDestinationCoords(null);
    setStops([]);
  };
  const updateProfile = async (next: UserProfile) => {
    setUser(await api.updateMe(next)); // errors are shown on the profile form
    setNotice("Profile details saved to your account.");
  };
  const usePlace = (place: SavedPlace, as: "pickup" | "destination") => {
    const coords = place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng } : null;
    setPoint(as, place.address, coords);
    navigate("/book");
    setNotice(as === "pickup" ? `Pickup set to ${place.name}.` : `Destination set to ${place.name}. Choose your pickup and ride.`);
  };
  const tripBody = () => {
    if (!pickupCoords) throw new Error("Your pickup isn't pinned yet. Choose a suggestion or saved place, tap the map, or use your current location.");
    if (!destinationCoords) throw new Error("Your destination isn't pinned yet. Choose a suggestion or saved place, or tap the map.");
    const chosenStops = stops.filter((x) => x.address.trim());
    if (chosenStops.some((x) => !x.coords)) throw new Error("Choose each stop from the suggestions or the map, or remove it.");
    let scheduledFor: number | undefined;
    if (scheduleMode === "later") {
      const [h, m] = scheduleTime.split(":").map(Number);
      const t = new Date();
      t.setHours(h, m, 0, 0);
      if (t.getTime() < Date.now()) t.setDate(t.getDate() + 1);
      scheduledFor = t.getTime();
    }
    return {
      vehicle,
      pickup: { address: pickup, ...pickupCoords },
      destination: { address: destination, ...destinationCoords },
      stops: chosenStops.map((x) => ({ address: x.address, ...(x.coords as LatLngLiteral) })),
      // Only a real Google route is sent; without one the server uses its own labelled estimate.
      routeDistanceKm: routeStatus.state === "ok" ? routeInfo?.distanceKm : undefined,
      routeDurationMin: routeStatus.state === "ok" ? routeInfo?.durationMin : undefined,
      scheduledFor,
    };
  };
  const quoteRide = (promoCode?: string) => platformApi.quote({ ...tripBody(), promoCode: promoCode || undefined });
  const confirmRide = async (paymentMethod: string, instructions: string, requestKey: string, promoCode?: string) => {
    const { booking } = await bookingsApi.create({ ...tripBody(), paymentMethod, instructions, requestKey, promoCode: promoCode || undefined });
    setBookings((list) => [booking, ...list.filter((x) => x.id !== booking.id)]);
    setTrackedId(booking.id);
    navigate("/tracking");
    setNotice(booking.status === "SCHEDULED" ? "Ride scheduled. We'll find your captain before pickup time." : `Booking ${booking.code} confirmed. Finding a nearby captain…`);
  };
  const bookAgain = (b: { pickup: string; destination: string; pickupPoint?: LatLngLiteral; destinationPoint?: LatLngLiteral }) => {
    setPickupText(b.pickup); setPickupCoords(b.pickupPoint || null);
    setDestinationText(b.destination); setDestinationCoords(b.destinationPoint || null);
    setStops([]);
    setRouteInfo(null);
    navigate("/book");
  };

  if (route === "/") return <Landing navigate={navigate} />;
  if (route === "/register" || route === "/login") {
    return <AuthPage type={route.slice(1) as "login" | "register"} onAuthed={onAuthed} navigate={navigate} />;
  }
  if (!authChecked || !user) return <div className="session-loading" role="status"><span className="spin-ring" /> Loading your Tulnad account…</div>;
  const profile: UserProfile = user;

  return <div className="app-shell">
    <Sidebar route={route} navigate={navigate} isOpen={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
    <main className={`main-content ${route === "/dashboard" ? "is-dashboard" : ""}`}>
      <Topbar profile={profile} notifications={notifications} onReadAll={() => { notificationsApi.markAllRead().catch(() => undefined); setNotifications((l) => l.map((n) => ({ ...n, read: true }))); }} onLogout={logout} city={city} setCity={setCity} navigate={navigate} onMenu={() => setMobileNavOpen(true)} isDashboard={route === "/dashboard"} />
      {route === "/dashboard" && <Dashboard profile={profile} city={city} rides={rides} setVehicle={setVehicle} setScheduleMode={setScheduleMode} navigate={navigate} />}
      {route === "/book" && <Booking pickup={pickup} destination={destination} pickupCoords={pickupCoords} destinationCoords={destinationCoords} stops={stops} setStops={setStops} setPoint={setPoint} setPickupText={setPickup} setDestinationText={setDestination} swapPoints={swapPoints} scheduleMode={scheduleMode} setScheduleMode={setScheduleMode} scheduleTime={scheduleTime} setScheduleTime={setScheduleTime} vehicle={vehicle} setVehicle={setVehicle} routeInfo={routeInfo} setRouteInfo={setRouteInfo} routeStatus={routeStatus} setRouteStatus={setRouteStatus} tripBody={tripBody} setNotice={setNotice} navigate={navigate} />}
      {route === "/fare" && <FarePage vehicle={vehicle} pickup={pickup} destination={destination} stops={stops} scheduleMode={scheduleMode} scheduleTime={scheduleTime} routeBlocked={!pickupCoords || !destinationCoords ? "Your pickup or destination isn't pinned yet. Go back and choose them." : routeStatus.state === "no-route" ? routeStatus.message : ""} wallet={wallet} onQuote={quoteRide} onConfirm={confirmRide} />}
      {route === "/tracking" && <RideTracking key={trackedId || "active"} bookingId={trackedId} setNotice={setNotice} navigate={navigate} onBookAgain={(b) => bookAgain(toRide(b))} />}
      {route === "/safety" && <Safety setNotice={setNotice} navigate={navigate} />}
      {route === "/rides" && <RidesPage rides={rides} navigate={navigate} onTrack={(id) => { setTrackedId(id); navigate("/tracking"); }} onBookAgain={bookAgain} />}
      {route === "/wallet" && <WalletPage state={walletState} />}
      {route === "/offers" && <OffersPage navigate={navigate} setNotice={setNotice} />}
      {route === "/saved" && <SavedPlacesPage setNotice={setNotice} onSetPickup={(place) => usePlace(place, "pickup")} onRideHere={(place) => usePlace(place, "destination")} renderBanner={(addButton) => <CulturalBanner theme="landmark-coast" eyebrow="ನಮ್ಮ ಊರು · TULUNAD LANDMARKS" title="Saved Places" subtitle="Your home, office and favourite spots, with your own photos, ready for one-tap rides." image={cultureAssets.guttuMane.src} imageAlt={cultureAssets.guttuMane.title} action={addButton} />} />}
      {route === "/profile" && <ProfilePage profile={profile} memberSince={user.memberSince} setProfile={updateProfile} wallet={wallet} completedRides={bookings.filter((b) => b.status === "RIDE_COMPLETED").length} />}
      {route === "/support" && <SupportPage setNotice={setNotice} />}
      {route === "/settings" && <SettingsPage onLogout={logout} setNotice={setNotice} />}
      {!["/dashboard", "/book", "/fare", "/tracking", "/safety", "/rides", "/wallet", "/offers", "/saved", "/profile", "/support", "/settings"].includes(route) && <Dashboard profile={profile} city={city} rides={rides} setVehicle={setVehicle} setScheduleMode={setScheduleMode} navigate={navigate} />}
    </main>
    {notice && <div className="toast"><CheckCircle2 size={18} />{notice}<button onClick={() => setNotice("")}><X size={15} /></button></div>}
  </div>;
}

function AuthPage({ type, onAuthed, navigate }: { type: "login" | "register"; onAuthed: (user: User) => void; navigate: (p: string) => void }) {
  const [showPassword, setShowPassword] = useState(false);
  const [tab, setTab] = useState<"otp" | "password">("otp");
  const [sent, setSent] = useState(false);
  const [demoCode, setDemoCode] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", mobile: "", email: "", password: "", confirm: "", terms: false });
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetDone, setResetDone] = useState("");
  const update = (key: string, value: string | boolean) => { setForm((v) => ({ ...v, [key]: value })); setError(""); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (type === "register" && form.password !== form.confirm) return setError("Passwords do not match.");
    if (type === "register" && !form.terms) return setError("Please accept the Terms & Conditions.");
    setBusy(true);
    try {
      if (type === "register") {
        onAuthed(await api.register({ name: form.name, mobile: form.mobile, email: form.email, password: form.password }));
      } else if (tab === "password") {
        onAuthed(await api.login(form.email, form.password));
      } else if (!sent) {
        const res = await api.requestOtp(form.mobile);
        setSent(true);
        setDemoCode(res.demoCode || "");
      } else {
        onAuthed(await api.verifyOtp(form.mobile, otp));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return <div className="auth-page">
    <section className={`auth-visual ${type === "login" ? "login-visual" : ""}`}>
      <div className="auth-image" style={{ backgroundImage: `url(${type === "register" ? cultureAssets.guttuMane.src : cultureAssets.panamburBeach.src})` }} />
      <div className="auth-visual-overlay" />
      <Brand inverse />
      <div className="auth-message"><span className="eyebrow">THE COAST IS CLOSER</span><h1>{type === "register" ? <>Join<br />Tulnad.</> : <>Welcome<br />Back!</>}</h1><p>{type === "register" ? "Create your account and start riding in Tulnad." : "Login to book rides, track your journey and more."}</p><div className="slider-dots"><i /><i /><i /></div></div>
      <button className="back-home" onClick={() => navigate("/")}>← Back to Home</button>
    </section>
    <section className="auth-form-wrap">
      <div className="auth-form-head"><Brand /><button className="icon-btn" onClick={() => navigate("/")} aria-label="Close"><X size={19} /></button></div>
      {forgotOpen ? <ForgotPassword onDone={(msg) => { setForgotOpen(false); setResetDone(msg); setTab("password"); }} onCancel={() => setForgotOpen(false)} /> : <form className="auth-form" onSubmit={submit}>
        <span className="eyebrow">{type === "register" ? "YOUR RIDE STARTS HERE" : "GOOD TO SEE YOU AGAIN"}</span>
        <h2>{type === "register" ? "Create Account" : "Login to Tulnad"}</h2>
        <p className="form-subtitle">{type === "register" ? "Sign up for a smoother ride, every time." : "Your next ride is just a tap away."}</p>
        {type === "register" ? <>
          <label className="field"><UserRound size={16} /><input required placeholder="Full Name" value={form.name} onChange={(e) => update("name", e.target.value)} /></label>
          <label className="field"><Phone size={16} /><span className="country-code">🇮🇳 +91</span><input required inputMode="numeric" minLength={10} maxLength={10} placeholder="Mobile Number" value={form.mobile} onChange={(e) => update("mobile", e.target.value.replace(/\D/g, ""))} /></label>
          <label className="field"><Mail size={16} /><input required type="email" placeholder="Email Address" value={form.email} onChange={(e) => update("email", e.target.value)} /></label>
          <label className="field"><LockKeyhole size={16} /><input required minLength={8} type={showPassword ? "text" : "password"} placeholder="Password (8+ characters)" value={form.password} onChange={(e) => update("password", e.target.value)} /><button type="button" className="field-action" onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></label>
          <label className="field"><KeyRound size={16} /><input required type={showPassword ? "text" : "password"} placeholder="Confirm Password" value={form.confirm} onChange={(e) => update("confirm", e.target.value)} /></label>
          <label className="terms"><input type="checkbox" checked={form.terms} onChange={(e) => update("terms", e.target.checked)} /><span>I agree to TULNAD's Terms & Conditions and Privacy Policy</span></label>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="btn btn-green full" type="submit" disabled={busy}>{busy ? "Creating account…" : "Create Account"} <ArrowRight size={16} /></button>
        </> : <>
          <div className="auth-tabs"><button type="button" className={tab === "otp" ? "active" : ""} onClick={() => { setTab("otp"); setError(""); }}>Mobile (OTP)</button><button type="button" className={tab === "password" ? "active" : ""} onClick={() => { setTab("password"); setError(""); }}>Email & Password</button></div>
          {tab === "otp" ? <>
            <label className="field"><Phone size={16} /><span className="country-code">🇮🇳 +91</span><input required inputMode="numeric" minLength={10} maxLength={10} placeholder="Enter mobile number" value={form.mobile} onChange={(e) => update("mobile", e.target.value.replace(/\D/g, ""))} /></label>
            {sent && <label className="field"><LockKeyhole size={16} /><input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="Enter the 6-digit code" value={otp} onChange={(e) => { setOtp(e.target.value.replace(/\D/g, "")); setError(""); }} /></label>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="btn btn-green full" type="submit" disabled={busy}>{busy ? "Please wait…" : sent ? "Verify & Login" : "Send OTP"} <ArrowRight size={16} /></button>
            {sent && demoCode && <p className="demo-hint">SMS isn't connected yet. Your one-time code is <b>{demoCode}</b>.</p>}
            {sent && <button type="button" className="text-button auth-resend" onClick={() => { setSent(false); setOtp(""); setDemoCode(""); }}>Change number / resend code</button>}
            <div className="or-divider"><span>or</span></div><button type="button" className="btn btn-soft full" onClick={() => { setTab("password"); setSent(false); setError(""); }}>Login with Password</button>
          </> : <>
            <label className="field"><Mail size={16} /><input required type="email" placeholder="Email Address" value={form.email} onChange={(e) => update("email", e.target.value)} /></label>
            <label className="field"><LockKeyhole size={16} /><input required type={showPassword ? "text" : "password"} placeholder="Password" value={form.password} onChange={(e) => update("password", e.target.value)} /><button type="button" className="field-action" onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></label>
            <div className="forgot-row"><button type="button" className="text-button" onClick={() => { setForgotOpen(true); setError(""); setResetDone(""); }}>Forgot Password?</button></div>
            {resetDone && <p className="demo-hint" role="status">{resetDone}</p>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="btn btn-green full" type="submit" disabled={busy}>{busy ? "Logging in…" : "Login"} <ArrowRight size={16} /></button>
          </>}
        </>}
        <p className="auth-switch">{type === "register" ? "Already have an account?" : "New to Tulnad?"} <a href={type === "register" ? "#/login" : "#/register"}>{type === "register" ? "Login" : "Register Now"}</a></p>
      </form>}
      <small className="auth-legal">By continuing, you agree to Tulnad's Terms of Service.</small>
    </section>
  </div>;
}

/** Password reset with a one-time code sent to the account's mobile number. */
function ForgotPassword({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const [step, setStep] = useState<"mobile" | "reset">("mobile");
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [demoCode, setDemoCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (step === "reset" && password !== confirm) { setError("Passwords do not match."); return; }
    setBusy(true);
    try {
      if (step === "mobile") {
        const r = await api.forgotPassword(mobile);
        setDemoCode(r.demoCode || "");
        setStep("reset");
      } else {
        await api.resetPassword(mobile, code, password);
        onDone("Password changed. Log in with your new password (you've been signed out on other devices).");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return <form className="auth-form" onSubmit={submit}>
    <span className="eyebrow">ACCOUNT RECOVERY</span>
    <h2>Reset your password</h2>
    <p className="form-subtitle">{step === "mobile" ? "Enter the mobile number on your Tulnad account. We'll send a one-time code." : `Enter the code sent to +91 ${mobile} and choose a new password.`}</p>
    {step === "mobile" ? <label className="field"><Phone size={16} /><span className="country-code">🇮🇳 +91</span><input required autoFocus inputMode="numeric" minLength={10} maxLength={10} aria-label="Mobile number" placeholder="Mobile number" value={mobile} onChange={(e) => { setMobile(e.target.value.replace(/\D/g, "")); setError(""); }} /></label> : <>
      <label className="field"><KeyRound size={16} /><input required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-label="Reset code" placeholder="6-digit code" value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, "")); setError(""); }} /></label>
      <label className="field"><LockKeyhole size={16} /><input required minLength={8} type="password" autoComplete="new-password" aria-label="New password" placeholder="New password (8+ characters)" value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} /></label>
      <label className="field"><LockKeyhole size={16} /><input required minLength={8} type="password" autoComplete="new-password" aria-label="Confirm new password" placeholder="Confirm new password" value={confirm} onChange={(e) => { setConfirm(e.target.value); setError(""); }} /></label>
      {demoCode && <p className="demo-hint">SMS isn't connected yet. Your reset code is <b>{demoCode}</b>.</p>}
    </>}
    {error && <p className="auth-error" role="alert">{error}</p>}
    <button className="btn btn-green full" type="submit" disabled={busy}>{busy ? "Please wait…" : step === "mobile" ? "Send reset code" : "Change password"} <ArrowRight size={16} /></button>
    {step === "reset" && <button type="button" className="text-button auth-resend" disabled={busy} onClick={() => { setStep("mobile"); setCode(""); setDemoCode(""); }}>Change number / resend code</button>}
    <button type="button" className="btn btn-soft full" onClick={onCancel}>Back to login</button>
  </form>;
}

function Sidebar({ route, navigate, isOpen, onClose }: { route: string; navigate: (p: string) => void; isOpen: boolean; onClose: () => void }) {
  return <>
    {isOpen && <button className="mobile-nav-backdrop" aria-label="Close navigation" onClick={onClose} />}
    <aside className={`sidebar ${isOpen ? "mobile-open" : ""}`}>
    <Brand inverse withTagline />
    <button className="sidebar-close icon-btn" aria-label="Close navigation" onClick={onClose}><X size={17} /></button>
    <nav>{navItems.map(({ label, path, icon: Icon }) => {
      const active = route === path;
      return <button key={label} className={`side-link ${active ? "active" : ""}`} onClick={() => { navigate(path); onClose(); }}><Icon size={17} /><span>{label}</span>{label === "Offers" && <i className="nav-dot" />}</button>;
    })}</nav>
    <div className="sidebar-bottom-art">
      <SidebarCoastalArt />
      <div className="sidebar-bottom-copy">
        <span>Tulunad's Own<br />Ride Platform</span>
        <small>Our Coast, Our Journey</small>
      </div>
    </div>
    </aside>
  </>;
}

function Topbar({ profile, notifications, onReadAll, onLogout, city, setCity, navigate, onMenu, isDashboard }: { profile: UserProfile; notifications: AppNotification[]; onReadAll: () => void; onLogout: () => void; city: string; setCity: (c: string) => void; navigate: (p: string) => void; onMenu: () => void; isDashboard: boolean }) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [cityOpen, setCityOpen] = useState(false);
  const path = window.location.hash.replace("#", "");
  const titles: Record<string, string> = { "/dashboard": "Home", "/book": "Book a Ride", "/fare": "Fare Estimation & Payment", "/tracking": "Live Ride Tracking", "/rides": "My Rides", "/wallet": "Wallet", "/offers": "Offers & Festivals", "/saved": "Saved Places", "/profile": "My Profile", "/support": "Help & Support", "/settings": "Settings", "/safety": "Safety & SOS" };
  const coastalCities = ["Mangaluru", "Udupi", "Manipal", "Surathkal", "Kasaragod"];
  return <header className={`topbar ${isDashboard ? "topbar-overlay" : ""}`}>
    <div className="topbar-left">
      <button className="icon-btn mobile-nav-toggle" aria-label="Open navigation" onClick={onMenu}><Menu size={18} /></button>
      <div className="mobile-brand"><Brand inverse={isDashboard} /></div>
      {!isDashboard && <div className="breadcrumb"><span>Customer</span><ChevronRight size={14} /><b>{titles[path] || "Your account"}</b></div>}
    </div>
    <div className="top-actions">
      <div className="popover-anchor">
        <button className="city-selector-pill" aria-expanded={cityOpen} onClick={() => { setCityOpen(!cityOpen); setNotificationsOpen(false); setProfileOpen(false); }}>
          <MapPin size={14} />
          <span>{city}</span>
          <ChevronDown size={13} />
        </button>
        {cityOpen && (
          <div className="top-popover city-popover">
            <b>Select Coastal Hub</b>
            {coastalCities.map((c) => (
              <button key={c} className={city === c ? "selected-city" : ""} onClick={() => { setCity(c); setCityOpen(false); }}>
                <span>{c}</span>
                {city === c && <Check size={14} />}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="popover-anchor"><button className="icon-btn notification" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={() => { if (!notificationsOpen) onReadAll(); setNotificationsOpen(!notificationsOpen); setProfileOpen(false); setCityOpen(false); }}><Bell size={18} />{notifications.some((n) => !n.read) && <i />}</button>
        {notificationsOpen && <div className="top-popover notification-popover"><b>Notifications</b>{notifications.length === 0 ? <p>You're all caught up. Ride updates will appear here.</p> : <ul className="notif-list">{notifications.slice(0, 6).map((n) => <li key={n.id} className={n.read ? "" : "unread"}><b>{n.title}</b><small>{n.body}</small></li>)}</ul>}<button onClick={() => { setNotificationsOpen(false); onReadAll(); navigate("/rides"); }}>View your rides <ArrowRight size={13} /></button></div>}
      </div>
      <div className="popover-anchor"><button className="profile-chip" aria-expanded={profileOpen} onClick={() => { setProfileOpen(!profileOpen); setNotificationsOpen(false); setCityOpen(false); }}><span className="avatar">{profile.name.charAt(0).toUpperCase()}</span><span>{profile.name.split(" ")[0]}</span><ChevronDown size={14} /></button>
        {profileOpen && <div className="top-popover profile-popover"><b>{profile.name}</b><small>{profile.email}</small><button onClick={() => { setProfileOpen(false); navigate("/profile"); }}><UserRound size={14} /> My Profile</button><button onClick={() => { setProfileOpen(false); navigate("/settings"); }}><Settings size={14} /> Settings</button><button onClick={() => { setProfileOpen(false); onLogout(); }}><LogOut size={14} /> Log out</button></div>}
      </div>
    </div>
  </header>;
}

function CulturalBanner({ theme, eyebrow, title, subtitle, image, imageAlt, action }: { theme: string; eyebrow: string; title: string; subtitle: string; image?: string; imageAlt?: string; action?: React.ReactNode }) {
  return (
    <section className={`cultural-banner theme-${theme}`}>
      <div className="cultural-banner-motif" aria-hidden="true" />
      <div className="cultural-banner-copy">
        <span className="cultural-eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div className="cultural-banner-right">
        {image && (
          <div className="cultural-banner-thumb">
            <img src={image} alt={imageAlt || title} />
          </div>
        )}
        {action && <div className="cultural-banner-action">{action}</div>}
      </div>
    </section>
  );
}

function Dashboard({ profile, city, rides, setVehicle, setScheduleMode, navigate }: { profile: UserProfile; city: string; rides: Ride[]; setVehicle: (v: string) => void; setScheduleMode: (m: "now" | "later") => void; navigate: (p: string) => void }) {
  const carouselRef = useRef<HTMLDivElement>(null);
  const recentList = rides.slice(0, 2);
  const culturalExperiences = [
    { ...cultureAssets.yakshagana, desc: "Vibrant folk theatre & coastal storytelling" },
    { ...cultureAssets.kambala, desc: "Traditional buffalo racing pride of Tulunad" },
    { ...cultureAssets.daivaAradhane, desc: "Sacred spirit worship & ancestral heritage" },
    { ...cultureAssets.guttuMane, desc: "Timeless courtyard homes & tiled roofs" },
    { ...cultureAssets.mangaluruLighthouse, desc: "Historic beacon overlooking the Arabian Sea" },
    { ...cultureAssets.udupiKrishnaTemple, desc: "Spiritual heart & temple town of Udupi" },
    { ...cultureAssets.panamburBeach, desc: "Golden sunsets along the Mangaluru coast" },
    { ...cultureAssets.coastalFishing, desc: "Traditional wooden boats & harbour life" },
    { ...cultureAssets.tulunadCuisine, desc: "Neer dosa, kori rotti & coastal spices" },
    { ...cultureAssets.coconutGroves, desc: "Lush arecanut & coconut plantations" },
  ];
  const scrollCarousel = (dir: number) => {
    carouselRef.current?.scrollBy({ left: dir * 260, behavior: "smooth" });
  };
  return <div className="dashboard-canvas">
    <section className="tulnad-sunset-hero" style={{ backgroundImage: `linear-gradient(92deg, rgba(7, 59, 58, .92) 0%, rgba(9, 47, 48, .72) 45%, rgba(20, 62, 61, .45) 100%), url(${cultureAssets.panamburBeach.src})` }}>
      <div className="hero-motif-border" aria-hidden="true" />
      <div className="tulnad-sunset-copy">
        <h1>Namaskara, {profile.name.split(" ")[0]} <span aria-hidden="true">👋</span></h1>
        <p>Ready to explore Tulunad today? · {city}</p>
        <span className="hero-gold-underline" aria-hidden="true" />
      </div>
      <div className="tulnad-sunset-art">
        <div className="hero-culture-vignette">
          <img src={cultureAssets.yakshagana.src} alt={cultureAssets.yakshagana.title} />
          <span>{cultureAssets.yakshagana.title}</span>
        </div>
      </div>
    </section>

    <div className="dashboard-body">
      <div className="dashboard-main-col">
        <section className="booking-dock panel">
          <div className="dock-cta-row">
            <button className="btn dock-book-btn" onClick={() => { setScheduleMode("now"); navigate("/book"); }}>
              <CarFront size={20} />
              <span>Book a Ride</span>
              <ArrowRight size={18} />
            </button>
            <button className="btn dock-schedule-btn" onClick={() => { setScheduleMode("later"); navigate("/book"); }}>
              <CalendarDays size={18} />
              <span>Schedule a Ride</span>
            </button>
          </div>
          <div className="dock-quick-row">
            <button className="quick-access-card" onClick={() => navigate("/book")}>
              <span className="place-icon"><Home size={16} /></span>
              <span><b>Home</b><small>Kotekar</small></span>
              <ChevronRight size={14} />
            </button>
            <button className="quick-access-card" onClick={() => navigate("/book")}>
              <span className="place-icon office"><MapPin size={16} /></span>
              <span><b>Office</b><small>Hampankatta</small></span>
              <ChevronRight size={14} />
            </button>
            <button className="quick-access-card" onClick={() => navigate("/saved")}>
              <span className="place-icon saved"><MapPin size={16} /></span>
              <span><b>Saved Places</b><small>6 landmarks</small></span>
              <ChevronRight size={14} />
            </button>
            <button className="quick-access-card offers-card" onClick={() => navigate("/offers")}>
              <span className="place-icon offers"><Gift size={16} /></span>
              <span><b>Offers</b><small className="offers-tag">3 New</small></span>
              <ChevronRight size={14} />
            </button>
          </div>
        </section>

        <section className="choose-ride-section">
          <div className="section-mini-head">
            <h3>Choose Your Ride</h3>
            <button className="link-button" onClick={() => navigate("/book")}>View All Services <ArrowRight size={14} /></button>
          </div>
          <div className="illustrated-vehicle-grid">
            {availableVehicles().map(({ name, photo, capacity, fare, detail }) => (
              <button key={name} className="illustrated-vehicle-card" onClick={() => { setVehicle(name); navigate("/book"); }}>
                <div className="vehicle-art-stage">
                  <img className="vehicle-photo" src={photo} alt={name} />
                </div>
                <div className="vehicle-card-body">
                  <b>{name}</b>
                  <small>{detail}</small>
                  <div className="vehicle-card-footer">
                    <span className="cap-badge"><UserRound size={12} /> {capacity}</span>
                    <span className="price-tag">{fare !== null ? <>From <strong>₹{fare}</strong></> : "Fare on booking"}</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="explore-carousel-section">
          <div className="section-mini-head">
            <div>
              <h3>Explore Our Tulnad</h3>
              <p className="section-subcopy">Discover the culture, heritage and beauty of our homeland.</p>
            </div>
            <div className="carousel-nav-btns">
              <button type="button" className="carousel-arrow" aria-label="Scroll left" onClick={() => scrollCarousel(-1)}><ChevronLeft size={16} /></button>
              <button type="button" className="carousel-arrow" aria-label="Scroll right" onClick={() => scrollCarousel(1)}><ChevronRight size={16} /></button>
            </div>
          </div>
          <div className="explore-carousel-track" ref={carouselRef}>
            {culturalExperiences.map((item) => (
              <button key={item.title} type="button" className="culture-carousel-card" onClick={() => navigate("/saved")}>
                <div className="culture-carousel-img">
                  <img src={item.src} alt={item.title} />
                </div>
                <div className="culture-carousel-body">
                  <b>{item.title}</b>
                  <small>{item.desc}</small>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="panel recent-panel">
          <div className="panel-heading">
            <div className="recent-title-wrap">
              <Clock3 size={16} />
              <h3>Recent Rides</h3>
            </div>
            <button className="link-button" onClick={() => navigate("/rides")}>View All <ArrowRight size={14} /></button>
          </div>
          <div className="recent-list">
            {recentList.length === 0 && <p className="recent-empty">No rides yet. Your trips will show up here once you ride with Tulnad.</p>}
            {recentList.map((item) => {
              const RideIcon = getVehicleIcon(item.vehicle);
              return (
                <div className="recent-row" key={item.id} onClick={() => navigate("/rides")} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") navigate("/rides"); }}>
                  <span className="recent-car"><RideIcon size={18} /></span>
                  <div className="recent-route">
                    <b>{item.pickup} <ArrowRight size={13} /> {item.destination}</b>
                    <small>{item.date} &nbsp;|&nbsp; {item.vehicle}</small>
                  </div>
                  <b className="recent-fare">₹{item.fare}</b>
                  <span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span>
                  <ChevronRight size={15} className="row-chevron" />
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <aside className="dashboard-rail-col">
        <section className="explore-tulnad-card">
          <div className="explore-bg-photo" style={{ backgroundImage: `url(${cultureAssets.udupiKrishnaTemple.src})` }} aria-hidden="true" />
          <div className="explore-shade" aria-hidden="true" />
          <div className="explore-content">
            <h2>Explore<br />Tulunad<br />with <span>Tulnad</span></h2>
            <p>Beaches · Temples · Heritage · Food</p>
            <button className="btn explore-gold-btn" onClick={() => navigate("/book")}>
              Book a Ride Now <ArrowRight size={15} />
            </button>
          </div>
        </section>

        <div className="heritage-mini-strip">
          <button className="heritage-mini-card" onClick={() => navigate("/saved")}>
            <img src={cultureAssets.coastalFishing.src} alt={cultureAssets.coastalFishing.title} />
            <span>{cultureAssets.coastalFishing.title}</span>
          </button>
          <button className="heritage-mini-card" onClick={() => navigate("/offers")}>
            <img src={cultureAssets.tulunadCuisine.src} alt={cultureAssets.tulunadCuisine.title} />
            <span>{cultureAssets.tulunadCuisine.title}</span>
          </button>
        </div>

        <section className="panel safety-first-card">
          <span className="safety-shield-icon"><ShieldCheck size={22} /></span>
          <div className="safety-first-copy">
            <b>Safety First, Always</b>
            <small>Your journey is monitored and supported 24/7 by the Tulnad care team.</small>
          </div>
          <button className="sos-square-btn" onClick={() => navigate("/safety")} aria-label="Emergency SOS">
            <Siren size={20} />
            <span>SOS</span>
          </button>
        </section>
      </aside>
    </div>
  </div>;
}

function Booking({ pickup, destination, pickupCoords, destinationCoords, stops, setStops, setPoint, setPickupText, setDestinationText, swapPoints, scheduleMode, setScheduleMode, scheduleTime, setScheduleTime, vehicle, setVehicle, routeInfo, setRouteInfo, routeStatus, setRouteStatus, tripBody, setNotice, navigate }: { pickup: string; destination: string; pickupCoords: LatLngLiteral | null; destinationCoords: LatLngLiteral | null; stops: TripStop[]; setStops: (s: TripStop[]) => void; setPoint: (target: PickTarget, address: string, coords: LatLngLiteral | null) => void; setPickupText: (v: string) => void; setDestinationText: (v: string) => void; swapPoints: () => void; scheduleMode: "now" | "later"; setScheduleMode: (m: "now" | "later") => void; scheduleTime: string; setScheduleTime: (t: string) => void; vehicle: string; setVehicle: (v: string) => void; routeInfo: RouteInfo | null; setRouteInfo: (r: RouteInfo | null) => void; routeStatus: RouteStatus; setRouteStatus: (s: RouteStatus) => void; tripBody: () => ReturnType<TripBodyFn>; setNotice: (s: string) => void; navigate: (p: string) => void }) {
  const [swapped, setSwapped] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [stopError, setStopError] = useState("");
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [quotesState, setQuotesState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [quotesError, setQuotesError] = useState("");
  const [etas, setEtas] = useState<Record<string, number | null> | null>(null);
  const [showFareInfo, setShowFareInfo] = useState(false);
  const [continueError, setContinueError] = useState("");
  const mapsConfigured = Boolean(getGoogleMapsApiKey());
  const vehiclesList = availableVehicles();

  useEffect(() => { api.listPlaces().then(setSavedPlaces).catch(() => undefined); }, []);
  // Without a Maps key there is no routing: say so and use the server's labelled straight-line estimate.
  useEffect(() => {
    if (!mapsConfigured) setRouteStatus({ state: "unavailable", message: "Google Maps isn't configured, so no road route can be drawn. Fares use an approximate straight-line estimate." });
  }, [mapsConfigured]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pickup-time estimates from captains who are online near the pickup (refreshed every 30 s).
  useEffect(() => {
    setEtas(null);
    if (!pickupCoords) return;
    let active = true;
    const load = () => platformApi.pickupEtas(pickupCoords.lat, pickupCoords.lng).then((e) => active && setEtas(e)).catch(() => active && setEtas(null));
    load();
    const t = window.setInterval(load, 30000);
    return () => { active = false; window.clearInterval(t); };
  }, [pickupCoords?.lat, pickupCoords?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopsReady = stops.every((s) => !s.address.trim() || s.coords);
  const pointsReady = Boolean(pickupCoords && destinationCoords && stopsReady);
  const routeSettled = routeStatus.state === "ok" || routeStatus.state === "unavailable";
  const stopKey = stops.map((s) => (s.coords ? `${s.coords.lat},${s.coords.lng}` : "-")).join("|");

  // Every price on this screen is the server's quote for the route shown (never a browser-side guess).
  useEffect(() => {
    setQuotes({});
    setQuotesError("");
    if (!pointsReady || !routeSettled) { setQuotesState("idle"); return; }
    let active = true;
    setQuotesState("loading");
    const t = window.setTimeout(async () => {
      let body: ReturnType<TripBodyFn>;
      try { body = tripBody(); } catch (e) { if (active) { setQuotesState("error"); setQuotesError(e instanceof Error ? e.message : "Couldn't prepare the trip."); } return; }
      const results = await Promise.allSettled(vehiclesList.map((v) => platformApi.quote({ ...body, vehicle: v.name })));
      if (!active) return;
      const next: Record<string, Quote> = {};
      let firstError = "";
      results.forEach((r, i) => {
        if (r.status === "fulfilled") next[vehiclesList[i].name] = r.value;
        else if (!firstError) firstError = r.reason instanceof Error ? r.reason.message : "Couldn't get fares.";
      });
      setQuotes(next);
      setQuotesState(Object.keys(next).length ? "ok" : "error");
      setQuotesError(Object.keys(next).length ? "" : firstError);
    }, 250);
    return () => { active = false; window.clearTimeout(t); };
  }, [pointsReady, routeSettled, routeInfo?.distanceKm, routeInfo?.durationMin, pickupCoords?.lat, pickupCoords?.lng, destinationCoords?.lat, destinationCoords?.lng, stopKey, scheduleMode, scheduleTime, vehiclesList.map((v) => v.name).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const detectCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Your browser doesn't support location. Search for your pickup, tap it on the map, or pick a saved place.");
      return;
    }
    setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const address = mapsConfigured ? await reverseGeocode(coords) : `Current location (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
        setLocating(false);
        setPoint("pickup", address, coords);
        setNotice(pos.coords.accuracy > 200 ? `Pickup set from GPS (accurate to about ${Math.round(pos.coords.accuracy)} m). Drag the pin if needed.` : "Pickup set to your current location.");
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err.code === 1
            ? "Location permission is blocked. Allow location for this site in your browser, or search for your pickup instead."
            : err.code === 3 ? "Finding your location took too long. Try again, or search for your pickup." : "Your location isn't available right now. Search for your pickup or tap it on the map.",
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  };

  const swap = () => { swapPoints(); setSwapped((prev) => !prev); };
  const addStop = () => {
    if (stops.length >= 2) { setStopError("You can add up to 2 stops."); return; }
    setStopError("");
    setStops([...stops, { address: "", coords: null }]);
  };
  const removeStop = (index: number) => { setStopError(""); setStops(stops.filter((_, i) => i !== index)); };
  const activeStops = stops.filter((s) => s.address.trim()).length;

  const coastalLandmarks = [
    { name: "Panambur Beach, Mangaluru", img: cultureAssets.panamburBeach.src, lat: 12.9386, lng: 74.7997 },
    { name: "Mangaluru Lighthouse", img: cultureAssets.mangaluruLighthouse.src, lat: 12.8718, lng: 74.8433 },
    { name: "Sri Krishna Matha, Udupi", img: cultureAssets.udupiKrishnaTemple.src, lat: 13.3409, lng: 74.7421 },
    { name: "Kotekar, Mangaluru", img: cultureAssets.guttuMane.src, lat: 12.7905, lng: 74.8612 },
  ];

  const selectedQuote = quotes[vehicle];
  const blockReason = !pickupCoords ? (pickup.trim() ? "Choose your pickup from the suggestions, tap it on the map, or press Enter to look it up." : "Set your pickup location.")
    : !destinationCoords ? (destination.trim() ? "Choose your destination from the suggestions, tap it on the map, or press Enter to look it up." : "Set your destination.")
    : !stopsReady ? "Choose each stop from the suggestions or the map, or remove it."
    : routeStatus.state === "loading" ? "Calculating the route…"
    : routeStatus.state === "no-route" ? routeStatus.message
    : quotesState === "loading" ? "Getting fares…"
    : selectedQuote && !selectedQuote.serviceable ? selectedQuote.coverageMessage || "This trip is outside the TULNAD service area."
    : quotesState === "error" ? quotesError || "Couldn't get fares. Check your connection and try again."
    : !selectedQuote ? `${vehicle} isn't available for this trip right now. Choose another ride.`
    : "";
  const goToFare = () => {
    if (blockReason) { setContinueError(blockReason); return; }
    setContinueError("");
    navigate("/fare");
  };
  useEffect(() => { setContinueError(""); }, [blockReason]);
  const coverageQuote = Object.values(quotes).find((q) => !q.serviceable);
  const anyQuote = Object.values(quotes)[0];

  return <div className="page booking-page">
    <CulturalBanner theme="coastal-road" eyebrow="ಕರಾವಳಿ ದಾರಿ · COASTAL ROADS & LANDMARKS" title="Book a Ride" subtitle="From Panambur Beach to Udupi Matha, travel Tulunad with ease." image={cultureAssets.mangaluruLighthouse.src} imageAlt={cultureAssets.mangaluruLighthouse.title} />
    <div className="landmark-chips-bar">
      <span>Popular destinations:</span>
      {coastalLandmarks.map((place) => (
        <button key={place.name} type="button" className={`landmark-chip has-thumb ${destination === place.name ? "active" : ""}`} onClick={() => setPoint("destination", place.name, { lat: place.lat, lng: place.lng })}>
          <img src={place.img} alt="" />
          <span>{place.name}</span>
        </button>
      ))}
    </div>
    <div className="booking-layout">
      <div className="booking-left-col">
        <section className="panel booking-panel">
          <div className="booking-section-head">
            <div>
              <h3>Where are you headed?</h3>
              <p>Search, pick a saved place, use GPS or tap the map</p>
            </div>
            <div className="schedule-toggle" role="group" aria-label="Ride timing">
              <button type="button" className={scheduleMode === "now" ? "active" : ""} onClick={() => setScheduleMode("now")}>Now</button>
              <button type="button" className={scheduleMode === "later" ? "active" : ""} onClick={() => setScheduleMode("later")}><CalendarDays size={13} /> Schedule</button>
            </div>
          </div>

          {scheduleMode === "later" && (
            <div className="schedule-bar">
              <Clock3 size={15} />
              <span>Pickup time (today, or tomorrow if the time has passed)</span>
              <input type="time" aria-label="Scheduled pickup time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} />
            </div>
          )}

          <div className="location-form">
            <LocationInput
              value={pickup} coords={pickupCoords} label="PICKUP LOCATION" ariaLabel="Pickup location" placeholder="Search pickup, or tap the map"
              dotClass="green" className="pickup-card" mapsConfigured={mapsConfigured} savedPlaces={savedPlaces}
              onText={setPickupText} onSelect={(a, c) => setPoint("pickup", a, c)}
              right={<button type="button" className="location-right-btn gps-btn" onClick={detectCurrentLocation} disabled={locating} aria-label="Use current location" title="Use current GPS location">{locating ? <Loader2 size={16} className="spin" /> : <LocateFixed size={17} />}</button>}
            />
            {locationError && <p className="location-error-msg" role="alert">{locationError}</p>}

            <div className="location-swap-row">
              <span className="route-connector-line" aria-hidden="true" />
              <button type="button" className={`swap-button ${swapped ? "rotated" : ""}`} aria-label="Swap pickup and destination" onClick={swap} disabled={!pickup && !destination}>
                <ArrowDownUp size={15} />
              </button>
            </div>

            {stops.map((stop, idx) => (
              <LocationInput
                key={idx}
                value={stop.address} coords={stop.coords} label={`STOP ${idx + 1}`} ariaLabel={`Stop ${idx + 1}`} placeholder="Search stop, or tap the map"
                dotClass="gold" className="stop-field" mapsConfigured={mapsConfigured} savedPlaces={savedPlaces}
                onText={(t) => setStops(stops.map((s, i) => (i === idx ? { address: t, coords: null } : s)))}
                onSelect={(a, c) => setPoint(`stop-${idx}`, a, c)}
                right={<button type="button" className="location-right-btn" onClick={() => removeStop(idx)} aria-label={`Remove stop ${idx + 1}`}><X size={15} /></button>}
              />
            ))}

            <LocationInput
              value={destination} coords={destinationCoords} label="DROP-OFF LOCATION" ariaLabel="Destination" placeholder="Search destination, or tap the map"
              dotClass="red" className="dropoff-card" mapsConfigured={mapsConfigured} savedPlaces={savedPlaces}
              onText={setDestinationText} onSelect={(a, c) => setPoint("destination", a, c)}
              right={<span className="location-right-btn search-icon" aria-hidden="true"><Search size={16} /></span>}
            />

            <button type="button" className="add-stop" onClick={addStop} disabled={stops.length >= 2}><Plus size={14} /> {stops.length >= 2 ? "Maximum 2 stops" : "Add a stop"}</button>
            {stopError && <p className="location-error-msg" role="alert">{stopError}</p>}
          </div>

          {routeStatus.state === "unavailable" && pointsReady && <p className="route-status-note" role="status"><AlertTriangle size={14} /> {routeStatus.message}</p>}
          {coverageQuote && <p className="auth-error" role="alert">{coverageQuote.coverageMessage}</p>}

          <div className="vehicle-heading">
            <div>
              <h3>Choose Your Ride</h3>
              <p>{anyQuote ? `${anyQuote.distanceKm.toFixed(1)} km · ${anyQuote.durationMin} min · ${anyQuote.distanceSource === "route" ? "road route" : "approximate distance"}` : quotesState === "loading" ? "Getting fares…" : "Fares appear once pickup and destination are set"}</p>
            </div>
            <button type="button" className="link-button" aria-expanded={showFareInfo} onClick={() => setShowFareInfo((v) => !v)}>{showFareInfo ? "Hide fare info" : "Fare info"}</button>
          </div>
          {showFareInfo && <div className="fare-info-box"><p>Fares are estimates calculated by TULNAD from the route distance and time: base fare + per-km + per-minute + stops, with any night, peak or area charge, a minimum fare and the platform fee. The final fare is calculated after the ride from the actual trip.</p><p>Pickup times are approximate, from captains online near your pickup.</p></div>}
          <div className="vehicle-grid">
            {vehiclesList.map(({ name, photo, detail }) => {
              const q = quotes[name];
              const eta = etas ? etas[name] : undefined;
              return (
                <button type="button" key={name} onClick={() => setVehicle(name)} className={`vehicle-card ${vehicle === name ? "selected" : ""}`} aria-pressed={vehicle === name}>
                  {vehicle === name && <span className="vehicle-check" aria-label="Selected"><Check size={11} /></span>}
                  <span className="vehicle-photo-wrap"><img className="booking-vehicle-photo" src={photo} alt={name} /></span>
                  <b className="vehicle-name">{name}</b>
                  <small className="vehicle-desc">{detail}</small>
                  <div className="vehicle-meta-row">
                    <b className="vehicle-fare">{q ? `₹${q.payable}` : quotesState === "loading" ? "…" : "—"}</b>
                    <small className="vehicle-eta"><Clock3 size={11} /> {eta === undefined ? "—" : eta === null ? "No captain nearby" : `~${eta} min`}</small>
                  </div>
                </button>
              );
            })}
          </div>
          {quotesState === "error" && <p className="auth-error" role="alert">{quotesError}</p>}
          {continueError && <p className="auth-error" role="alert">{continueError}</p>}
          <button type="button" className="btn btn-green full continue-btn" onClick={goToFare} aria-disabled={Boolean(blockReason)} title={blockReason || undefined}>
            {scheduleMode === "later" ? `Schedule for ${scheduleTime}` : "Continue to Fare"} <ArrowRight size={16} />
          </button>
          {blockReason && !continueError && <p className="secure-note muted">{blockReason}</p>}
          {!blockReason && <p className="secure-note"><ShieldCheck size={14} /> Safe rides, always.</p>}
        </section>
      </div>
      <section className="map-panel">
        <GoogleBookingMap
          stops={stops}
          pickupCoords={pickupCoords}
          destinationCoords={destinationCoords}
          onPick={(target, coords, address) => setPoint(target, address, coords)}
          onLocateCurrent={detectCurrentLocation}
          locating={locating}
          onRouteComputed={setRouteInfo}
          onRouteStatus={setRouteStatus}
          routeInfo={routeInfo}
        />
        <div className="map-summary">
          <span><i className="legend-dot green" /> Pickup</span>
          {activeStops > 0 && <span><i className="legend-dot gold" /> {activeStops} {activeStops === 1 ? "Stop" : "Stops"}</span>}
          <span><i className="legend-dot red" /> Destination</span>
          <b>{routeInfo ? `${routeInfo.distanceText} · ${routeInfo.durationText}` : routeStatus.state === "loading" ? "Calculating route…" : routeStatus.state === "no-route" ? "No road route" : routeStatus.state === "unavailable" && pointsReady ? "Route unavailable (estimate)" : "Route pending"}</b>
        </div>
      </section>
    </div>
  </div>;
}

function FarePage({ vehicle, pickup, destination, stops, scheduleMode, scheduleTime, routeBlocked, wallet, onQuote, onConfirm }: { vehicle: string; pickup: string; destination: string; stops: TripStop[]; scheduleMode: "now" | "later"; scheduleTime: string; routeBlocked: string; wallet: number; onQuote: (promoCode?: string) => Promise<Quote>; onConfirm: (paymentMethod: string, instructions: string, requestKey: string, promoCode?: string) => Promise<void> }) {
  const activeStops = stops.filter((s) => s.address.trim());
  const [method, setMethod] = useState("UPI (GPay, PhonePe, Paytm)");
  const [promo, setPromo] = useState(() => { try { return sessionStorage.getItem("tulnad-promo") || ""; } catch { return ""; } });
  const [appliedPromo, setAppliedPromo] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // One key per visit to this page: double-clicks or retries never create two bookings.
  const [requestKey] = useState(() => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`));

  const runQuote = async (code: string) => {
    if (routeBlocked) return;
    setQuoting(true);
    setQuoteError("");
    try {
      const q = await onQuote(code);
      setQuote(q);
      setAppliedPromo(q.promoCode || "");
    } catch (e) { setQuote(null); setQuoteError(e instanceof Error ? e.message : "Couldn't get a fare quote."); }
    finally { setQuoting(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { runQuote(promo.trim()); }, [vehicle, routeBlocked]);

  // Only the server's quote is shown: no browser-side price is ever presented as the fare.
  const fare = quote?.fare;
  const discount = quote?.discount || 0;
  const total = quote?.payable;
  const surchargeParts = fare?.surcharges || [];
  const methods = [
    { name: "UPI (GPay, PhonePe, Paytm)", icon: Smartphone, note: "Pay by any UPI app" },
    { name: "Debit / Credit Card", icon: CreditCard, note: "Visa, Mastercard & more" },
    { name: "Tulnad Wallet", icon: WalletIcon, note: `Balance ₹${wallet.toLocaleString("en-IN")}` },
    { name: "Cash to Captain", icon: IndianRupeeIcon, note: "Pay after your ride" },
  ];
  const confirmBlock = routeBlocked || (quoting ? "Updating the fare…" : !quote ? quoteError || "Waiting for the fare quote." : !quote.serviceable ? quote.coverageMessage || "This trip is outside the TULNAD service area." : "");
  const confirm = async () => {
    if (busy || confirmBlock) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm(method, instructions, requestKey, appliedPromo || undefined);
      try { sessionStorage.removeItem("tulnad-promo"); } catch { /* ignore */ }
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't book your ride. Check your connection and try again."); setBusy(false); }
  };
  const promoMessage = quote?.promoError ? quote.promoError : appliedPromo && discount > 0 ? `${appliedPromo} applied: you save ₹${discount}.` : "";
  return <div className="page"><CulturalBanner theme="fare-journey" eyebrow="ನಮ್ಮ ದರ · TRANSPARENT COASTAL FARES" title="Fare Estimation & Payment" subtitle={`${pickup || "Pickup"}  →  ${destination || "Destination"}${scheduleMode === "later" ? ` · Scheduled ${scheduleTime}` : ""}`} image={cultureAssets.coconutGroves.src} imageAlt={cultureAssets.coconutGroves.title} />
    <div className="fare-layout"><section className="panel fare-card"><div className="panel-heading"><div><h3>Fare breakdown</h3><p>{vehicle}{quote ? ` · ${quote.distanceKm.toFixed(1)} km · ${quote.durationMin} min` : ""}{quoting ? " · updating…" : ""}</p></div><span className="fare-car"><CarFront size={23} /></span></div>
      {quote && <p className={`distance-source ${quote.distanceSource}`}>{quote.distanceSource === "route" ? "Distance and time from the Google Maps road route." : "Approximate distance: no road route was available, so this uses the straight-line distance × 1.35. The final fare uses the actual trip."}</p>}
      <div className="fare-route">
        <span><i className="legend-dot green" />{pickup}</span>
        {activeStops.map((s, idx) => <span key={idx}><i className="legend-dot gold" />{s.address}</span>)}
        <span className="route-track" />
        <span><i className="legend-dot red" />{destination}</span>
      </div>
      {fare ? <div className="fare-lines">
        <div><span>Base fare</span><b>₹{fare.baseFare}</b></div>
        <div><span>Distance charge <small>({quote!.distanceKm.toFixed(1)} km)</small></span><b>₹{fare.distanceCharge}</b></div>
        <div><span>Time charge <small>({quote!.durationMin} min)</small></span><b>₹{fare.timeCharge}</b></div>
        {fare.stopsFee > 0 && <div><span>Stops <small>({activeStops.length} × ₹{fare.stopFeeEach ?? fare.stopsFee / Math.max(1, activeStops.length)})</small></span><b>₹{fare.stopsFee}</b></div>}
        {(fare.surcharge || 0) > 0 && <div><span>{surchargeParts.length ? surchargeParts.map((p) => `${p.label} ×${p.multiplier}`).join(" · ") : `Surcharge ×${fare.multiplier}`}</span><b>₹{fare.surcharge}</b></div>}
        {(fare.minFareAdjustment || 0) > 0 && <div><span>Minimum fare adjustment</span><b>₹{fare.minFareAdjustment}</b></div>}
        <div><span>Platform fee</span><b>₹{fare.platformFee}</b></div>
        {discount > 0 && <div className="fare-discount"><span>Promo {appliedPromo}</span><b>− ₹{discount}</b></div>}
      </div> : <div className="fare-lines fare-pending" role="status">{quoting ? <span><Loader2 size={15} className="spin" /> Getting your fare from TULNAD…</span> : <span>{routeBlocked || quoteError || "No fare yet."}</span>}{!quoting && quoteError && !routeBlocked && <button type="button" className="link-button" onClick={() => runQuote(promo.trim())}>Try again</button>}</div>}
      <div className="fare-total"><div><b>Estimated total</b><small>Quoted by TULNAD · final fare is calculated from your actual trip</small></div><strong>{total !== undefined ? `₹${total}` : "—"}</strong></div>
      <div className="estimate-note"><Shield size={16} /><span>This is an estimate. Your final fare is calculated by TULNAD after the ride from the actual distance travelled (live GPS), trip time and any waiting time beyond the free minutes.</span></div>
      {quote && !quote.serviceable && <p className="auth-error" role="alert">{quote.coverageMessage}</p>}
      <label className="fare-note"><span>Note for your captain <em>(optional)</em></span><textarea maxLength={200} rows={2} placeholder="e.g. Waiting near the bus stand, blue gate" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
    </section>
    <section className="panel payment-card"><div className="panel-heading"><div><h3>Payment method</h3><p>Choose how you'd like to pay</p></div><LockKeyhole size={18} className="muted-icon" /></div>
      <div className="payment-methods">{methods.map(({ name, icon: Icon, note }) => <button key={name} type="button" aria-pressed={method === name} className={`payment-method ${method === name ? "chosen" : ""}`} onClick={() => setMethod(name)}><span className="pay-icon"><Icon size={17} /></span><span><b>{name}</b><small>{note}</small></span><i className="radio-dot">{method === name && <i />}</i></button>)}</div>
      <div className="promo-box"><label><Gift size={16} /><input aria-label="Promo code" placeholder="Enter promo code" value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase().replace(/\s/g, ""))} /></label>{appliedPromo ? <button type="button" disabled={quoting} onClick={() => { setPromo(""); runQuote(""); }}>Remove</button> : <button type="button" disabled={quoting || !promo.trim() || Boolean(routeBlocked)} onClick={() => runQuote(promo.trim())}>{quoting ? "Checking…" : "Apply"}</button>}</div>
      {promoMessage && <p className={quote?.promoError ? "auth-error" : "demo-hint"}>{promoMessage}</p>}
      {routeBlocked && <p className="auth-error">{routeBlocked} <button type="button" className="link-button" onClick={() => { window.location.hash = "/book"; }}>Back to booking</button></p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="button" className="btn btn-green full confirm-btn" disabled={busy || Boolean(confirmBlock)} title={confirmBlock || undefined} onClick={confirm}>{busy ? "Booking…" : scheduleMode === "later" ? "Schedule Ride" : "Confirm Booking"} {total !== undefined && <span>₹{total}</span>}<ArrowRight size={16} /></button>
      <p className="demo-hint centered">{method.startsWith("Cash") ? "Pay your captain in cash after the ride." : method.includes("Wallet") ? "The fare is debited from your TULNAD wallet when the ride completes." : "Online payment is not connected yet: no money is charged online. Settle the fare with your captain."}</p>
    </section></div>
  </div>;
}

function IndianRupeeIcon({ size = 17 }: { size?: number }) { return <span className="rupee-icon" style={{ fontSize: size }}>₹</span>; }

function Safety({ setNotice, navigate }: { setNotice: (s: string) => void; navigate: (p: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState("");
  const [sosError, setSosError] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareMsg, setShareMsg] = useState("");
  // Shares a one-time map link to where you are now (not continuous live tracking).
  const shareLocation = () => {
    if (sharing) return;
    if (!navigator.geolocation) { setShareMsg("This browser can't read your location."); return; }
    setSharing(true);
    setShareMsg("");
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const link = `https://www.google.com/maps?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
      const text = `My current location (shared from Tulnad): ${link}`;
      try {
        if (navigator.share) { await navigator.share({ title: "My location", text }); setShareMsg("Location shared."); }
        else { await navigator.clipboard.writeText(text); setShareMsg("Location link copied. Paste it into a message to someone you trust."); }
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") setShareMsg(`Couldn't open sharing. Send this link yourself: ${link}`);
      } finally { setSharing(false); }
    }, (err) => { setSharing(false); setShareMsg(err.code === 1 ? "Location permission is blocked for this site." : "Your location isn't available right now."); }, { enableHighAccuracy: true, timeout: 10000 });
  };
  const sendSos = async () => {
    if (sending) return;
    setSosError("");
    setSending(true);
    const position = await new Promise<GeolocationPosition | null>((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { enableHighAccuracy: true, timeout: 8000 });
    });
    try {
      const r = await platformApi.sos({ note: note.trim() || undefined, lat: position?.coords.latitude, lng: position?.coords.longitude });
      setSent(`${r.message} Reference ${r.caseCode}.`);
      setNotice(`SOS recorded (${r.caseCode}). Tulnad safety team has been alerted.`);
      setConfirm(false);
    } catch (e) { setSosError(`${e instanceof Error ? e.message : "Couldn't send SOS."} If you are in danger, call 112 now.`); }
    finally { setSending(false); }
  };
  const safetyActions = [
    { icon: Phone, label: "Call Emergency (112)", sub: "For immediate emergencies", action: () => { window.location.href = "tel:112"; } },
    { icon: Headphones, label: "Contact Tulnad Support", sub: "Open a support case", action: () => navigate("/support") },
    { icon: Navigation, label: sharing ? "Getting your location…" : "Share My Location", sub: "Send a map link of where you are now", action: shareLocation },
    { icon: Siren, label: "Report a Safety Issue", sub: "Tell us about a concern", action: () => navigate("/support") },
  ];
  return <div className="page safety-page"><CulturalBanner theme="trust-shield" eyebrow="ಸುರಕ್ಷಿತ ಪ್ರಯಾಣ · 24/7 KARAVALI CARE" title="Safety & SOS" subtitle="Your safety comes first, on every coastal road in Tulunad." image={cultureAssets.daivaAradhane.src} imageAlt={cultureAssets.daivaAradhane.title} />
    <div className="safety-layout"><section className="panel sos-panel"><div className="sos-halo"><button className="sos-button" onClick={() => setConfirm(true)}><Phone size={29} /><b>SOS</b><span>Tap for emergency</span></button></div><span className="sos-pulse" /><h3>Emergency SOS</h3><p>Alerts the Tulnad safety team with your location and active ride. In a life-threatening emergency, call 112 first.</p>{sent && <p className="demo-hint">{sent}</p>}</section>
      <section className="panel safety-actions"><h3>Safety shortcuts</h3><p>Help is always within reach.</p>{safetyActions.map(({ icon: Icon, label, sub, action }) => <button type="button" key={sub} className="safety-action" onClick={action}><span><Icon size={18} /></span><span><b>{label}</b><small>{sub}</small></span><ChevronRight size={16} /></button>)}{shareMsg && <p className="demo-hint" role="status">{shareMsg}</p>}</section></div>
    <div className="safety-foot"><ShieldCheck size={19} /><span><b>Your Safety, Our Priority</b><small>SOS creates an urgent case for the Tulnad safety team. Tulnad does not contact police or ambulance for you: call 112 for that.</small></span></div>
    {confirm && <div className="modal-backdrop"><div className="confirm-modal"><button className="modal-close" onClick={() => setConfirm(false)}><X size={17} /></button><span className="modal-sos"><Siren size={24} /></span><h2>Send SOS to Tulnad?</h2><p>We'll share your current location and active ride with the Tulnad safety team. For police or ambulance, call 112.</p><label className="fare-note"><span>What's happening? <em>(optional)</em></span><textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>{sosError && <p className="auth-error" role="alert">{sosError}</p>}<div><button className="btn btn-soft" onClick={() => setConfirm(false)}>Cancel</button><button className="btn btn-danger" disabled={sending} onClick={sendSos}>{sending ? "Sending…" : "Send SOS"}</button></div></div></div>}
  </div>;
}

function RidesPage({ rides, navigate, onTrack, onBookAgain }: { rides: Ride[]; navigate: (p: string) => void; onTrack: (bookingId: string) => void; onBookAgain: (r: Ride) => void }) {
  const [filter, setFilter] = useState("All Rides");
  const [selectedRide, setSelectedRide] = useState<Ride | null>(null);
  const items = rides;
  const filtered = filter === "All Rides" ? items : items.filter((item) => filter === "Upcoming" ? item.status === "Confirmed" : item.status.toLowerCase() === filter.toLowerCase());
  return <div className="page rides-page"><CulturalBanner theme="heritage-pattern" eyebrow="ನಮ್ಮ ಪ್ರಯಾಣ · HERITAGE & JOURNEYS" title="My Rides" subtitle="Every mile you've shared across Mangaluru, Udupi & Kasaragod." image={cultureAssets.kambala.src} imageAlt={cultureAssets.kambala.title} action={<button className="btn explore-gold-btn" onClick={() => navigate("/book")}>Book a Ride <ArrowRight size={15} /></button>} />
    <div className="filter-tabs">{["All Rides", "Upcoming", "Completed", "Cancelled"].map((item) => <button key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>{item}{item === "All Rides" && <span>{items.length}</span>}</button>)}</div>
    <section className="rides-list">{filtered.length ? filtered.map((item, idx) => {
      const RideIcon = getVehicleIcon(item.vehicle);
      const thumb = [cultureAssets.mangaluruLighthouse.src, cultureAssets.guttuMane.src, cultureAssets.panamburBeach.src][idx % 3];
      return <article className="panel ride-card" key={item.id}><img className="ride-culture-thumb" src={thumb} alt="" /><span className="ride-type-icon"><RideIcon size={20} /></span><div className="ride-card-main"><div className="ride-locations"><div><i className="legend-dot green" /><b>{item.pickup}</b></div><span className="ride-route-line" /><div><i className="legend-dot red" /><b>{item.destination}</b></div></div><div className="ride-meta"><span><CalendarDays size={13} />{item.date}</span><span><RideIcon size={13} />{item.vehicle}</span></div></div><div className="ride-card-side"><b>₹{item.fare}</b><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span><button className="ride-detail-btn" onClick={() => { if (item.bookingId) onTrack(item.bookingId); else setSelectedRide(item); }}>View Details <ChevronRight size={14} /></button></div></article>;
    }) : <div className="panel empty-inline">{items.length ? `No ${filter.toLowerCase()} to show right now.` : <>You haven't taken a ride yet. <button className="text-button" onClick={() => navigate("/book")}>Book your first ride <ArrowRight size={14} /></button></>}</div>}</section>
    {selectedRide && (
      <div className="modal-backdrop">
        <div className="confirm-modal ride-detail-modal">
          <button className="modal-close" onClick={() => setSelectedRide(null)} aria-label="Close ride details"><X size={17} /></button>
          <img className="ride-detail-banner-img" src={cultureAssets.panamburBeach.src} alt={cultureAssets.panamburBeach.title} />
          <span className="eyebrow">RIDE RECEIPT · {selectedRide.id}</span>
          <h2>{selectedRide.pickup} → {selectedRide.destination}</h2>
          <p>{selectedRide.date} · {selectedRide.vehicle}</p>
          <div className="ride-detail-grid">
            <div><small>Status</small><span className={`status-pill ${selectedRide.status.toLowerCase()}`}>{selectedRide.status}</span></div>
            <div><small>Total Fare</small><strong>₹{selectedRide.fare}</strong></div>
            <div><small>Payment</small><b>{selectedRide.payment || "—"}</b></div>
          </div>
          <div className="modal-actions">
            <button className="btn btn-soft" onClick={() => setSelectedRide(null)}>Close</button>
            <button className="btn btn-green" onClick={() => { onBookAgain(selectedRide); setSelectedRide(null); }}>Book Same Route <ArrowRight size={15} /></button>
          </div>
        </div>
      </div>
    )}
  </div>;
}

const OFFER_ART = [
  { theme: "gold", badge: "FOLK ART PASS", image: cultureAssets.yakshagana.src },
  { theme: "emerald", badge: "ARABIAN SEA", image: cultureAssets.panamburBeach.src },
  { theme: "terracotta", badge: "HERITAGE", image: cultureAssets.kambala.src },
  { theme: "sand", badge: "LOCAL TASTE", image: cultureAssets.tulunadCuisine.src },
];
function offerTitle(p: LivePromotion) {
  return p.discountType === "PERCENT" ? `${p.value}% off${p.maxDiscount ? ` (up to ₹${p.maxDiscount})` : ""}` : `Flat ₹${p.value} off`;
}
function OffersPage({ navigate, setNotice }: { navigate: (p: string) => void; setNotice: (s: string) => void }) {
  const [offers, setOffers] = useState<LivePromotion[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { platformApi.promotions().then(setOffers).catch(() => setFailed(true)); }, []);
  const use = (code: string) => {
    try { sessionStorage.setItem("tulnad-promo", code); } catch { /* ignore */ }
    navigator.clipboard?.writeText(code).catch(() => undefined);
    setNotice(`Promo code ${code} will be filled in on the fare page.`);
    navigate("/book");
  };
  return <div className="page offers-page">
    <CulturalBanner theme="festival-utsava" eyebrow="ಕರಾವಳಿ ಹಬ್ಬ · FESTIVALS & CELEBRATIONS" title="Tulnad Offers" subtitle="Live offers from Tulnad. Codes are checked and applied to your fare before you confirm." image={cultureAssets.yakshagana.src} imageAlt={cultureAssets.yakshagana.title} action={<button className="btn explore-gold-btn" onClick={() => navigate("/book")}>Book a ride <ArrowRight size={15} /></button>} />
    {offers === null && !failed && <p className="demo-hint">Loading offers…</p>}
    {failed && <p className="auth-error">Couldn't load offers right now. Please try again later.</p>}
    {offers && offers.length === 0 && <section className="panel"><h3>No offers right now</h3><p>There are no active promo codes at the moment. Check back during festivals and events.</p></section>}
    <div className="offers-grid">
      {(offers || []).map((item, i) => { const art = OFFER_ART[i % OFFER_ART.length]; return (
        <article className={`offer-festival-card ${art.theme}`} key={item.code}>
          <div className="offer-festival-media">
            <img src={art.image} alt="" />
            <span className="offer-festival-badge">{art.badge}</span>
          </div>
          <div className="offer-festival-body">
            <span className="offer-festival-tag">{item.vehicles.length ? item.vehicles.join(" · ") : "ALL RIDES"}{item.eligibility === "NEW_CUSTOMERS" ? " · FIRST RIDE" : ""}</span>
            <h3>{offerTitle(item)}</h3>
            <p>{item.description || "Apply this code on the fare page."}{item.minFare ? ` Minimum fare ₹${item.minFare}.` : ""}{item.endsAt ? ` Valid till ${new Date(item.endsAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.` : ""}</p>
            <div className="offer-festival-foot">
              <code>{item.code}</code>
              <button onClick={() => use(item.code)}>Use code</button>
            </div>
          </div>
        </article>); })}
    </div>
  </div>;
}

function WalletPage({ state }: { state: WalletState | null }) {
  const [showAdd, setShowAdd] = useState(false);
  const balance = state?.balance ?? 0;
  const fmt = (n: number) => Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (t: number) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(t));
  const label: Record<string, string> = { TOPUP: "Wallet top-up", RIDE_PAYMENT: "Ride payment", REFUND: "Refund", ADJUSTMENT: "Adjustment" };
  return <div className="page"><CulturalBanner theme="craftsmanship-gold" eyebrow="ಸಂಪತ್ತು · COASTAL CRAFTSMANSHIP & PAY" title="My Wallet" subtitle="Emerald & gold coastal wallet for all your Tulnad journeys." image={cultureAssets.udupiKrishnaTemple.src} imageAlt={cultureAssets.udupiKrishnaTemple.title} />
    <div className="wallet-grid"><section className="wallet-balance"><div className="wallet-balance-top"><span><WalletIcon size={17} /> TULNAD WALLET</span><span className="wallet-brand-mark">T</span></div><small>Available balance</small><h2>{balance < 0 ? "− " : ""}₹{fmt(balance)}</h2><div className="wallet-card-foot"><span>{state ? "Kept safely in your Tulnad account." : "Loading…"}</span><button onClick={() => setShowAdd(true)}><Plus size={15} /> Add money</button></div></section><section className="panel wallet-payment"><h3>Payment methods</h3><p>How you can pay for rides today</p><div className="saved-payment"><span><IndianRupeeIcon size={17} /></span><div><b>Cash to Captain</b><small>Pay after your ride</small></div><span className="default-badge">AVAILABLE</span></div><div className="saved-payment"><span><Smartphone size={17} /></span><div><b>UPI / Card</b><small>Online payments aren't connected yet — no money is charged</small></div></div></section></div>
    <section className="panel transaction-panel"><div className="panel-heading"><div><h3>Recent transactions</h3><p>Your wallet activity</p></div></div>
      {!state?.transactions.length && <p className="empty-note">No wallet transactions yet.</p>}
      {state?.transactions.map((t) => <div className="transaction-row" key={t.id}><span className={`transaction-icon ${t.amount > 0 ? "add" : ""}`}>{t.amount > 0 ? <Plus size={16} /> : <CarFront size={16} />}</span><span><b>{label[t.type] || t.type}</b><small>{day(t.createdAt)} · {t.description}{t.reference ? ` · Ref ${t.reference}` : ""}</small></span><strong className={t.amount > 0 ? "positive" : ""}>{t.amount > 0 ? "+" : "−"} ₹{fmt(t.amount)}</strong><span className="transaction-status">Completed</span></div>)}
    </section>
    {showAdd && <div className="modal-backdrop"><div className="confirm-modal"><button className="modal-close" onClick={() => setShowAdd(false)}><X size={17} /></button><span className="modal-sos wallet-modal-icon"><WalletIcon size={23} /></span><h2>Add money to wallet</h2><p>{state?.topUpNote || "Adding money needs an online payment provider, which isn't connected yet."} Your balance only changes when a real payment or refund is confirmed.</p><div className="modal-actions"><button className="btn btn-soft" onClick={() => setShowAdd(false)}>Close</button></div></div></div>}
  </div>;
}

function ProfilePage({ profile, memberSince, setProfile, wallet, completedRides }: { profile: UserProfile; memberSince: number; setProfile: (value: UserProfile) => Promise<void>; wallet: number; completedRides: number }) {
  const [form, setForm] = useState(profile);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pwOpen, setPwOpen] = useState(false);
  useEffect(() => setForm(profile), [profile]);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await setProfile(form);
      setEditing(false);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Couldn't save your profile. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };
  return <div className="page"><CulturalBanner theme="profile-guttu" eyebrow="ನಮ್ಮ ಸದಸ್ಯರು · GUTTU HOSPITALITY" title="My Profile" subtitle="Your personal Tulunad mobility pass and account details." image={cultureAssets.guttuMane.src} imageAlt={cultureAssets.guttuMane.title} />
    <div className="profile-layout"><section className="panel profile-card"><div className="profile-cover" style={{ backgroundImage: `linear-gradient(120deg, rgba(7,59,58,.75), rgba(7,155,121,.55)), url(${cultureAssets.guttuMane.src})` }} /><div className="profile-avatar">{profile.name.charAt(0).toUpperCase()}</div><h2>{profile.name}</h2><p>Member since {memberSince} · Tulunad</p><span className="member-tag"><ShieldCheck size={13} /> Customer account</span><div className="profile-stats"><div><b>{completedRides}</b><small>Completed rides</small></div><div><b>₹{wallet.toLocaleString("en-IN")}</b><small>Wallet</small></div></div></section>
      <section className="panel profile-details"><div className="panel-heading"><div><h3>Personal information</h3><p>Your account details</p></div><button type="button" className="link-button" disabled={saving} onClick={() => { setEditing(!editing); setForm(profile); setSaveError(""); }}>{editing ? "Cancel" : "Edit profile"}</button></div>
        <div className="profile-fields">{[["name", "Full name", UserRound], ["mobile", "Mobile number", Phone], ["email", "Email address", Mail]].map(([key, label, Icon]) => { const FieldIcon = Icon as typeof UserRound; return <label className="profile-field" key={key as string}><span>{label as string}</span><div><FieldIcon size={16} /><input disabled={!editing || saving} value={form[key as keyof UserProfile]} onChange={(e) => setForm({ ...form, [key as keyof UserProfile]: e.target.value })} /></div></label>; })}</div>
        {saveError && <p className="auth-error" role="alert">{saveError}</p>}
        {editing && <button type="button" className="btn btn-green" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save changes"} <Check size={15} /></button>}
        <button type="button" className="password-setting" aria-expanded={pwOpen} onClick={() => setPwOpen((v) => !v)}><LockKeyhole size={16} /><span><b>Change password</b><small>Update your account password</small></span>{pwOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
        {pwOpen && <ChangePasswordForm onDone={() => setPwOpen(false)} />}
      </section></div>
  </div>;
}

function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (password !== confirm) { setError("New passwords do not match."); return; }
    setBusy(true);
    try {
      await api.changePassword(current, password);
      setDone(true);
      setCurrent(""); setPassword(""); setConfirm("");
      window.setTimeout(onDone, 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't change your password. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  if (done) return <p className="demo-hint" role="status">Password changed. Other devices have been signed out; this one stays signed in.</p>;
  return <form className="change-password-form" onSubmit={submit}>
    <label className="field"><LockKeyhole size={16} /><input required type="password" autoComplete="current-password" aria-label="Current password" placeholder="Current password" value={current} onChange={(e) => { setCurrent(e.target.value); setError(""); }} /></label>
    <label className="field"><KeyRound size={16} /><input required minLength={8} type="password" autoComplete="new-password" aria-label="New password" placeholder="New password (8+ characters)" value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} /></label>
    <label className="field"><KeyRound size={16} /><input required minLength={8} type="password" autoComplete="new-password" aria-label="Confirm new password" placeholder="Confirm new password" value={confirm} onChange={(e) => { setConfirm(e.target.value); setError(""); }} /></label>
    {error && <p className="auth-error" role="alert">{error}</p>}
    <button type="submit" className="btn btn-green" disabled={busy}>{busy ? "Updating…" : "Update password"}</button>
  </form>;
}

const CASE_LABEL: Record<string, string> = { OPEN: "Open", IN_PROGRESS: "In progress", ESCALATED: "Escalated", RESOLVED: "Resolved", CLOSED: "Closed" };
function SupportPage({ setNotice }: { setNotice: (s: string) => void }) {
  const [open, setOpen] = useState<number | null>(0);
  const [cases, setCases] = useState<SupportCase[] | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [form, setForm] = useState({ category: "", subject: "", message: "" });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const load = () => platformApi.cases().then((r) => { setCases(r.cases); setCategories(r.categories); setForm((f) => ({ ...f, category: f.category || r.categories[0] || "" })); }).catch(() => setCases([]));
  useEffect(() => { load(); }, []);
  useRealtimeEvent("notification", () => { load(); });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (form.subject.trim().length < 3 || form.message.trim().length < 10) { setError("Add a short subject and describe the issue (at least 10 characters)."); return; }
    setSending(true);
    try {
      const c = await platformApi.createCase({ category: form.category, subject: form.subject.trim(), message: form.message.trim() });
      setNotice(`Support case ${c.code} created. Our team will reply here.`);
      setForm({ category: categories[0] || "", subject: "", message: "" });
      load();
    } catch (err) { setError(err instanceof Error ? err.message : "Couldn't create your case."); }
    finally { setSending(false); }
  };
  const faqs = [
    ["How do I book a ride?", "Enter your pickup and destination, choose a ride option, review the estimate and confirm your booking."],
    ["Can I change my destination during a ride?", "Please contact your captain. Any route change may update the final fare."],
    ["How is my fare calculated?", "Your estimate includes a base fare, distance and time charges, any night or peak surcharge, and a platform fee. Waiting beyond the free minutes is charged. The final fare uses your actual trip."],
    ["What should I do if I feel unsafe?", "Call 112 for police or ambulance. Use SOS in Safety & SOS to alert the Tulnad safety team with your location."],
  ];
  return <div className="page"><CulturalBanner theme="hospitality-warm" eyebrow="ಅತಿಥಿ ದೇವೋ ಭವ · WARM KARAVALI CARE" title="Help & Support" subtitle="Open a case and our Mangaluru & Udupi care team will reply here." image={cultureAssets.tulunadCuisine.src} imageAlt={cultureAssets.tulunadCuisine.title} />
    <div className="support-layout">
      <form className="panel support-form" onSubmit={submit}>
        <h3>Open a support case</h3>
        <label className="fare-note"><span>Category</span><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{categories.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase())}</option>)}</select></label>
        <label className="fare-note"><span>Subject</span><input maxLength={120} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="e.g. Charged twice for my ride" /></label>
        <label className="fare-note"><span>Details</span><textarea rows={4} maxLength={2000} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Include the booking code if this is about a ride." /></label>
        {error && <p className="auth-error">{error}</p>}
        <button className="btn btn-green" disabled={sending}>{sending ? "Sending…" : "Submit case"} <ArrowRight size={15} /></button>
      </form>
      <section className="panel support-cases"><h3>Your cases</h3>
        {cases === null && <p className="demo-hint">Loading…</p>}
        {cases && cases.length === 0 && <p className="demo-hint">You haven't opened any support cases.</p>}
        {(cases || []).map((c) => <div className="support-case" key={c.id}>
          <button className="support-case-head" onClick={() => setExpanded(expanded === c.id ? null : c.id)}><span><b>{c.code} · {c.subject}</b><small>{new Date(c.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span><span className={`case-status s-${c.status.toLowerCase()}`}>{CASE_LABEL[c.status] || c.status}</span></button>
          {expanded === c.id && <div className="support-case-body"><p>{c.message}</p>{c.updates.filter((u) => u.body && u.kind !== "CREATED").map((u, i) => <p key={i} className="support-reply"><b>{u.kind === "REPLY" ? "Tulnad support" : u.kind === "CUSTOMER" ? "You" : "Update"}:</b> {u.body}</p>)}{c.resolution && <p className="support-reply"><b>Resolution:</b> {c.resolution}</p>}</div>}
        </div>)}
      </section>
    </div>
    <section className="panel faq-panel"><div className="panel-heading"><div><h3>Frequently asked questions</h3><p>Quick answers to common questions</p></div><CircleHelp size={20} className="muted-icon" /></div>{faqs.map(([question, answer], index) => <div className={`faq-item ${open === index ? "opened" : ""}`} key={question}><button onClick={() => setOpen(open === index ? null : index)}><b>{question}</b>{open === index ? <Minus size={16} /> : <Plus size={16} />}</button>{open === index && <p>{answer}</p>}</div>)}</section>
  </div>;
}

function SettingsPage({ onLogout, setNotice }: { onLogout: () => void; setNotice: (s: string) => void }) {
  // Browser location permission, read from the browser (not a fake toggle).
  const [locPerm, setLocPerm] = useState<"granted" | "denied" | "prompt" | "unsupported" | "checking">("checking");
  const [locBusy, setLocBusy] = useState(false);
  useEffect(() => {
    if (!navigator.geolocation) { setLocPerm("unsupported"); return; }
    let status: PermissionStatus | null = null;
    const update = () => status && setLocPerm(status.state as "granted" | "denied" | "prompt");
    navigator.permissions?.query({ name: "geolocation" as PermissionName })
      .then((s) => { status = s; update(); s.addEventListener("change", update); })
      .catch(() => setLocPerm("prompt"));
    return () => status?.removeEventListener("change", update);
  }, []);
  const requestLocation = () => {
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      () => { setLocBusy(false); setLocPerm("granted"); setNotice("Location access is allowed for pickup detection."); },
      (err) => { setLocBusy(false); if (err.code === 1) setLocPerm("denied"); else setNotice("Location is allowed, but your position isn't available right now."); },
      { timeout: 12000 },
    );
  };
  const locText = { granted: "Allowed: used only when you tap “use current location”.", denied: "Blocked in your browser. Allow location for this site in the browser's site settings to use GPS pickup.", prompt: "Your browser will ask the first time you use GPS pickup.", unsupported: "This browser doesn't support location. Search or tap the map instead.", checking: "Checking…" }[locPerm];

  // Emergency contacts are stored on your account and included when you raise an SOS.
  // The server stores "+91 98765 43210"; the form edits the 10 digits.
  const editable = (list: EmergencyContact[]) => list.map((c) => ({ name: c.name, mobile: c.mobile.replace(/\D/g, "").slice(-10) }));
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [savedContacts, setSavedContacts] = useState<EmergencyContact[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [contactsError, setContactsError] = useState("");
  const [contactsDone, setContactsDone] = useState("");
  const load = () => {
    setLoadState("loading");
    api.preferences().then((p) => { const c = editable(p.emergencyContacts); setContacts(c); setSavedContacts(c); setLoadState("ok"); }).catch(() => setLoadState("error"));
  };
  useEffect(load, []);
  const dirty = JSON.stringify(contacts) !== JSON.stringify(savedContacts);
  const saveContacts = async () => {
    if (saving) return;
    setSaving(true);
    setContactsError("");
    setContactsDone("");
    try {
      const p = await api.savePreferences({ emergencyContacts: contacts.filter((c) => c.name.trim() || c.mobile.trim()) });
      setContacts(editable(p.emergencyContacts));
      setSavedContacts(editable(p.emergencyContacts));
      setContactsDone("Emergency contacts saved.");
    } catch (e) {
      setContactsError(e instanceof Error ? e.message : "Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };
  const edit = (i: number, key: keyof EmergencyContact, value: string) => { setContactsDone(""); setContacts(contacts.map((c, j) => (j === i ? { ...c, [key]: key === "mobile" ? value.replace(/\D/g, "").slice(0, 10) : value } : c))); };

  return <div className="page"><CulturalBanner theme="coastal-road" eyebrow="ನಿಮ್ಮ ಆದ್ಯತೆಗಳು · MAKE TULNAD YOURS" title="Settings" subtitle="Location access, emergency contacts and account security." image={cultureAssets.coconutGroves.src} imageAlt={cultureAssets.coconutGroves.title} />
    <div className="settings-layout"><section className="panel settings-panel"><div className="panel-heading"><div><h3>Notifications & location</h3><p>How Tulnad keeps you updated</p></div><Settings size={19} className="muted-icon" /></div>
      <div className="setting-row"><span className="setting-icon"><Bell size={17} /></span><span><b>Ride updates</b><small>Captain assigned, arriving, trip started and completed. Always on while you have a ride.</small></span><em className="setting-state on">Always on</em></div>
      <div className="setting-row"><span className="setting-icon"><ShieldCheck size={17} /></span><span><b>Safety & account alerts</b><small>SOS updates, sign-in and security notices. Always on.</small></span><em className="setting-state on">Always on</em></div>
      <div className="setting-row"><span className="setting-icon"><MapPin size={17} /></span><span><b>Location access</b><small>{locText}</small></span>{locPerm === "granted" ? <em className="setting-state on">Allowed</em> : locPerm === "prompt" ? <button type="button" className="btn btn-soft small-btn" disabled={locBusy} onClick={requestLocation}>{locBusy ? "Asking…" : "Allow"}</button> : <em className="setting-state">{locPerm === "denied" ? "Blocked" : locPerm === "unsupported" ? "Unavailable" : "…"}</em>}</div>
    </section>
      <section className="panel settings-panel"><div className="panel-heading"><div><h3>Emergency contacts</h3><p>Shared with Tulnad support when you press SOS (up to 3)</p></div><UserRound size={19} className="muted-icon" /></div>
        {loadState === "loading" && <p className="demo-hint" role="status">Loading…</p>}
        {loadState === "error" && <p className="auth-error" role="alert">Couldn't load your emergency contacts. <button type="button" className="link-button" onClick={load}>Try again</button></p>}
        {loadState === "ok" && <>
          {contacts.length === 0 && <p className="demo-hint">No emergency contacts yet.</p>}
          {contacts.map((c, i) => <div className="contact-row" key={i}>
            <input aria-label={`Contact ${i + 1} name`} placeholder="Name" maxLength={60} value={c.name} onChange={(e) => edit(i, "name", e.target.value)} />
            <input aria-label={`Contact ${i + 1} mobile`} placeholder="10-digit mobile" inputMode="numeric" value={c.mobile} onChange={(e) => edit(i, "mobile", e.target.value)} />
            <button type="button" className="icon-btn" aria-label={`Remove contact ${i + 1}`} onClick={() => { setContactsDone(""); setContacts(contacts.filter((_, j) => j !== i)); }}><X size={15} /></button>
          </div>)}
          <div className="contact-actions">
            <button type="button" className="btn btn-soft" disabled={contacts.length >= 3} onClick={() => { setContactsDone(""); setContacts([...contacts, { name: "", mobile: "" }]); }}><Plus size={14} /> {contacts.length >= 3 ? "Maximum 3 contacts" : "Add contact"}</button>
            <button type="button" className="btn btn-green" disabled={saving || !dirty} onClick={saveContacts}>{saving ? "Saving…" : "Save contacts"}</button>
          </div>
          {contactsError && <p className="auth-error" role="alert">{contactsError}</p>}
          {contactsDone && <p className="demo-hint" role="status">{contactsDone}</p>}
        </>}
        <button type="button" className="settings-link logout" onClick={onLogout}><LogOut size={17} /><span><b>Log out</b><small>Sign out of this device</small></span><ChevronRight size={16} /></button>
      </section></div>
  </div>;
}

export default App;
