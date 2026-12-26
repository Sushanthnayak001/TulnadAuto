import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Ban, CheckCircle2, FileText, MapPin, Pencil, RotateCcw, Search, ShieldCheck, Star, XCircle } from "lucide-react";
import { errorText, get, patch, post, qs } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useAutoRefresh, useLiveEvent } from "../hooks/useLive";
import { go } from "../hooks/useRoute";
import { ago, dateOnly, dt, inr, label, num, short } from "../services/format";
import { Badge, Card, Empty, ErrorBox, Field, KV, Loading, Modal, PageHead, Stat } from "../components/ui";
import { OpsMap } from "../components/OpsMap";
import { RideDrawer } from "../components/RideDrawer";

const STATUSES = ["", "PENDING_VERIFICATION", "ACTIVE", "APPROVED", "REJECTED", "SUSPENDED", "DRAFT"];

export function CaptainsPage({ query }: { query: URLSearchParams }) {
  const { me } = useAuth();
  const [status, setStatus] = useState(query.get("status") || "");
  const [vehicle, setVehicle] = useState("");
  const [online, setOnline] = useState("");
  const [q, setQ] = useState("");
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { get(`/captains${qs({ status, vehicle, online, q })}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [status, vehicle, online, q]);
  useEffect(() => { const t = window.setTimeout(load, 250); return () => window.clearTimeout(t); }, [load]);
  useAutoRefresh(load, ["ops.presence"], 30_000);
  return (
    <div className="page">
      <PageHead eyebrow="CAPTAINS" title="Captain management" />
      <div className="seg wrap">{STATUSES.map((s) => <button key={s} className={status === s ? "on" : ""} onClick={() => setStatus(s)}>{s ? label(s) : "All"} {d?.counts && <b>{s ? d.counts[s] || 0 : Object.values(d.counts).reduce((a: number, b: any) => a + b, 0) as number}</b>}</button>)}</div>
      <div className="filters">
        <label className="search"><Search size={15} /><input placeholder="Name, mobile, email or registration" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <select value={vehicle} onChange={(e) => setVehicle(e.target.value)} aria-label="Vehicle"><option value="">All vehicles</option>{me?.vehicleCategories.map((c) => <option key={c.key}>{c.key}</option>)}</select>
        <select value={online} onChange={(e) => setOnline(e.target.value)} aria-label="Availability"><option value="">Online & offline</option><option value="1">Online now</option><option value="0">Offline</option></select>
      </div>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!d ? <Loading /> : d.captains.length === 0 ? <Empty text="No captains match these filters." /> : (
        <div className="card table-card"><div className="table-wrap"><table>
          <thead><tr><th>Captain</th><th>Contact</th><th>Registered</th><th>Vehicle</th><th>Status</th><th>Online</th><th>Rating</th><th>Rides</th><th>Earnings</th></tr></thead>
          <tbody>{d.captains.map((c: any) => (
            <tr key={c.id} className="clickable" onClick={() => go(`/captains/${c.id}`)}>
              <td><span className="person">{c.photoUrl ? <img src={c.photoUrl} alt="" /> : <i>{c.name[0]}</i>}<b>{c.name}</b></span></td>
              <td>{c.mobile}<small className="muted block">{c.email}</small></td>
              <td>{dateOnly(c.createdAt)}<small className="muted block">{c.city}</small></td>
              <td>{c.vehicle ? <>{c.vehicle.category}<small className="muted block">{c.vehicle.regNumber}</small></> : "—"}</td>
              <td><Badge value={c.status} /></td>
              <td>{c.online ? <Badge value="ONLINE" tone="green" /> : <span className="muted">Offline</span>}</td>
              <td>{c.rating ? `${c.rating} ★` : "—"}</td><td>{num(c.completedRides)}</td><td>{inr(c.earnings)}</td>
            </tr>
          ))}</tbody>
        </table></div></div>
      )}
    </div>
  );
}

export function CaptainDetail({ id }: { id: string }) {
  const { can, me } = useAuth();
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [statusModal, setStatusModal] = useState<string | null>(null);
  const [docModal, setDocModal] = useState<any>(null);
  const [edit, setEdit] = useState(false);
  const [ride, setRide] = useState<string | null>(null);
  const load = useCallback(() => { get(`/captains/${id}`).then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, [id]);
  useEffect(load, [load]);
  useLiveEvent("captain.location", (l) => { if (l.captainId === id) setD((x: any) => x && { ...x, captain: { ...x.captain, presence: { ...x.captain.presence, location: x.captain.presence.location ? { lat: l.lat, lng: l.lng, at: l.at } : null } } }); });
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  const c = d.captain;
  const s = c.status;
  return (
    <div className="page">
      <button className="link back" onClick={() => go("/captains")}><ArrowLeft size={14} /> All captains</button>
      <section className="profile">
        {c.photoUrl ? <img src={c.photoUrl} alt={c.name} /> : <span className="avatar">{c.name[0]}</span>}
        <div>
          <h1>{c.name} <Badge value={s} /> {c.presence.online && <Badge value="ONLINE" tone="green" />}</h1>
          <p>{c.mobile} · {c.email} · {c.city} · speaks {c.language}</p>
          {c.statusReason && <p className="muted">Reason on file: {c.statusReason}</p>}
        </div>
        <div className="profile-actions">
          {can("captains.verify") && ["PENDING_VERIFICATION", "REJECTED"].includes(s) && <button className="btn btn-primary" onClick={() => setStatusModal("APPROVED")}><CheckCircle2 size={15} /> Approve</button>}
          {can("captains.verify") && s === "PENDING_VERIFICATION" && <button className="btn btn-ghost" onClick={() => setStatusModal("REJECTED")}><XCircle size={15} /> Reject</button>}
          {can("captains.manage") && ["APPROVED", "ACTIVE"].includes(s) && <button className="btn btn-danger" onClick={() => setStatusModal("SUSPENDED")}><Ban size={15} /> Suspend</button>}
          {can("captains.manage") && s === "SUSPENDED" && <button className="btn btn-primary" onClick={() => setStatusModal("APPROVED")}><RotateCcw size={15} /> Reactivate</button>}
          {can("captains.manage") && <button className="btn btn-ghost" onClick={() => setEdit(true)}><Pencil size={15} /> Edit</button>}
        </div>
      </section>
      {msg && <p className="notice">{msg}</p>}
      <div className="stats-grid">
        <Stat label="Completed rides" value={num(d.stats.rides)} />
        <Stat label="Earnings (net)" value={inr(d.stats.earned)} sub={`Gross fares ${inr(d.stats.gross)}`} />
        <Stat icon={<Star size={15} />} label="Rating" value={c.rating ? `${c.rating} ★` : "New"} sub={`${c.ratingCount} ratings`} />
        {d.wallet && <Stat label="Wallet" value={inr(d.wallet.balance)} sub={`Pending payout ${inr(d.wallet.pending)} · settled ${inr(d.wallet.settled)}`} />}
      </div>
      <div className="grid2">
        <Card title="Vehicle & verification" icon={<ShieldCheck size={16} />}>
          <KV k="Vehicle" v={c.vehicle ? `${c.vehicle.category} · ${c.vehicle.colour} ${c.vehicle.model}` : "—"} />
          <KV k="Registration" v={c.vehicle?.regNumber} />
          <KV k="Driving licence" v={c.licenceNumber} />
          <KV k="Identity" v={c.idType ? `${c.idType} ••••${c.idLast4}` : "—"} />
          <KV k="PAN" v={c.panLast4 ? `••••${c.panLast4}` : "—"} />
          <KV k="Registered" v={dt(c.createdAt)} />
          <KV k="Submitted" v={dt(c.submittedAt)} />
          <KV k="Approved" v={dt(c.approvedAt)} />
        </Card>
        <Card title="Current location" icon={<MapPin size={16} />}>
          {c.presence.location ? <>
            <OpsMap height={240} captains={[{ id: c.id, name: c.name, location: c.presence.location, busy: false }]} rides={[]} />
            <small className="muted">Last GPS fix {ago(c.presence.location.at)} · {c.presence.online ? "online" : "offline"}</small>
          </> : <p className="muted">{can("live.view") ? "No location shared (captains share GPS only while online or on a ride)." : "Your role can't view captain locations."}</p>}
        </Card>
      </div>
      <Card title="Documents" icon={<FileText size={16} />}>
        <div className="docs">{c.documents.filter((x: any) => x.required || x.url || x.status !== "MISSING").map((doc: any) => (
          <div key={doc.type} className={`doc ${doc.status.toLowerCase()}`}>
            <div><b>{doc.label}{doc.required ? " *" : ""}</b><Badge value={doc.status} /></div>
            <small className="muted">{doc.uploadedAt ? `Uploaded ${ago(doc.uploadedAt)}` : "Not uploaded"}{doc.expiresOn ? ` · expires ${doc.expiresOn}` : ""}{doc.reviewedBy ? ` · reviewed by ${doc.reviewedBy}` : ""}</small>
            {doc.note && <small className="bad-text">{doc.note}</small>}
            <div className="doc-actions">
              {doc.url ? <a href={doc.url} target="_blank" rel="noreferrer" className="link">View</a> : doc.status !== "MISSING" && <span className="muted small">Restricted for your role</span>}
              {can("captains.verify") && doc.status !== "MISSING" && <button className="link" onClick={() => setDocModal(doc)}>Review</button>}
            </div>
          </div>
        ))}</div>
      </Card>
      <div className="grid2">
        <Card title="Ride history">
          {d.rides.length === 0 ? <Empty text="No rides yet" /> : <ul className="list">{d.rides.map((b: any) => (
            <li key={b.id}><button onClick={() => setRide(b.id)}><span><b>{b.code}</b> · {short(b.pickup.address)} → {short(b.destination.address)}<small>{dt(b.createdAt)} · {inr(b.fare)}</small></span><Badge value={b.status} /></button></li>
          ))}</ul>}
        </Card>
        <Card title="Ratings, feedback & complaints">
          {d.feedback.map((f: any) => <div key={f.code} className="feedback"><b>{"★".repeat(f.rating)}<span className="muted">{"★".repeat(5 - f.rating)}</span></b> {f.feedback && `“${f.feedback}”`}<small className="muted block">{f.code} · {dateOnly(f.rated_at)}</small></div>)}
          {d.cases.map((x: any) => <button key={x.id} className="chip" onClick={() => go(`/support/${x.id}`)}>{x.code} · {label(x.category)} · {x.role === "captain" ? "raised by captain" : "about captain"} <Badge value={x.status} /></button>)}
          {!d.feedback.length && !d.cases.length && <Empty text="No feedback or complaints" />}
          {d.cancelled > 0 && <p className="muted small">Cancelled {d.cancelled} assigned ride(s).</p>}
        </Card>
      </div>
      {statusModal && <StatusModal captain={c} next={statusModal} onClose={() => setStatusModal(null)} onDone={(m) => { setMsg(m); setStatusModal(null); load(); }} />}
      {docModal && <DocModal captainId={c.id} doc={docModal} onClose={() => setDocModal(null)} onDone={(m) => { setMsg(m); setDocModal(null); load(); }} />}
      {edit && <EditModal captain={c} cities={me?.cities || []} onClose={() => setEdit(false)} onDone={() => { setEdit(false); setMsg("Captain details updated."); load(); }} />}
      {ride && <RideDrawer id={ride} onClose={() => setRide(null)} />}
    </div>
  );
}

function StatusModal({ captain, next, onClose, onDone }: { captain: any; next: string; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const verb = next === "APPROVED" ? (captain.status === "SUSPENDED" ? "Reactivate" : "Approve") : next === "REJECTED" ? "Reject" : "Suspend";
  return (
    <Modal title={`${verb} ${captain.name}?`} onClose={onClose}>
      {next === "APPROVED" && captain.missing?.length > 0 && <p className="notice bad">Missing documents: {captain.missing.join(", ")}</p>}
      <p className="muted">{next === "APPROVED" ? "The captain can go online and receive rides immediately." : next === "REJECTED" ? "The captain will be asked to fix their application and resubmit." : "The captain is set offline and can't take rides until reactivated."} They'll be notified.</p>
      <Field label={next === "APPROVED" ? "Note (optional)" : "Reason (shown to the captain)"}><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {error && <p className="notice bad">{error}</p>}
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className={`btn ${next === "APPROVED" ? "btn-primary" : "btn-danger"}`} disabled={busy} onClick={async () => { setBusy(true); try { await post(`/captains/${captain.id}/status`, { status: next, reason }); onDone(`${captain.name}: ${verb.toLowerCase()}d.`); } catch (e) { setError(errorText(e)); setBusy(false); } }}>{verb}</button></div>
    </Modal>
  );
}

function DocModal({ captainId, doc, onClose, onDone }: { captainId: string; doc: any; onClose: () => void; onDone: (m: string) => void }) {
  const [note, setNote] = useState(doc.note || "");
  const [expiresOn, setExpiresOn] = useState(doc.expiresOn || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = async (status: string) => {
    setBusy(true);
    try { await post(`/captains/${captainId}/documents/${doc.type}/review`, { status, note, expiresOn: expiresOn || null }); onDone(`${doc.label}: ${label(status)}.`); } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Modal title={`Review: ${doc.label}`} onClose={onClose} wide>
      {doc.url ? (doc.mime === "application/pdf" ? <iframe className="doc-frame" src={doc.url} title={doc.label} /> : <img className="doc-img" src={doc.url} alt={doc.label} />) : <p className="muted">You can review the status, but your role can't open this document.</p>}
      <div className="grid2">
        <Field label="Valid until (optional)" hint="Set for licences, insurance, permits"><input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></Field>
        <Field label="Reason (required to reject / mark expired)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Photo is blurry" /></Field>
      </div>
      {error && <p className="notice bad">{error}</p>}
      <div className="modal-row">
        <button className="btn btn-ghost" disabled={busy} onClick={() => review("EXPIRED")}>Mark expired</button>
        <button className="btn btn-danger" disabled={busy} onClick={() => review("REJECTED")}>Reject · ask to re-upload</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => review("APPROVED")}>Approve</button>
      </div>
    </Modal>
  );
}

function EditModal({ captain, cities, onClose, onDone }: { captain: any; cities: string[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ city: captain.city, language: captain.language, address: captain.address, vehicleModel: captain.vehicle?.model || "", vehicleColour: captain.vehicle?.colour || "" });
  const [error, setError] = useState("");
  return (
    <Modal title={`Edit ${captain.name}`} onClose={onClose}>
      <p className="muted small">Verified identity details (name, mobile, licence, registration number) can't be edited here.</p>
      <div className="grid2">
        <Field label="City"><select value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })}>{cities.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Language"><input value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} /></Field>
        <Field label="Vehicle model"><input value={f.vehicleModel} onChange={(e) => setF({ ...f, vehicleModel: e.target.value })} /></Field>
        <Field label="Vehicle colour"><input value={f.vehicleColour} onChange={(e) => setF({ ...f, vehicleColour: e.target.value })} /></Field>
      </div>
      <Field label="Address"><textarea rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      {error && <p className="notice bad">{error}</p>}
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={async () => { try { await patch(`/captains/${captain.id}`, f); onDone(); } catch (e) { setError(errorText(e)); } }}>Save</button></div>
    </Modal>
  );
}
