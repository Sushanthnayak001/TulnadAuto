import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { errorText, get, qs } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useAutoRefresh } from "../hooks/useLive";
import { RIDE_STATUSES, dt, inr, label, short } from "../services/format";
import { Badge, Empty, ErrorBox, Loading, PageHead, RangePicker, type Range } from "../components/ui";
import { RideDrawer } from "../components/RideDrawer";

export function RidesPage({ initialStatus = "" }: { initialStatus?: string }) {
  const { me } = useAuth();
  const [status, setStatus] = useState(initialStatus);
  const [vehicle, setVehicle] = useState("");
  const [q, setQ] = useState("");
  const [range, setRange] = useState<Range>({ range: "30d" });
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => {
    const r = range.range === "custom" ? { range: "custom", from: range.from, to: range.to } : { range: range.range };
    get(`/rides${qs({ status, vehicle, q, ...r })}`).then((x) => { setRows(x.rides); setError(""); }).catch((e) => setError(errorText(e)));
  }, [status, vehicle, q, range]);
  useEffect(() => { const t = window.setTimeout(load, 250); return () => window.clearTimeout(t); }, [load]);
  useAutoRefresh(load, ["ops.booking"], 30_000);
  return (
    <div className="page">
      <PageHead eyebrow="ALL BOOKINGS" title="Rides"><RangePicker value={range} onChange={setRange} /></PageHead>
      <div className="filters">
        <label className="search"><Search size={15} /><input placeholder="Booking code or address" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option><option value="ACTIVE">Active (any)</option>{RIDE_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <select value={vehicle} onChange={(e) => setVehicle(e.target.value)} aria-label="Vehicle"><option value="">All vehicles</option>{me?.vehicleCategories.map((c) => <option key={c.key} value={c.key}>{c.key}</option>)}</select>
      </div>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!rows ? <Loading /> : rows.length === 0 ? <Empty text="No rides match these filters." /> : (
        <div className="card table-card"><div className="table-wrap"><table>
          <thead><tr><th>Booking</th><th>Created</th><th>Route</th><th>Vehicle</th><th>Customer</th><th>Captain</th><th>Fare</th><th>Status</th></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id} className="clickable" onClick={() => setOpen(b.id)}>
              <td><b>{b.code}</b></td><td>{dt(b.createdAt)}</td><td>{short(b.pickup.address)} → {short(b.destination.address)}</td><td>{b.vehicle}</td>
              <td>{b.customer?.name}</td><td>{b.captain?.name || <span className="muted">—</span>}</td><td>{inr(b.fare)}{b.discount ? <small className="muted block">paid {inr(b.payable)}</small> : null}</td><td><Badge value={b.status} /></td>
            </tr>
          ))}</tbody>
        </table></div></div>
      )}
      {open && <RideDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
