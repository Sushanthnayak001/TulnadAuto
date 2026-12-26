import { useEffect, useMemo, useState } from "react";
import { Clock3, IndianRupee, MapPinned, Power, Radar, ShieldCheck, Star, TrendingUp, Trophy, Wallet } from "lucide-react";
import { useCaptain } from "../context/CaptainContext";
import { CaptainMap, type MapPhase, type RouteInfo } from "../components/CaptainMap";
import { ActiveRidePanel, CompletedPanel, OpenRequestsList, RequestPreviewPanel, RideRequestPanel, fmtMin } from "../components/RidePanels";
import { OnlineToggle } from "../layouts/AppLayout";
import { api } from "../services/api";
import type { Dashboard, OpenRequest, StopPoint } from "../types";

export function DashboardPage() {
  const { captain, presence, gps, offers, activeRide, completedRide, dismissCompleted, statsVersion, openRequests, radiusKm } = useCaptain();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stats, setStats] = useState<Dashboard | null>(null);
  const [route, setRoute] = useState<RouteInfo | null>(null);
  useEffect(() => { api.dashboard().then(setStats).catch(() => undefined); }, [statsVersion, presence?.online]);

  const offer = !activeRide ? offers[0] : undefined;
  const online = Boolean(presence?.online);
  // The board entry the captain is inspecting (cleared if it's taken or cancelled meanwhile).
  const selected: OpenRequest | undefined = !activeRide && !offer && selectedId ? openRequests.find((r) => r.bookingId === selectedId) : undefined;
  useEffect(() => { if (selectedId && !selected && (activeRide || offer || !openRequests.some((r) => r.bookingId === selectedId))) setSelectedId(null); }, [selectedId, selected, activeRide, offer, openRequests]);
  // Stable position object: only changes when the coordinates do (prevents map effect loops).
  const liveLat = gps.fix?.lat ?? presence?.location?.lat ?? null;
  const liveLng = gps.fix?.lng ?? presence?.location?.lng ?? null;
  const live = useMemo(() => (liveLat !== null && liveLng !== null ? { lat: liveLat, lng: liveLng } : null), [liveLat, liveLng]);

  let phase: MapPhase = "idle";
  let pickup = undefined;
  let destination = undefined;
  let stops: StopPoint[] = [];
  if (activeRide) {
    phase = activeRide.status === "RIDE_STARTED" ? "to-destination" : activeRide.status === "ARRIVED_AT_PICKUP" || activeRide.status === "CUSTOMER_VERIFIED" ? "at-pickup" : "to-pickup";
    pickup = activeRide.pickup;
    destination = activeRide.destination;
    stops = activeRide.stopPoints || (activeRide.stops || []).map((address) => ({ address, lat: null, lng: null }));
  } else if (offer || selected) {
    const preview = (offer || selected)!;
    phase = "offer";
    pickup = preview.pickup;
    destination = preview.destination;
    stops = preview.stopPoints || preview.stops.map((address) => ({ address, lat: null, lng: null }));
  }

  return (
    <div className="dash">
      <section className="dash-map">
        <CaptainMap captain={live} accuracy={gps.fix?.accuracy} pickup={pickup} destination={destination} stops={stops} phase={phase} onRouteInfo={setRoute} />
        {!activeRide && !offer && !selected && (
          <div className={`dash-idle ${online ? "on" : ""}`}>
            {online ? (
              <>
                <span className="dash-radar"><Radar size={20} /></span>
                <div><b>You're online, looking for rides near you</b><small>{captain?.vehicle?.category} requests within your area will appear here instantly.</small></div>
              </>
            ) : (
              <>
                <span className="dash-radar off"><Power size={20} /></span>
                <div><b>You're offline</b><small>Go online to share your live location and receive nearby {captain?.vehicle?.category.replace("Tulnad ", "")} ride requests.</small></div>
                <OnlineToggle />
              </>
            )}
          </div>
        )}
        {stats && (activeRide || offer || selected || completedRide) && (
        <div className="dash-strip">
          <Mini icon={IndianRupee} label="Today" value={`₹${stats.todayEarnings}`} />
          <Mini icon={MapPinned} label="Rides today" value={stats.todayRides} />
          <Mini icon={Star} label="Rating" value={stats.rating ?? "New"} />
        </div>
      )}
        <p className="dash-disclosure"><ShieldCheck size={12} /> Your location is shared with Tulnad only while you're online or on a ride. Keep this tab open: browsers pause GPS in background tabs.</p>
      </section>

      <aside className="dash-side">
        {completedRide && <CompletedPanel ride={completedRide} onClose={dismissCompleted} />}
        {!completedRide && activeRide && <ActiveRidePanel ride={activeRide} route={route} />}
        {!completedRide && !activeRide && offer && <RideRequestPanel key={offer.id} offer={offer} route={route} />}
        {!completedRide && !activeRide && !offer && selected && <RequestPreviewPanel key={selected.bookingId} req={selected} route={route} onBack={() => setSelectedId(null)} />}
        {!completedRide && !activeRide && !offer && !selected && online && <OpenRequestsList requests={openRequests} radiusKm={radiusKm} onSelect={(r) => setSelectedId(r.bookingId)} />}
        {!completedRide && !activeRide && !offer && !selected && <StatsPanel stats={stats} />}
      </aside>

    </div>
  );
}

