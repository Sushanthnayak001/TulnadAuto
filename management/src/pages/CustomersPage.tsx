import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Ban, RotateCcw, Search } from "lucide-react";
import { errorText, get, post, qs } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { go } from "../hooks/useRoute";
import { dateOnly, dt, inr, label, num, short } from "../services/format";
import { Badge, Card, Empty, ErrorBox, Field, KV, Loading, Modal, PageHead, Stat } from "../components/ui";
import { RideDrawer } from "../components/RideDrawer";

export function CustomersPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { get(`/customers${qs({ q, status })}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [q, status]);
  useEffect(() => { const t = window.setTimeout(load, 250); return () => window.clearTimeout(t); }, [load]);
  return (
    <div className="page">
      <PageHead eyebrow="CUSTOMERS" title="Customer management" />
      <div className="filters">
        <label className="search"><Search size={15} /><input placeholder="Name, email or mobile" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All accounts</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></select>
      </div>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!d ? <Loading /> : d.customers.length === 0 ? <Empty text="No customers match." /> : (
        <div className="card table-card"><div className="table-wrap"><table>
          <thead><tr><th>Customer</th><th>Mobile</th><th>Email</th><th>Registered</th><th>Rides</th><th>Completed</th><th>Cancelled</th><th>Spent</th><th>Status</th></tr></thead>
          <tbody>{d.customers.map((c: any) => (
            <tr key={c.id} className="clickable" onClick={() => go(`/customers/${c.id}`)}>
              <td><span className="person"><i>{c.name[0]}</i><b>{c.name}</b></span></td><td>{c.phone}</td><td>{c.email}</td><td>{dateOnly(c.createdAt)}</td>
              <td>{num(c.totalRides)}</td><td>{num(c.completedRides)}</td><td>{num(c.cancelledRides)}</td><td>{inr(c.spent)}</td><td><Badge value={c.status} /></td>
            </tr>
          ))}</tbody>
        </table></div></div>
      )}
      <p className="muted small">Customer wallets are still a device-local demo in the Customer app, so no wallet balance is shown here.</p>
    </div>
  );
}

export function CustomerDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const [ride, setRide] = useState<string | null>(null);
  const load = useCallback(() => { get(`/customers/${id}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [id]);
  useEffect(load, [load]);
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  const c = d.customer;
  const completed = d.rides.filter((r: any) => r.status === "RIDE_COMPLETED").length;
  return (
    <div className="page">
      <button className="link back" onClick={() => go("/customers")}><ArrowLeft size={14} /> All customers</button>
      <section className="profile">
        <span className="avatar">{c.name[0]}</span>
        <div><h1>{c.name} <Badge value={c.status} /></h1><p>{c.phone} · {c.email}{c.masked && " (masked for your role)"}</p>{c.statusReason && <p className="muted">Reason: {c.statusReason}</p>}</div>
        <div className="profile-actions">
          {can("customers.manage") && c.status === "ACTIVE" && <button className="btn btn-danger" onClick={() => setModal("SUSPENDED")}><Ban size={15} /> Suspend</button>}
          {can("customers.manage") && c.status === "SUSPENDED" && <button className="btn btn-primary" onClick={() => setModal("ACTIVE")}><RotateCcw size={15} /> Reactivate</button>}
        </div>
      </section>
      {msg && <p className="notice">{msg}</p>}
      <div className="stats-grid">
        <Stat label="Total rides" value={d.rides.length} sub={`${completed} completed`} />
        <Stat label="Spent" value={inr(d.payments.reduce((s: number, p: any) => s + (p.payable || 0), 0))} />
        <Stat label="Support cases" value={d.cases.length} />
        <Stat label="Member since" value={dateOnly(c.createdAt)} sub={`${c.savedPlaces} saved places · ${d.activity.activeSessions} active sessions`} />
      </div>
      <div className="grid2">
        <Card title="Ride history">{d.rides.length === 0 ? <Empty text="No rides" /> : <ul className="list">{d.rides.map((b: any) => <li key={b.id}><button onClick={() => setRide(b.id)}><span><b>{b.code}</b> · {short(b.pickup.address)} → {short(b.destination.address)}<small>{dt(b.createdAt)} · {b.vehicle} · {inr(b.fare)}</small></span><Badge value={b.status} /></button></li>)}</ul>}</Card>
        <Card title="Payment history">{d.payments.length === 0 ? <Empty text="No payments" /> : (
          <div className="table-wrap"><table><thead><tr><th>Booking</th><th>Date</th><th>Method</th><th>Fare</th><th>Promo</th><th>Paid</th><th>Status</th></tr></thead>
            <tbody>{d.payments.map((p: any) => <tr key={p.code + p.kind}><td>{p.code}</td><td>{dateOnly(p.at)}</td><td>{p.method}</td><td>{inr(p.fare)}</td><td>{p.discount ? `−${inr(p.discount)}` : "—"}</td><td>{inr(p.payable)}{p.kind !== "RIDE" && <small className="muted block">cancellation fee</small>}</td><td>{label(p.status)}</td></tr>)}</tbody></table></div>
        )}<p className="muted small">Online payments are in demo mode; no gateway is connected.</p></Card>
        <Card title="Support cases & complaints">{d.cases.length === 0 ? <Empty text="No cases" /> : d.cases.map((x: any) => <button key={x.id} className="chip" onClick={() => go(`/support/${x.id}`)}>{x.code} · {x.subject} <Badge value={x.status} /></button>)}</Card>
        <Card title="Account activity">
          <KV k="Last booking" v={dt(d.activity.lastBookingAt)} />
          <KV k="Active sessions" v={d.activity.activeSessions} />
          <KV k="Promotions used" v={d.promotions.length ? d.promotions.map((p: any) => `${p.code} (${label(p.status)})`).join(", ") : "None"} />
        </Card>
      </div>
      {modal && (
        <Modal title={modal === "SUSPENDED" ? `Suspend ${c.name}?` : `Reactivate ${c.name}?`} onClose={() => setModal(null)}>
          <p className="muted">{modal === "SUSPENDED" ? "They'll be signed out everywhere, any open booking is cancelled, and they can't log in until reactivated." : "They'll be able to log in and book again."}</p>
          {modal === "SUSPENDED" && <Field label="Reason (kept on the account)"><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
          <div className="modal-row"><button className="btn btn-ghost" onClick={() => setModal(null)}>Cancel</button>
            <button className={`btn ${modal === "SUSPENDED" ? "btn-danger" : "btn-primary"}`} onClick={async () => { try { await post(`/customers/${c.id}/status`, { status: modal, reason }); setMsg(modal === "SUSPENDED" ? "Account suspended." : "Account reactivated."); setModal(null); load(); } catch (e) { setMsg(errorText(e)); setModal(null); } }}>{modal === "SUSPENDED" ? "Suspend" : "Reactivate"}</button></div>
        </Modal>
      )}
      {ride && <RideDrawer id={ride} onClose={() => setRide(null)} />}
    </div>
  );
}
