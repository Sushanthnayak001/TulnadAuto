import { useEffect, useRef, useState } from "react";
import {
  ArrowDownUp, ArrowRight, Bike, Check, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, CreditCard, Eye, EyeOff,
  Headphones, Heart, Home, KeyRound, LocateFixed, LockKeyhole, LogOut,
  MapPin, Menu, Minus, Navigation, Plus, Search, Settings,
  Shield, ShieldCheck, Siren, Smartphone, Wallet as WalletIcon, X,
  Bell, CarFront, CalendarDays, Gift, Mail, Phone, UserRound,
} from "lucide-react";
import { cultureAssets } from "./cultureAssets";
import tulnadBikePhoto from "./assets/vehicles/tulnad-bike.jpg";
import tulnadAutoPhoto from "./assets/vehicles/tulnad-auto.jpg";
import tulnadCarPhoto from "./assets/vehicles/tulnad-car.jpg";
import { GoogleBookingMap } from "./GoogleBookingMap";
import { Landing } from "./Landing";
import { SavedPlacesPage } from "./SavedPlaces";
import { api, bookingsApi, notificationsApi, platformApi, type AppNotification, type Booking, type LivePromotion, type Quote, type SavedPlace, type SupportCase, type User } from "./api";
import { RideTracking } from "./RideTracking";
import { realtime, useRealtimeEvent } from "./realtime";
import { calculateDynamicFare, getGoogleMapsApiKey, LatLngLiteral, loadGoogleMaps, pricingRules, RouteInfo, setPricingRules } from "./googleMaps";

type Ride = {
  id: string;
  bookingId?: string;
  pickupPoint?: LatLngLiteral;
  destinationPoint?: LatLngLiteral;
  pickup: string;
  destination: string;
  vehicle: string;
  fare: number;
  date: string;
  status: "Confirmed" | "Completed" | "Cancelled";
};
type UserProfile = { name: string; mobile: string; email: string };
// Rides and wallet are still demo data kept on this device, but keyed per customer so accounts never share them.
const STORE = "tulnad-demo-v1";
const storeKey = (userId: string) => `${STORE}:${userId}`;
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
const vehicles = [
  { name: "Tulnad Bike", icon: Bike, photo: tulnadBikePhoto, capacity: 1, fare: 76, eta: "3 min", detail: "Quick & affordable" },
  { name: "Tulnad Auto", icon: AutoRickshawIcon, photo: tulnadAutoPhoto, capacity: 3, fare: 142, eta: "5 min", detail: "Local & convenient" },
  { name: "Tulnad Car", icon: CarFront, photo: tulnadCarPhoto, capacity: 4, fare: 186, eta: "6 min", detail: "Comfort & spacious" },
];