function Mini({ icon: Icon, label, value }: { icon: typeof Star; label: string; value: string | number }) {
  return <div className="mini"><Icon size={15} /><span>{label}</span><b>{value}</b></div>;
}

function StatsPanel({ stats }: { stats: Dashboard | null }) {
  if (!stats) return <section className="stats loading">Loading your stats…</section>;
  const s = stats;
  return (
    <section className="stats">
      <div className="stats-hero">
        <small>Today's earnings</small>
        <strong>₹{s.todayEarnings}</strong>
        <span>{s.todayRides} ride{s.todayRides === 1 ? "" : "s"} · {fmtMin(s.onlineMinutesToday)} online</span>
      </div>
      <div className="stats-grid">
        <Stat icon={MapPinned} label="Completed today" value={s.todayRides} />
        <Stat icon={TrendingUp} label="Total rides" value={s.totalRides} />
        <Stat icon={Star} label="Customer rating" value={s.rating ? `${s.rating} ★` : "New"} sub={s.ratingCount ? `${s.ratingCount} ratings` : "No ratings yet"} />
        <Stat icon={Clock3} label="Online today" value={fmtMin(s.onlineMinutesToday)} />
        <Stat icon={IndianRupee} label="This week" value={`₹${s.weeklyEarnings}`} />
        <Stat icon={Wallet} label="Pending payments" value={`₹${s.wallet.pending}`} sub={s.wallet.owedToTulnad ? `Cash commission due ₹${s.wallet.owedToTulnad}` : "Settled weekly"} />
      </div>
      <div className="incentives">
        <h3><Trophy size={15} /> Incentives</h3>
        {s.incentives.map((i) => (
          <div key={i.id} className={`incentive ${i.achieved ? "won" : ""}`}>
            <div><b>{i.title} · ₹{i.bonus}</b><small>{i.description}</small></div>
            <div className="bar"><i style={{ width: `${Math.min(100, (i.count / i.target) * 100)}%` }} /></div>
            <small>{i.achieved ? "Unlocked! Added to your wallet." : `${i.count} / ${i.target} rides`}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

function Stat({ icon: Icon, label, value, sub }: { icon: typeof Star; label: string; value: string | number; sub?: string }) {
  return (
    <div className="stat">
      <span><Icon size={15} /></span>
      <small>{label}</small>
      <b>{value}</b>
      {sub && <em>{sub}</em>}
    </div>
  );
}
