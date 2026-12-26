import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, BadgeCheck, Car, Clock3, IndianRupee, Radio, Star, TrendingUp, UserPlus, Users } from "lucide-react";
import { errorText, get } from "../services/api";
import { useAutoRefresh } from "../hooks/useLive";
import { go } from "../hooks/useRoute";
import { ago, inr, label, num, short } from "../services/format";
import { Badge, Card, Empty, ErrorBox, Loading, PageHead, RangePicker, Stat, rangeQuery, type Range } from "../components/ui";
import { BarChart, Donut, LineChart } from "../components/Charts";
import { RideDrawer } from "../components/RideDrawer";

const DIST_COLORS: Record<string, string> = { RIDE_COMPLETED: "#079B79", CANCELLED: "#DC3030", REQUEST_RECEIVED: "#F4B942", RIDE_STARTED: "#32C6A6", ACCEPTED: "#2563EB", ARRIVING_AT_PICKUP: "#60A5FA", ARRIVED_AT_PICKUP: "#073B3A", CUSTOMER_VERIFIED: "#0E7490", SCHEDULED: "#94A3B8" };

export function DashboardPage() {
  const [range, setRange] = useState<Range>({ range: "7d" });
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const [ride, setRide] = useState<string | null>(null);
  const load = useCallback(() => { get(`/dashboard?${rangeQuery(range)}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [range]);
  useEffect(load, [load]);
  useAutoRefresh(load, ["ops.booking", "ops.presence", "ops.case"], 30_000);
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  const t = d.totals, p = d.period;
  return (
    <div className="page">
      <PageHead eyebrow="ನಮ್ಮ ತುಳುನಾಡು · PLATFORM OVERVIEW" title="Dashboard"><RangePicker value={range} onChange={setRange} /></PageHead>
      {error && <ErrorBox text={error} onRetry={load} />}
      {d.alerts.length > 0 && (
        <div className="alerts">{d.alerts.map((a: any, i: number) => <button key={i} className={`alert ${a.level}`} onClick={() => go(a.link)}><AlertTriangle size={15} />{a.text}</button>)}</div>
      )}
      <div className="stats-grid">
        <Stat icon={<Users size={16} />} label="Registered customers" value={num(t.customers)} />
        <Stat icon={<Car size={16} />} label="Registered captains" value={num(t.captains)} sub={`${num(t.approvedCaptains)} approved · ${num(t.pendingApprovals)} pending`} />
        <Stat icon={<Radio size={16} />} label="Captains online" value={num(t.onlineCaptains)} sub={`${num(t.offlineCaptains)} approved captains offline`} tone="teal" />
        <Stat icon={<Activity size={16} />} label="Active rides" value={num(t.activeRides)} sub={`${num(t.pendingRequests)} requests searching · ${num(t.scheduled)} scheduled`} tone="teal" />
        <Stat icon={<Clock3 size={16} />} label="Bookings" value={`${num(t.bookingsToday)} today`} sub={`${num(t.bookingsWeek)} this week · ${num(t.bookingsMonth)} this month`} />
        <Stat icon={<Star size={16} />} label="Average ride rating" value={t.avgRideRating ? `${t.avgRideRating} ★` : "No ratings"} sub={`Captains avg ${t.avgCaptainRating ?? "—"} · customer ratings not collected`} />
      </div>
      <h3 className="section-title">Selected period · {label(d.range.key === "7d" ? "last_7_days" : d.range.key === "30d" ? "last_30_days" : d.range.key)}</h3>
      <div className="stats-grid">
        <Stat label="Bookings" value={num(p.bookings)} sub={`${num(p.completed)} completed · ${num(p.cancelled)} cancelled`} />
        <Stat icon={<IndianRupee size={16} />} label="Gross ride revenue" value={inr(p.grossRevenue)} sub={`Customers paid ${inr(p.customerPayments)} (after ${inr(p.discounts)} promos)`} />
        <Stat icon={<TrendingUp size={16} />} label="Platform revenue" value={inr(p.platformRevenue)} sub={`Commission ${inr(p.commission)} + fees ${inr(p.platformFees)} − promos`} tone="green" />
        <Stat icon={<BadgeCheck size={16} />} label="Captain earnings" value={inr(p.captainEarnings)} sub="Net of commission and platform fee" />
      </div>
      <div className="grid2">
        <Card title="Booking trends"><LineChart data={d.series} series={[{ key: "bookings", label: "Bookings", color: "#073B3A" }, { key: "completed", label: "Completed", color: "#079B79" }]} /></Card>
        <Card title="Revenue"><BarChart data={d.series} series={[{ key: "revenue", label: "Gross", color: "#32C6A6", money: true }, { key: "platformRevenue", label: "Platform", color: "#073B3A", money: true }]} /></Card>
        <Card title="Customer & captain growth"><LineChart data={d.series} series={[{ key: "newCustomers", label: "New customers", color: "#2563EB" }, { key: "newCaptains", label: "New captains", color: "#F4B942" }]} /></Card>
        <Card title="Ride status distribution"><Donut items={d.statusDistribution.map((s: any) => ({ label: label(s.status), value: s.count, color: DIST_COLORS[s.status] || "#94A3B8" }))} /></Card>
      </div>
      <div className="grid3">
        <Card title="Recent bookings" actions={<button className="link" onClick={() => go("/rides")}>All rides</button>}>
          {d.recentBookings.length === 0 ? <Empty text="No bookings yet" /> : <ul className="list">{d.recentBookings.map((b: any) => (
            <li key={b.id}><button onClick={() => setRide(b.id)}><span><b>{b.code}</b> · {short(b.pickup.address)} → {short(b.destination.address)}<small>{b.customer?.name} · {b.vehicle} · {ago(b.createdAt)}</small></span><Badge value={b.status} /></button></li>
          ))}</ul>}
        </Card>
        <Card title="Pending captain approvals" actions={<button className="link" onClick={() => go("/captains?status=PENDING_VERIFICATION")}>Review</button>}>
          {d.pendingApprovals.length === 0 ? <Empty text="Nothing waiting" /> : <ul className="list">{d.pendingApprovals.map((c: any) => (
            <li key={c.id}><button onClick={() => go(`/captains/${c.id}`)}><span><b>{c.name}</b><small>{c.vehicle?.category} · {c.city} · submitted {ago(c.submittedAt)}</small></span><Badge value={c.status} /></button></li>
          ))}</ul>}
        </Card>
        <Card title="New registrations">
          <ul className="list">
            {d.recentCustomers.map((u: any) => <li key={u.id}><button onClick={() => go(`/customers/${u.id}`)}><span><UserPlus size={13} /> <b>{u.name}</b><small>Customer · {ago(u.createdAt)}</small></span></button></li>)}
            {d.recentCaptains.map((c: any) => <li key={c.id}><button onClick={() => go(`/captains/${c.id}`)}><span><Car size={13} /> <b>{c.name}</b><small>Captain · {c.vehicle?.category || "no vehicle yet"} · {ago(c.createdAt)}</small></span><Badge value={c.status} /></button></li>)}
            {!d.recentCustomers.length && !d.recentCaptains.length && <Empty text="No registrations yet" />}
          </ul>
        </Card>
      </div>
      {ride && <RideDrawer id={ride} onClose={() => setRide(null)} />}
    </div>
  );
}
