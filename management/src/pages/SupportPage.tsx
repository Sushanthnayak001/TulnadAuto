import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, LifeBuoy, MapPin, MessageSquare, Siren, StickyNote } from "lucide-react";
import { errorText, get, post, qs } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useAutoRefresh } from "../hooks/useLive";
import { go } from "../hooks/useRoute";
import { ago, dt, inr, label } from "../services/format";
import { Badge, Card, Empty, ErrorBox, Field, KV, Loading, PageHead } from "../components/ui";
import { RideDrawer } from "../components/RideDrawer";

export function SupportPage({ query }: { query: URLSearchParams }) {
  const [status, setStatus] = useState(query.get("status") || "OPEN_ANY");
  const [category, setCategory] = useState(query.get("category") || "");
  const [priority, setPriority] = useState("");
  const [assigned, setAssigned] = useState("");
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { get(`/support/cases${qs({ status, category, priority, assigned })}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [status, category, priority, assigned]);
  useEffect(load, [load]);
  useAutoRefresh(load, ["ops.case"], 30_000);
  return (
    <div className="page">
      <PageHead eyebrow="CUSTOMER & CAPTAIN SUPPORT" title="Support & SOS" />
      <div className="filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="OPEN_ANY">All open</option><option value="">All</option>{d?.statuses.map((s: string) => <option key={s} value={s}>{label(s)} {d.counts[s] ? `(${d.counts[s]})` : ""}</option>)}</select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{d?.categories.map((s: string) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority"><option value="">Any priority</option>{d?.priorities.map((s: string) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <select value={assigned} onChange={(e) => setAssigned(e.target.value)} aria-label="Assignment"><option value="">Anyone</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option></select>
      </div>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!d ? <Loading /> : d.cases.length === 0 ? <Empty text="No cases match." icon={<LifeBuoy size={22} />} /> : (
        <div className="card table-card"><div className="table-wrap"><table>
          <thead><tr><th>Case</th><th>Subject</th><th>From</th><th>Booking</th><th>Priority</th><th>Assigned</th><th>Status</th><th>Updated</th></tr></thead>
          <tbody>{d.cases.map((c: any) => (
            <tr key={c.id} className={`clickable ${c.category === "SOS" && ["OPEN", "IN_PROGRESS", "ESCALATED"].includes(c.status) ? "row-alert" : ""}`} onClick={() => go(`/support/${c.id}`)}>
              <td><b>{c.code}</b><small className="muted block">{label(c.category)}</small></td><td>{c.subject}</td><td>{c.requester}<small className="muted block">{c.role}</small></td>
              <td>{c.bookingCode || "—"}</td><td><Badge value={c.priority} /></td><td>{c.assignedTo || <span className="muted">Unassigned</span>}</td><td><Badge value={c.status} /></td><td>{ago(c.updatedAt)}</td>
            </tr>
          ))}</tbody>
        </table></div></div>
      )}
    </div>
  );
}

export function CaseDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  const [reply, setReply] = useState("");
  const [resolution, setResolution] = useState("");
  const [refund, setRefund] = useState({ amount: "", reason: "" });
  const [ride, setRide] = useState<string | null>(null);
  const load = useCallback(() => { get(`/support/cases/${id}`).then((x) => { setD(x); setResolution(x.case.resolution || ""); setError(""); }).catch((e) => setError(errorText(e))); }, [id]);
  useEffect(load, [load]);
  const update = async (body: any, ok: string) => { try { await post(`/support/cases/${id}/update`, body); setMsg(ok); setNote(""); setReply(""); load(); } catch (e) { setMsg(errorText(e)); } };
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  const c = d.case;
  const manage = can("support.manage");
  return (
    <div className="page">
      <button className="link back" onClick={() => go("/support")}><ArrowLeft size={14} /> All cases</button>
      <section className="profile">
        <span className={`avatar ${c.category === "SOS" ? "sos" : ""}`}>{c.category === "SOS" ? <Siren size={22} /> : <LifeBuoy size={22} />}</span>
        <div><h1>{c.code} · {c.subject} <Badge value={c.status} /> <Badge value={c.priority} /></h1><p>{label(c.category)} · opened {dt(c.createdAt)} by {d.requester?.name} ({c.role})</p></div>
      </section>
      {msg && <p className="notice">{msg}</p>}
      <div className="grid2">
        <Card title="Details">
          <p className="case-msg">{c.message}</p>
          {d.requester && <><KV k={c.role === "customer" ? "Customer" : "Captain"} v={<button className="link" onClick={() => go(`/${c.role === "customer" ? "customers" : "captains"}/${d.requester.id}`)}>{d.requester.name}</button>} /><KV k="Phone" v={d.requester.phone} /><KV k="Email" v={d.requester.email} /><KV k="Account" v={<Badge value={d.requester.status} />} /></>}
          {d.booking && <KV k="Booking" v={<button className="link" onClick={() => setRide(d.booking.id)}>{d.booking.code} · {inr(d.booking.fare)} · {label(d.booking.status)}</button>} />}
          {d.sos && <div className="sos-box"><Siren size={16} /> SOS at {dt(d.sos.at)}{d.sos.lat != null && <> · <a href={`https://www.google.com/maps?q=${d.sos.lat},${d.sos.lng}`} target="_blank" rel="noreferrer"><MapPin size={12} /> {d.sos.lat.toFixed(5)}, {d.sos.lng.toFixed(5)}</a></>}<small className="block">Status: {label(d.sos.status)}. Emergency services are not contacted automatically; call 112 if there's danger.</small></div>}
          <p className="muted small">Attachments aren't supported yet.</p>
        </Card>
        <Card title="Manage case">
          {!manage ? <p className="muted">Your role can view cases but not change them.</p> : <>
            <div className="grid2">
              <Field label="Status"><select value={c.status} onChange={(e) => update({ status: e.target.value, resolution: resolution || undefined }, "Status updated.")}>{["OPEN", "IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></Field>
              <Field label="Priority"><select value={c.priority} onChange={(e) => update({ priority: e.target.value }, "Priority updated.")}>{["LOW", "NORMAL", "HIGH", "URGENT"].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></Field>
              <Field label="Assigned agent"><select value={c.assignedAdminId || ""} onChange={(e) => update({ assignedAdminId: e.target.value || null }, "Assignment updated.")}><option value="">Unassigned</option>{d.assignable.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
              <div className="field"><span>Escalate</span><button className="btn btn-ghost" disabled={c.status === "ESCALATED"} onClick={() => update({ status: "ESCALATED", priority: c.priority === "URGENT" ? undefined : "HIGH" }, "Case escalated.")}>Escalate</button></div>
            </div>
            <Field label="Resolution details (required to resolve / close)"><textarea rows={2} value={resolution} onChange={(e) => setResolution(e.target.value)} /></Field>
            <button className="btn btn-ghost sm" onClick={() => update({ resolution }, "Resolution saved.")} disabled={!resolution.trim()}>Save resolution</button>
          </>}
        </Card>
      </div>
      <div className="grid2">
        <Card title="Activity">
          <ol className="timeline">{d.events.map((e: any, i: number) => (
            <li key={i} className={e.kind === "NOTE" ? "internal" : e.kind === "REPLY" ? "reply" : ""}>
              <b>{e.kind === "NOTE" ? <><StickyNote size={12} /> Internal note</> : e.kind === "REPLY" ? <><MessageSquare size={12} /> Reply to {c.role}</> : label(e.kind)}</b>
              {e.body && <p>{e.body}</p>}
              <small>{dt(e.at)} · {e.actor}</small>
            </li>
          ))}</ol>
        </Card>
        {manage && (
          <Card title="Respond">
            <Field label={`Reply to the ${c.role} (they're notified)`}><textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
            <button className="btn btn-primary sm" disabled={!reply.trim()} onClick={() => update({ reply }, "Reply sent.")}>Send reply</button>
            <Field label="Internal note (staff only)"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <button className="btn btn-ghost sm" disabled={!note.trim()} onClick={() => update({ note }, "Note added.")}>Add note</button>
            {d.booking?.status === "RIDE_COMPLETED" && c.role === "customer" && <>
              <h3>Refund request</h3>
              {d.refunds.map((r: any) => <p key={r.id} className="small">{inr(r.amount)} · {r.reason} · <Badge value={r.status} /></p>)}
              <div className="inline"><input type="number" placeholder="₹" value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} /><input placeholder="Reason" value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} />
                <button className="btn btn-ghost sm" disabled={!refund.amount || !refund.reason} onClick={async () => { try { await post(`/support/cases/${id}/refund`, { amount: Number(refund.amount), reason: refund.reason }); setMsg("Refund sent to Finance for approval."); setRefund({ amount: "", reason: "" }); load(); } catch (e) { setMsg(errorText(e)); } }}>Request</button></div>
              <small className="muted">Finance approves refunds. No payment gateway is connected, so the money is sent outside the app.</small>
            </>}
          </Card>
        )}
      </div>
      {ride && <RideDrawer id={ride} onClose={() => setRide(null)} />}
    </div>
  );
}