/** Vehicle categories enabled by Management (falls back to the built-in three until /api/pricing loads). */
function availableVehicles() {
  const rules = pricingRules();
  if (!rules) return vehicles;
  return rules.map((r) => {
    const known = vehicles.find((v) => v.name === r.key);
    const fromFare = calculateDynamicFare(r.key, 2, 6, 0).estimatedTotal;
    if (known) return { ...known, capacity: r.capacity, fare: fromFare, detail: r.description || known.detail };
    return { name: r.key, icon: getVehicleIcon(r.key), photo: r.key.includes("Bike") ? tulnadBikePhoto : r.key.includes("Auto") ? tulnadAutoPhoto : tulnadCarPhoto, capacity: r.capacity, fare: fromFare, eta: "—", detail: r.description || r.label };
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
    fare: b.final?.fare ?? b.estimate.fare,
    date: new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(b.createdAt)),
    status: b.status === "RIDE_COMPLETED" ? "Completed" : b.status === "CANCELLED" ? "Cancelled" : "Confirmed",
  };
}
function readStored(userId: string) {
  try {
    const raw = localStorage.getItem(storeKey(userId));
    if (raw) return JSON.parse(raw) as { rides?: Ride[]; wallet?: number };
  } catch {
    return {};
  }
  return {};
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
  const [wallet, setWallet] = useState(350);
  const [storeOwner, setStoreOwner] = useState<string | null>(null);
  const [pickup, setPickupText] = useState("Kotekar, Mangaluru");
  const [destination, setDestinationText] = useState("Mangaluru Central");
  const [pickupCoords, setPickupCoords] = useState<LatLngLiteral | null>({ lat: 12.7905, lng: 74.8612 });
  const [destinationCoords, setDestinationCoords] = useState<LatLngLiteral | null>({ lat: 12.864, lng: 74.8433 });
  const [stops, setStops] = useState<string[]>([]);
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

  const [, setPricingTick] = useState(0);
  useEffect(() => {
    platformApi.pricing().then((r) => {
      setPricingRules(r.categories);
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
  // Load this customer's device-local demo data whenever the signed-in account changes.
  useEffect(() => {
    if (!user) { setStoreOwner(null); return; }
    const stored = readStored(user.id);
    setWallet(stored.wallet ?? 350);
    setStoreOwner(user.id);
  }, [user?.id]);
  useEffect(() => {
    if (!storeOwner) return;
    try { localStorage.setItem(storeKey(storeOwner), JSON.stringify({ wallet })); } catch { /* storage unavailable */ }
  }, [storeOwner, wallet]);
  // Real bookings, notifications and the live connection belong to the signed-in customer.
  const refreshBookings = () => { bookingsApi.list().then(setBookings).catch(() => undefined); };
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
    setPickupCoords(null);
    setDestinationCoords(null);
  };
  const updateProfile = async (next: UserProfile) => {
    try {
      setUser(await api.updateMe(next));
      setNotice("Profile details saved to your account.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Couldn't save your profile.");
    }
  };
  const usePlace = (place: SavedPlace, as: "pickup" | "destination") => {
    const coords = place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng } : null;
    if (as === "pickup") { setPickupText(place.address); setPickupCoords(coords); }
    else { setDestinationText(place.address); setDestinationCoords(coords); }
    setRouteInfo(null);
    navigate("/book");
    setNotice(as === "pickup" ? `Pickup set to ${place.name}.` : `Destination set to ${place.name}. Choose your pickup and ride.`);
  };
  const tripBody = () => {
    if (!pickupCoords) throw new Error("We couldn't place your pickup on the map. Pick a suggestion or saved place, or use your current location.");
    if (!destinationCoords) throw new Error("We couldn't place your destination on the map. Pick a suggestion or saved place.");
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
      stops: stops.filter((x) => x.trim()),
      routeDistanceKm: routeInfo?.distanceKm,
      routeDurationMin: routeInfo?.durationMin,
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
      {route === "/book" && <Booking pickup={pickup} setPickup={setPickup} destination={destination} setDestination={setDestination} pickupCoords={pickupCoords} setPickupCoords={setPickupCoords} destinationCoords={destinationCoords} setDestinationCoords={setDestinationCoords} stops={stops} setStops={setStops} scheduleMode={scheduleMode} setScheduleMode={setScheduleMode} scheduleTime={scheduleTime} setScheduleTime={setScheduleTime} vehicle={vehicle} setVehicle={setVehicle} routeInfo={routeInfo} setRouteInfo={setRouteInfo} setNotice={setNotice} navigate={navigate} />}
      {route === "/fare" && <FarePage hasCoords={Boolean(pickupCoords && destinationCoords)} vehicle={vehicle} pickup={pickup} destination={destination} stops={stops} scheduleMode={scheduleMode} scheduleTime={scheduleTime} routeInfo={routeInfo} wallet={wallet} onQuote={quoteRide} onConfirm={confirmRide} />}
      {route === "/tracking" && <RideTracking key={trackedId || "active"} bookingId={trackedId} setNotice={setNotice} navigate={navigate} onBookAgain={(b) => bookAgain(toRide(b))} />}
      {route === "/safety" && <Safety setNotice={setNotice} navigate={navigate} />}
      {route === "/rides" && <RidesPage rides={rides} navigate={navigate} onTrack={(id) => { setTrackedId(id); navigate("/tracking"); }} onBookAgain={bookAgain} />}
      {route === "/wallet" && <WalletPage wallet={wallet} setWallet={setWallet} />}
      {route === "/offers" && <OffersPage navigate={navigate} setNotice={setNotice} />}
      {route === "/saved" && <SavedPlacesPage setNotice={setNotice} onSetPickup={(place) => usePlace(place, "pickup")} onRideHere={(place) => usePlace(place, "destination")} renderBanner={(addButton) => <CulturalBanner theme="landmark-coast" eyebrow="ನಮ್ಮ ಊರು · TULUNAD LANDMARKS" title="Saved Places" subtitle="Your home, office and favourite spots, with your own photos, ready for one-tap rides." image={cultureAssets.guttuMane.src} imageAlt={cultureAssets.guttuMane.title} action={addButton} />} />}
      {route === "/profile" && <ProfilePage profile={profile} memberSince={user.memberSince} setProfile={updateProfile} wallet={wallet} setNotice={setNotice} />}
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
      <form className="auth-form" onSubmit={submit}>
        <span className="eyebrow">{type === "register" ? "YOUR RIDE STARTS HERE" : "GOOD TO SEE YOU AGAIN"}</span>
        <h2>{type === "register" ? "Create Account" : "Login to Tulnad"}</h2>
        <p className="form-subtitle">{type === "register" ? "Sign up for a smoother ride, every time." : "Your next ride is just a tap away."}</p>
        {type === "register" ? <>
          <label className="field"><UserRound size={16} /><input required placeholder="Full Name" value={form.name} onChange={(e) => update("name", e.target.value)} /></label>
          <label className="field"><Phone size={16} /><span className="country-code">🇮🇳 +91</span><input required inputMode="numeric" minLength={10} maxLength={10} placeholder="Mobile Number" value={form.mobile} onChange={(e) => update("mobile", e.target.value.replace(/\D/g, ""))} /></label>
          <label className="field"><Mail size={16} /><input required type="email" placeholder="Email Address" value={form.email} onChange={(e) => update("email", e.target.value)} /></label>
          <label className="field"><LockKeyhole size={16} /><input required minLength={8} type={showPassword ? "text" : "password"} placeholder="Password (8+ characters)" value={form.password} onChange={(e) => update("password", e.target.value)} /><button type="button" className="field-action" onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></label>
          <label className="field"><KeyRound size={16} /><input required type={showPassword ? "text" : "password"} placeholder="Confirm Password" value={form.confirm} onChange={(e) => update("confirm", e.target.value)} /></label>
          <label className="terms"><input type="checkbox" checked={form.terms} onChange={(e) => update("terms", e.target.checked)} /><span>I agree to the <a href="#terms">Terms & Conditions</a> and <a href="#privacy">Privacy Policy</a></span></label>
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
            <div className="forgot-row"><a href="#forgot" onClick={(e) => { e.preventDefault(); window.alert("Password reset is not connected in demo mode."); }}>Forgot Password?</a></div>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="btn btn-green full" type="submit" disabled={busy}>{busy ? "Logging in…" : "Login"} <ArrowRight size={16} /></button>
          </>}
        </>}
        <p className="auth-switch">{type === "register" ? "Already have an account?" : "New to Tulnad?"} <a href={type === "register" ? "#/login" : "#/register"}>{type === "register" ? "Login" : "Register Now"}</a></p>
      </form>
      <small className="auth-legal">By continuing, you agree to Tulnad's Terms of Service.</small>
    </section>
  </div>;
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
                    <span className="price-tag">From <strong>₹{fare}</strong></span>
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

function Booking({ pickup, setPickup, destination, setDestination, pickupCoords, setPickupCoords, destinationCoords, setDestinationCoords, stops, setStops, scheduleMode, setScheduleMode, scheduleTime, setScheduleTime, vehicle, setVehicle, routeInfo, setRouteInfo, setNotice, navigate }: { pickup: string; setPickup: (v: string) => void; destination: string; setDestination: (v: string) => void; pickupCoords: LatLngLiteral | null; setPickupCoords: (c: LatLngLiteral | null) => void; destinationCoords: LatLngLiteral | null; setDestinationCoords: (c: LatLngLiteral | null) => void; stops: string[]; setStops: (s: string[]) => void; scheduleMode: "now" | "later"; setScheduleMode: (m: "now" | "later") => void; scheduleTime: string; setScheduleTime: (t: string) => void; vehicle: string; setVehicle: (v: string) => void; routeInfo: RouteInfo | null; setRouteInfo: (r: RouteInfo | null) => void; setNotice: (s: string) => void; navigate: (p: string) => void }) {
  const [swapped, setSwapped] = useState(false);
  const [activeField, setActiveField] = useState<"pickup" | "dropoff" | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const pickupInputRef = useRef<HTMLInputElement | null>(null);
  const dropoffInputRef = useRef<HTMLInputElement | null>(null);
  const mapsConfigured = Boolean(getGoogleMapsApiKey());

  useEffect(() => {
    if (!mapsConfigured) return;
    let active = true;
    loadGoogleMaps()
      .then((google) => {
        if (!active || !google?.maps?.places) return;
        const opts = { componentRestrictions: { country: "in" }, fields: ["formatted_address", "geometry", "name"] };
        if (pickupInputRef.current) {
          const acPickup = new google.maps.places.Autocomplete(pickupInputRef.current, opts);
          acPickup.addListener("place_changed", () => {
            const place = acPickup.getPlace();
            const label = place?.formatted_address || place?.name;
            if (label) setPickup(label);
            if (place?.geometry?.location) {
              setPickupCoords({ lat: place.geometry.location.lat(), lng: place.geometry.location.lng() });
            }
            setActiveField(null);
          });
        }
        if (dropoffInputRef.current) {
          const acDrop = new google.maps.places.Autocomplete(dropoffInputRef.current, opts);
          acDrop.addListener("place_changed", () => {
            const place = acDrop.getPlace();
            const label = place?.formatted_address || place?.name;
            if (label) setDestination(label);
            if (place?.geometry?.location) {
              setDestinationCoords({ lat: place.geometry.location.lat(), lng: place.geometry.location.lng() });
            }
            setActiveField(null);
          });
        }
      })
      .catch(() => {
        // Handled cleanly in GoogleBookingMap
      });
    return () => {
      active = false;
    };
  }, [mapsConfigured]);

  const detectCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Geolocation is not supported by your browser. Please enter your pickup manually.");
      return;
    }
    setLocating(true);
    setLocationError("");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPickupCoords(coords);
        try {
          const google = await loadGoogleMaps();
          const geocoder = new google.maps.Geocoder();
          geocoder.geocode({ location: coords }, (results: any[], geoStatus: string) => {
            setLocating(false);
            if (geoStatus === "OK" && results?.[0]?.formatted_address) {
              setPickup(results[0].formatted_address);
              setNotice("Current GPS location detected.");
            } else {
              setPickup(`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
              setNotice("GPS coordinates detected.");
            }
          });
        } catch {
          setLocating(false);
          setPickup(`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
        }
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err.code === 1
            ? "Location permission denied. Please allow GPS access or enter your pickup address manually."
            : "Unable to detect your current location. Please enter your pickup manually.",
        );
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  // Popular places with real coordinates, so booking works even before Google Places is enabled.
  const tulnadLocations = [
    { name: "Kotekar, Mangaluru", lat: 12.7905, lng: 74.8612 },
    { name: "Mangaluru Central", lat: 12.864, lng: 74.8433 },
    { name: "Panambur Beach", lat: 12.9386, lng: 74.7997 },
    { name: "Mangaluru Lighthouse", lat: 12.8718, lng: 74.8433 },
    { name: "Hampankatta Circle, Mangaluru", lat: 12.8698, lng: 74.843 },
    { name: "Udupi Krishna Temple", lat: 13.3409, lng: 74.7421 },
    { name: "Kadri Hills, Mangaluru", lat: 12.8888, lng: 74.8558 },
    { name: "Surathkal NITK", lat: 13.0108, lng: 74.7943 },
    { name: "Deralakatte, Mangaluru", lat: 12.813, lng: 74.884 },
    { name: "Lalbagh, Mangaluru", lat: 12.881, lng: 74.842 },
    { name: "Kapu Lighthouse, Udupi", lat: 13.2214, lng: 74.74 },
  ];
  const swap = () => {
    const current = pickup;
    const currentCoords = pickupCoords;
    setPickup(destination);
    setDestination(current);
    setPickupCoords(destinationCoords);
    setDestinationCoords(currentCoords);
    setSwapped((prev) => !prev);
  };
  const addStop = () => {
    if (stops.length >= 2) return window.alert("You can add up to 2 intermediate stops.");
    setStops([...stops, ""]);
  };
  const updateStop = (index: number, value: string) => {
    setStops(stops.map((s, i) => (i === index ? value : s)));
  };
  const removeStop = (index: number) => {
    setStops(stops.filter((_, i) => i !== index));
  };
  const activeStops = stops.filter((s) => s.trim()).length;
  const effectiveKm = routeInfo ? routeInfo.distanceKm : 6.8 + activeStops * 1.4;
  const effectiveMin = routeInfo ? routeInfo.durationMin : 18 + activeStops * 5;
  const filterSuggestions = (query: string) => {
    if (mapsConfigured) return [];
    const q = query.trim().toLowerCase();
    return tulnadLocations.filter((loc) => !q || loc.name.toLowerCase().includes(q)).slice(0, 4);
  };
  const coastalLandmarks = [
    { name: "Panambur Beach, Mangaluru", img: cultureAssets.panamburBeach.src, lat: 12.9386, lng: 74.7997 },
    { name: "Mangaluru Lighthouse", img: cultureAssets.mangaluruLighthouse.src, lat: 12.8718, lng: 74.8433 },
    { name: "Sri Krishna Matha, Udupi", img: cultureAssets.udupiKrishnaTemple.src, lat: 13.3409, lng: 74.7421 },
    { name: "Kotekar, Mangaluru", img: cultureAssets.guttuMane.src, lat: 12.7905, lng: 74.8612 },
  ];
  return <div className="page booking-page">
    <CulturalBanner theme="coastal-road" eyebrow="ಕರಾವಳಿ ದಾರಿ · COASTAL ROADS & LANDMARKS" title="Book a Ride" subtitle="From Panambur Beach to Udupi Matha, travel Tulunad with ease." image={cultureAssets.mangaluruLighthouse.src} imageAlt={cultureAssets.mangaluruLighthouse.title} />
    <div className="landmark-chips-bar">
      <span>Popular destinations:</span>
      {coastalLandmarks.map((place) => (
        <button key={place.name} type="button" className={`landmark-chip has-thumb ${destination === place.name ? "active" : ""}`} onClick={() => { setDestination(place.name); setDestinationCoords({ lat: place.lat, lng: place.lng }); }}>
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
              <p>Choose your pickup, stops and destination</p>
            </div>
            <div className="schedule-toggle" role="group" aria-label="Ride timing">
              <button type="button" className={scheduleMode === "now" ? "active" : ""} onClick={() => setScheduleMode("now")}>Now</button>
              <button type="button" className={scheduleMode === "later" ? "active" : ""} onClick={() => setScheduleMode("later")}><CalendarDays size={13} /> Schedule</button>
            </div>
          </div>

          {scheduleMode === "later" && (
            <div className="schedule-bar">
              <Clock3 size={15} />
              <span>Pickup time today</span>
              <input type="time" aria-label="Scheduled pickup time" value={scheduleTime} onChange={(e) => setScheduleTime(e.target.value)} />
            </div>
          )}

          <div className="location-form">
            <div className="location-input-wrap">
              <label className="location-field pickup-card">
                <span className="location-dot green" />
                <span className="location-label">PICKUP LOCATION</span>
                <input
                  ref={pickupInputRef}
                  aria-label="Pickup location"
                  value={pickup}
                  onFocus={() => setActiveField("pickup")}
                  onBlur={() => window.setTimeout(() => setActiveField(null), 150)}
                  onChange={(e) => { setPickup(e.target.value); setPickupCoords(null); }}
                  placeholder="Enter pickup location"
                />
                <button type="button" className="location-right-btn gps-btn" onClick={detectCurrentLocation} disabled={locating} aria-label="Use current location" title="Use current GPS location">
                  <LocateFixed size={17} />
                </button>
              </label>
              {activeField === "pickup" && filterSuggestions(pickup).length > 0 && (
                <div className="location-suggestions" role="listbox" aria-label="Pickup suggestions">
                  {filterSuggestions(pickup).map((loc) => (
                    <button key={loc.name} type="button" onMouseDown={() => { setPickup(loc.name); setPickupCoords({ lat: loc.lat, lng: loc.lng }); setActiveField(null); }}>
                      <MapPin size={13} />
                      <span>{loc.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {locationError && <p className="location-error-msg">{locationError}</p>}

            <div className="location-swap-row">
              <span className="route-connector-line" aria-hidden="true" />
              <button
                type="button"
                className={`swap-button ${swapped ? "rotated" : ""}`}
                aria-label="Swap pickup and destination"
                onClick={swap}
              >
                <ArrowDownUp size={15} />
              </button>
            </div>

            {stops.map((stop, idx) => (
              <div className="location-field stop-field" key={idx}>
                <span className="location-dot gold" />
                <span className="location-label">STOP {idx + 1}</span>
                <input aria-label={`Stop ${idx + 1}`} value={stop} onChange={(e) => updateStop(idx, e.target.value)} placeholder="Enter intermediate stop" />
                <button type="button" className="location-right-btn" onClick={() => removeStop(idx)} aria-label={`Remove stop ${idx + 1}`}><X size={15} /></button>
              </div>
            ))}

            <div className="location-input-wrap">
              <label className="location-field dropoff-card">
                <span className="location-dot red" />
                <span className="location-label">DROP-OFF LOCATION</span>
                <input
                  ref={dropoffInputRef}
                  aria-label="Destination"
                  value={destination}
                  onFocus={() => setActiveField("dropoff")}
                  onBlur={() => window.setTimeout(() => setActiveField(null), 150)}
                  onChange={(e) => { setDestination(e.target.value); setDestinationCoords(null); }}
                  placeholder="Search destination in Tulunad..."
                />
                <span className="location-right-btn search-icon" aria-hidden="true"><Search size={16} /></span>
              </label>
              {activeField === "dropoff" && filterSuggestions(destination).length > 0 && (
                <div className="location-suggestions" role="listbox" aria-label="Destination suggestions">
                  {filterSuggestions(destination).map((loc) => (
                    <button key={loc.name} type="button" onMouseDown={() => { setDestination(loc.name); setDestinationCoords({ lat: loc.lat, lng: loc.lng }); setActiveField(null); }}>
                      <MapPin size={13} />
                      <span>{loc.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button type="button" className="add-stop" onClick={addStop}><Plus size={14} /> Add a stop</button>
          </div>
          <div className="vehicle-heading">
            <div>
              <h3>Choose Your Ride</h3>
              <p>{routeInfo ? `Estimated for ${routeInfo.distanceText} · ${routeInfo.durationText}` : "Estimated fares & arrival times"}</p>
            </div>
            <button type="button" className="link-button" onClick={() => window.alert("Estimated fares are calculated from route distance & duration. Final fare may vary with traffic.")}>Fare info</button>
          </div>
          <div className="vehicle-grid">
            {availableVehicles().map(({ name, photo, eta, detail }) => {
              const dynamicFare = calculateDynamicFare(name, effectiveKm, effectiveMin, activeStops).estimatedTotal;
              return (
                <button type="button" key={name} onClick={() => setVehicle(name)} className={`vehicle-card ${vehicle === name ? "selected" : ""}`}>
                  {vehicle === name && <span className="vehicle-check" aria-label="Selected"><Check size={11} /></span>}
                  <span className="vehicle-photo-wrap"><img className="booking-vehicle-photo" src={photo} alt={name} /></span>
                  <b className="vehicle-name">{name}</b>
                  <small className="vehicle-desc">{detail}</small>
                  <div className="vehicle-meta-row">
                    <b className="vehicle-fare">₹{dynamicFare}</b>
                    <small className="vehicle-eta"><Clock3 size={11} /> {eta}</small>
                  </div>
                </button>
              );
            })}
          </div>
          <button type="button" className="btn btn-green full continue-btn" onClick={() => { if (!pickup.trim() || !destination.trim()) { window.alert("Enter both pickup and destination."); return; } navigate("/fare"); }}>
            {scheduleMode === "later" ? `Schedule for ${scheduleTime}` : "Continue to Fare"} <ArrowRight size={16} />
          </button>
          <p className="secure-note"><ShieldCheck size={14} /> Safe rides, always.</p>
        </section>
      </div>
      <section className="map-panel">
        <GoogleBookingMap
          pickup={pickup}
          destination={destination}
          stops={stops}
          pickupCoords={pickupCoords}
          destinationCoords={destinationCoords}
          onLocateCurrent={detectCurrentLocation}
          locating={locating}
          onRouteComputed={setRouteInfo}
          routeInfo={routeInfo}
        />
        <div className="map-summary">
          <span><i className="legend-dot green" /> Pickup</span>
          {activeStops > 0 && <span><i className="legend-dot gold" /> {activeStops} Stop</span>}
          <span><i className="legend-dot red" /> Destination</span>
          <b>{routeInfo ? `${routeInfo.distanceText} · ${routeInfo.durationText}` : "Route pending"}</b>
        </div>
      </section>
    </div>
  </div>;
}

function FarePage({ hasCoords, vehicle, pickup, destination, stops, scheduleMode, scheduleTime, routeInfo, wallet, onQuote, onConfirm }: { hasCoords: boolean; vehicle: string; pickup: string; destination: string; stops: string[]; scheduleMode: "now" | "later"; scheduleTime: string; routeInfo: RouteInfo | null; wallet: number; onQuote: (promoCode?: string) => Promise<Quote>; onConfirm: (paymentMethod: string, instructions: string, requestKey: string, promoCode?: string) => Promise<void> }) {
  const activeStops = stops.filter((s) => s.trim());
  const localKm = routeInfo ? routeInfo.distanceKm : 6.8 + activeStops.length * 1.4;
  const localMin = routeInfo ? routeInfo.durationMin : 18 + activeStops.length * 5;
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
    if (!hasCoords) return;
    setQuoting(true);
    setQuoteError("");
    try {
      const q = await onQuote(code);
      setQuote(q);
      setAppliedPromo(q.promoCode || "");
    } catch (e) { setQuoteError(e instanceof Error ? e.message : "Couldn't get a fare quote."); }
    finally { setQuoting(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { runQuote(promo.trim()); }, [hasCoords, vehicle]);

  // The server quote is authoritative; the local estimate is shown only until it arrives.
  const fare = quote ? quote.fare : calculateDynamicFare(vehicle, localKm, localMin, activeStops.length);
  const effectiveKm = quote ? quote.distanceKm : localKm;
  const effectiveMin = quote ? quote.durationMin : localMin;
  const discount = quote?.discount || 0;
  const total = quote ? quote.payable : fare.estimatedTotal;
  const surcharge = quote?.fare.surcharge || 0;
  const minAdj = quote?.fare.minFareAdjustment || 0;
  const methods = [
    { name: "UPI (GPay, PhonePe, Paytm)", icon: Smartphone, note: "Pay by any UPI app" },
    { name: "Debit / Credit Card", icon: CreditCard, note: "Visa, Mastercard & more" },
    { name: "Tulnad Wallet", icon: WalletIcon, note: `Balance ₹${wallet.toLocaleString("en-IN")}` },
    { name: "Cash to Captain", icon: IndianRupeeIcon, note: "Pay after your ride" },
  ];
  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      await onConfirm(method, instructions, requestKey, appliedPromo || undefined);
      try { sessionStorage.removeItem("tulnad-promo"); } catch { /* ignore */ }
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't book your ride."); setBusy(false); }
  };
  const promoMessage = quote?.promoError ? quote.promoError : appliedPromo && discount > 0 ? `${appliedPromo} applied: you save ₹${discount}.` : "";
  return <div className="page"><CulturalBanner theme="fare-journey" eyebrow="ನಮ್ಮ ದರ · TRANSPARENT COASTAL FARES" title="Fare Estimation & Payment" subtitle={`${pickup}  →  ${destination}${scheduleMode === "later" ? ` · Scheduled ${scheduleTime}` : ""}`} image={cultureAssets.coconutGroves.src} imageAlt={cultureAssets.coconutGroves.title} />
    <div className="fare-layout"><section className="panel fare-card"><div className="panel-heading"><div><h3>Fare breakdown</h3><p>{vehicle} · {effectiveKm.toFixed(1)} km · {effectiveMin} min (estimated){quoting ? " · updating…" : ""}</p></div><span className="fare-car"><CarFront size={23} /></span></div>
      <div className="fare-route">
        <span><i className="legend-dot green" />{pickup}</span>
        {activeStops.map((s, idx) => <span key={idx}><i className="legend-dot gold" />{s}</span>)}
        <span className="route-track" />
        <span><i className="legend-dot red" />{destination}</span>
      </div>
      <div className="fare-lines">
        <div><span>Base fare</span><b>₹{fare.baseFare}</b></div>
        <div><span>Distance charge <small>({effectiveKm.toFixed(1)} km)</small></span><b>₹{fare.distanceCharge}</b></div>
        <div><span>Time charge <small>({effectiveMin} min)</small></span><b>₹{fare.timeCharge}</b></div>
        {fare.stopsFee > 0 && <div><span>Intermediate stops <small>({activeStops.length})</small></span><b>₹{fare.stopsFee}</b></div>}
        {surcharge > 0 && <div><span>Night / peak / area surcharge <small>(×{quote?.fare.multiplier})</small></span><b>₹{surcharge}</b></div>}
        {minAdj > 0 && <div><span>Minimum fare adjustment</span><b>₹{minAdj}</b></div>}
        <div><span>Platform fee</span><b>₹{fare.platformFee}</b></div>
        {discount > 0 && <div className="fare-discount"><span>Promo {appliedPromo}</span><b>− ₹{discount}</b></div>}
      </div>
      <div className="fare-total"><div><b>Estimated total</b><small>{quote ? "Quoted by Tulnad · final fare is calculated from your actual trip" : "Local estimate · final fare is calculated from your actual trip"}</small></div><strong>₹{total}</strong></div>
      <div className="estimate-note"><Shield size={16} /><span>This is an estimate. Your final fare is calculated by Tulnad after the ride from the actual distance travelled (live GPS), trip time and any waiting time beyond the free minutes.</span></div>
      {quoteError && <p className="auth-error">{quoteError}</p>}
      <label className="fare-note"><span>Note for your captain <em>(optional)</em></span><textarea maxLength={200} rows={2} placeholder="e.g. Waiting near the bus stand, blue gate" value={instructions} onChange={(e) => setInstructions(e.target.value)} /></label>
    </section>
    <section className="panel payment-card"><div className="panel-heading"><div><h3>Payment method</h3><p>Choose how you'd like to pay</p></div><LockKeyhole size={18} className="muted-icon" /></div>
      <div className="payment-methods">{methods.map(({ name, icon: Icon, note }) => <button key={name} className={`payment-method ${method === name ? "chosen" : ""}`} onClick={() => setMethod(name)}><span className="pay-icon"><Icon size={17} /></span><span><b>{name}</b><small>{note}</small></span><i className="radio-dot">{method === name && <i />}</i></button>)}</div>
      <div className="promo-box"><label><Gift size={16} /><input placeholder="Enter promo code" value={promo} onChange={(e) => setPromo(e.target.value.toUpperCase().replace(/\s/g, ""))} /></label>{appliedPromo ? <button onClick={() => { setPromo(""); runQuote(""); }}>Remove</button> : <button disabled={quoting || !promo.trim() || !hasCoords} onClick={() => runQuote(promo.trim())}>Apply</button>}</div>
      {promoMessage && <p className={quote?.promoError ? "auth-error" : "demo-hint"}>{promoMessage}</p>}
      {!hasCoords && <p className="auth-error">Your pickup or destination isn't pinned on the map yet. Go back and choose a suggestion, a saved place, or your current location.</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="btn btn-green full confirm-btn" disabled={busy} onClick={confirm}>{busy ? "Booking…" : scheduleMode === "later" ? "Schedule Ride" : "Confirm Booking"} <span>₹{total}</span><ArrowRight size={16} /></button>
      <p className="demo-hint centered">{method.startsWith("Cash") ? "Pay your captain in cash after the ride." : "Online payment is not connected yet: no money is charged online. Settle the fare with your captain."}</p>
    </section></div>
  </div>;
}

function IndianRupeeIcon({ size = 17 }: { size?: number }) { return <span className="rupee-icon" style={{ fontSize: size }}>₹</span>; }

function Safety({ setNotice, navigate }: { setNotice: (s: string) => void; navigate: (p: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState("");
  const sendSos = async () => {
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
    } catch (e) { setNotice(e instanceof Error ? e.message : "Couldn't send SOS. Call 112 directly."); }
    finally { setSending(false); }
  };
  const safetyActions = [
    { icon: Phone, label: "Call Emergency (112)", sub: "For immediate emergencies", action: () => { window.location.href = "tel:112"; } },
    { icon: Headphones, label: "Contact Tulnad Support", sub: "Open a support case", action: () => navigate("/support") },
    { icon: Navigation, label: "Share Live Location", sub: "Not available yet", action: () => setNotice("Live location sharing with trusted contacts isn't available yet. SOS sends your location to the Tulnad safety team.") },
    { icon: Siren, label: "Report a Safety Issue", sub: "Tell us about a concern", action: () => navigate("/support") },
  ];
  return <div className="page safety-page"><CulturalBanner theme="trust-shield" eyebrow="ಸುರಕ್ಷಿತ ಪ್ರಯಾಣ · 24/7 KARAVALI CARE" title="Safety & SOS" subtitle="Your safety comes first, on every coastal road in Tulunad." image={cultureAssets.daivaAradhane.src} imageAlt={cultureAssets.daivaAradhane.title} />
    <div className="safety-layout"><section className="panel sos-panel"><div className="sos-halo"><button className="sos-button" onClick={() => setConfirm(true)}><Phone size={29} /><b>SOS</b><span>Tap for emergency</span></button></div><span className="sos-pulse" /><h3>Emergency SOS</h3><p>Alerts the Tulnad safety team with your location and active ride. In a life-threatening emergency, call 112 first.</p>{sent && <p className="demo-hint">{sent}</p>}</section>
      <section className="panel safety-actions"><h3>Safety shortcuts</h3><p>Help is always within reach.</p>{safetyActions.map(({ icon: Icon, label, sub, action }) => <button key={label} className="safety-action" onClick={action}><span><Icon size={18} /></span><span><b>{label}</b><small>{sub}</small></span><ChevronRight size={16} /></button>)}</section></div>
    <div className="safety-foot"><ShieldCheck size={19} /><span><b>Your Safety, Our Priority</b><small>SOS creates an urgent case for the Tulnad safety team. Tulnad does not contact police or ambulance for you: call 112 for that.</small></span></div>
    {confirm && <div className="modal-backdrop"><div className="confirm-modal"><button className="modal-close" onClick={() => setConfirm(false)}><X size={17} /></button><span className="modal-sos"><Siren size={24} /></span><h2>Send SOS to Tulnad?</h2><p>We'll share your current location and active ride with the Tulnad safety team. For police or ambulance, call 112.</p><label className="fare-note"><span>What's happening? <em>(optional)</em></span><textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label><div><button className="btn btn-soft" onClick={() => setConfirm(false)}>Cancel</button><button className="btn btn-danger" disabled={sending} onClick={sendSos}>{sending ? "Sending…" : "Send SOS"}</button></div></div></div>}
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
            <div><small>Payment</small><b>UPI / Tulnad Demo</b></div>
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

function WalletPage({ wallet, setWallet }: { wallet: number; setWallet: (value: number) => void }) {
  const [showAdd, setShowAdd] = useState(false);
  const [amount, setAmount] = useState("500");
  const [added, setAdded] = useState(false);
  return <div className="page"><CulturalBanner theme="craftsmanship-gold" eyebrow="ಸಂಪತ್ತು · COASTAL CRAFTSMANSHIP & PAY" title="My Wallet" subtitle="Emerald & gold coastal wallet for all your Tulnad journeys." image={cultureAssets.udupiKrishnaTemple.src} imageAlt={cultureAssets.udupiKrishnaTemple.title} />
    <div className="wallet-grid"><section className="wallet-balance"><div className="wallet-balance-top"><span><WalletIcon size={17} /> TULNAD WALLET</span><span className="wallet-brand-mark">T</span></div><small>Available balance</small><h2>₹{wallet.toLocaleString("en-IN")}.00</h2><div className="wallet-card-foot"><span>Ready when you are.</span><button onClick={() => setShowAdd(true)}><Plus size={15} /> Add money</button></div></section><section className="panel wallet-payment"><h3>Payment methods</h3><p>Manage your preferred way to pay</p><div className="saved-payment"><span><Smartphone size={17} /></span><div><b>UPI</b><small>Secure checkout with any UPI app</small></div><span className="default-badge">DEFAULT</span></div><button className="add-method" onClick={() => window.alert("Payment methods are demo-only and cannot be added.")}><Plus size={16} /> Add a payment method</button></section></div>
    <section className="panel transaction-panel"><div className="panel-heading"><div><h3>Recent transactions</h3><p>Your wallet activity</p></div><button className="link-button" onClick={() => window.alert("Showing the latest demo transactions.")}>View all <ArrowRight size={14} /></button></div>{added && <div className="transaction-row"><span className="transaction-icon add"><Plus size={16} /></span><span><b>Wallet top-up</b><small>Today · Demo transaction</small></span><strong className="positive">+ ₹{amount}</strong><span className="transaction-status">Successful</span></div>}<div className="transaction-row"><span className="transaction-icon"><CarFront size={16} /></span><span><b>Ride to Mangaluru Central</b><small>12 Jan · UPI</small></span><strong>− ₹186</strong><span className="transaction-status">Completed</span></div><div className="transaction-row"><span className="transaction-icon add"><Plus size={16} /></span><span><b>Wallet top-up</b><small>09 Jan · UPI</small></span><strong className="positive">+ ₹500</strong><span className="transaction-status">Successful</span></div></section>
    {showAdd && <div className="modal-backdrop"><div className="confirm-modal"><button className="modal-close" onClick={() => setShowAdd(false)}><X size={17} /></button><span className="modal-sos wallet-modal-icon"><WalletIcon size={23} /></span><h2>Add money to wallet</h2><p>Demo wallet only. No payment will be collected.</p><label className="field amount-field"><span>₹</span><input type="number" min="100" max="10000" value={amount} onChange={(e) => setAmount(e.target.value)} /></label><div className="modal-actions"><button className="btn btn-soft" onClick={() => setShowAdd(false)}>Cancel</button><button className="btn btn-green" onClick={() => { const value = Number(amount); if (value < 100 || value > 10000) { window.alert("Enter an amount between ₹100 and ₹10,000."); return; } setWallet(wallet + value); setAdded(true); setShowAdd(false); }}>Add ₹{amount}</button></div></div></div>}
  </div>;
}

function ProfilePage({ profile, memberSince, setProfile, wallet, setNotice }: { profile: UserProfile; memberSince: number; setProfile: (value: UserProfile) => void; wallet: number; setNotice: (s: string) => void }) {
  const [form, setForm] = useState(profile);
  const [editing, setEditing] = useState(false);
  useEffect(() => setForm(profile), [profile]);
  return <div className="page"><CulturalBanner theme="profile-guttu" eyebrow="ನಮ್ಮ ಸದಸ್ಯರು · GUTTU HOSPITALITY" title="My Profile" subtitle="Your personal Tulunad mobility pass and account details." image={cultureAssets.guttuMane.src} imageAlt={cultureAssets.guttuMane.title} />
    <div className="profile-layout"><section className="panel profile-card"><div className="profile-cover" style={{ backgroundImage: `linear-gradient(120deg, rgba(7,59,58,.75), rgba(7,155,121,.55)), url(${cultureAssets.guttuMane.src})` }} /><div className="profile-avatar">{profile.name.charAt(0).toUpperCase()}</div><h2>{profile.name}</h2><p>Member since {memberSince} · Tulunad</p><span className="member-tag"><ShieldCheck size={13} /> Verified customer</span><div className="profile-stats"><div><b>12</b><small>Rides</small></div><div><b>4.8</b><small>Rating</small></div><div><b>₹{wallet}</b><small>Wallet</small></div></div></section>
      <section className="panel profile-details"><div className="panel-heading"><div><h3>Personal information</h3><p>Your account details</p></div><button className="link-button" onClick={() => setEditing(!editing)}>{editing ? "Cancel" : "Edit profile"}</button></div><div className="profile-fields">{[["name", "Full name", UserRound], ["mobile", "Mobile number", Phone], ["email", "Email address", Mail]].map(([key, label, Icon]) => { const FieldIcon = Icon as typeof UserRound; return <label className="profile-field" key={key as string}><span>{label as string}</span><div><FieldIcon size={16} /><input disabled={!editing} value={form[key as keyof UserProfile]} onChange={(e) => setForm({ ...form, [key as keyof UserProfile]: e.target.value })} /></div></label>; })}</div>{editing && <button className="btn btn-green" onClick={() => { setProfile(form); setEditing(false); }}>Save changes <Check size={15} /></button>}<button className="password-setting" onClick={() => setNotice("Password updates are unavailable in demo mode.")}><LockKeyhole size={16} /><span><b>Change password</b><small>Update your account password</small></span><ChevronRight size={16} /></button></section></div>
  </div>;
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
  const [settings, setSettings] = useState({ ride: true, offers: false, location: true, safety: true });
  const toggle = (key: keyof typeof settings) => setSettings({ ...settings, [key]: !settings[key] });
  const rows: { key: keyof typeof settings; title: string; sub: string; icon: typeof Bell }[] = [
    { key: "ride", title: "Ride updates", sub: "Notifications about your active rides", icon: Bell },
    { key: "offers", title: "Offers & promotions", sub: "Get updates about Tulnad offers", icon: Gift },
    { key: "location", title: "Location access", sub: "Used to improve pickup accuracy", icon: MapPin },
    { key: "safety", title: "Safety notifications", sub: "Important alerts for your account", icon: ShieldCheck },
  ];
  return <div className="page"><CulturalBanner theme="coastal-road" eyebrow="ನಿಮ್ಮ ಆದ್ಯತೆಗಳು · MAKE TULNAD YOURS" title="Settings" subtitle="Manage your coastal ride preferences, privacy, and safety alerts." image={cultureAssets.coconutGroves.src} imageAlt={cultureAssets.coconutGroves.title} />
    <div className="settings-layout"><section className="panel settings-panel"><div className="panel-heading"><div><h3>Preferences</h3><p>Choose what works for you</p></div><Settings size={19} className="muted-icon" /></div>{rows.map(({ key, title, sub, icon: Icon }) => <div className="setting-row" key={key}><span className="setting-icon"><Icon size={17} /></span><span><b>{title}</b><small>{sub}</small></span><button className={`switch ${settings[key] ? "on" : ""}`} role="switch" aria-checked={settings[key]} onClick={() => toggle(key)}><i /></button></div>)}</section>
      <section className="panel settings-panel"><div className="panel-heading"><div><h3>Privacy & safety</h3><p>Your account, protected</p></div><Shield size={19} className="muted-icon" /></div><button className="settings-link" onClick={() => setNotice("Privacy options are ready for production setup.")}><LockKeyhole size={17} /><span><b>Privacy settings</b><small>Manage your data and visibility</small></span><ChevronRight size={16} /></button><button className="settings-link" onClick={() => setNotice("Emergency contacts can be added in production.")}><UserRound size={17} /><span><b>Emergency contacts</b><small>People we can reach in an emergency</small></span><ChevronRight size={16} /></button><button className="settings-link logout" onClick={onLogout}><LogOut size={17} /><span><b>Log out</b><small>Sign out of this device</small></span><ChevronRight size={16} /></button></section></div>
  </div>;
}

export default App;
