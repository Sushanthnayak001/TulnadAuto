import { useEffect, useState } from "react";
import { Bell, Car, Clock3, FileText, Loader2, LogOut, Save, Settings, UserRound } from "lucide-react";
import { api, errorText } from "../services/api";
import { useCaptain } from "../context/CaptainContext";
import { DocumentUpload, Field, statusLabel } from "../components/Common";
import { fmtMin } from "../components/RidePanels";

export function ProfilePage() {
  const { captain, setCaptain, meta, toast, logout } = useCaptain();
  const [tab, setTab] = useState<"profile" | "vehicle" | "documents" | "availability" | "settings">("profile");
  const [form, setForm] = useState({ address: captain?.address || "", city: captain?.city || "", language: captain?.language || "" });
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof api.availabilityHistory>> | null>(null);
  useEffect(() => { if (tab === "availability") api.availabilityHistory().then(setHistory).catch(() => undefined); }, [tab]);
  if (!captain) return null;
  const editable = ["DRAFT", "PENDING_VERIFICATION", "REJECTED"].includes(captain.status);
  return (
    <div className="page">
      <section className="profile-hero">
        {captain.photoUrl ? <img src={captain.photoUrl} alt={captain.name} /> : <span className="profile-avatar">{captain.name[0]}</span>}
        <div>
          <h1>{captain.name}</h1>
          <p>{captain.vehicle ? `${captain.vehicle.category} · ${captain.vehicle.regNumber}` : "No vehicle yet"} · {captain.city}</p>
          <span className={`tag st-${captain.status.toLowerCase()}`}>{statusLabel[captain.status]}</span>
        </div>
      </section>
      <div className="tabs inline-tabs scroll">
        {([["profile", "Profile", UserRound], ["vehicle", "Vehicle", Car], ["documents", "Documents", FileText], ["availability", "Online history", Clock3], ["settings", "Settings", Settings]] as const).map(([k, label, Icon]) => (
          <button key={k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}><Icon size={14} /> {label}</button>
        ))}
      </div>

      {tab === "profile" && (
        <section className="card">
          <div className="grid2">
            <Field label="Full name"><input value={captain.name} disabled /></Field>
            <Field label="Mobile"><input value={captain.mobile} disabled /></Field>
            <Field label="Email"><input value={captain.email} disabled /></Field>
            <Field label="Driving licence"><input value={captain.licenceNumber || ""} disabled /></Field>
          </div>
          <Field label="Residential address"><textarea rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
          <div className="grid2">
            <Field label="City"><select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>{meta?.cities.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Preferred language"><select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>{meta?.languages.map((l) => <option key={l}>{l}</option>)}</select></Field>
          </div>
          <button className="cbtn cbtn-primary" disabled={busy} onClick={async () => { setBusy(true); try { setCaptain(await api.updateMe(form)); toast("Profile saved.", "success"); } catch (e) { toast(errorText(e), "error"); } finally { setBusy(false); } }}>
            {busy ? <Loader2 size={16} className="spin" /> : <Save size={16} />} Save changes
          </button>
          <p className="muted small">Name, mobile, email and licence are verified details. Contact support to change them.</p>
        </section>
      )}

      {tab === "vehicle" && captain.vehicle && (
        <section className="card">
          <div className="vehicle-card">
            {captain.documents.find((d) => d.type === "VEHICLE_PHOTO")?.url && <img src={captain.documents.find((d) => d.type === "VEHICLE_PHOTO")!.url!} alt="Your vehicle" />}
            <div className="kv"><span>Category</span><b>{captain.vehicle.category}</b></div>
            <div className="kv"><span>Registration</span><b className="plate">{captain.vehicle.regNumber}</b></div>
            <div className="kv"><span>Model</span><b>{captain.vehicle.model}</b></div>
            <div className="kv"><span>Colour</span><b>{captain.vehicle.colour}</b></div>
          </div>
          <p className="muted small">{editable ? "You can change vehicle details from the application form until you're approved." : "Your vehicle is verified. To switch vehicles, raise a request from Help & Support so we can re-verify it."}</p>
        </section>
      )}

      {tab === "documents" && (
        <section className="card">
          <p className="muted">Keep documents up to date. Re-uploading a document sends it for review again.</p>
          <div className="docs">{captain.documents.filter((d) => d.required || d.url || d.type === "PAN").map((d) => <DocumentUpload key={d.type} doc={d} onUploaded={setCaptain} disabled={!editable && d.status === "APPROVED" && d.type !== "PROFILE_PHOTO"} />)}</div>
        </section>
      )}

      {tab === "availability" && (
        <section className="card">
          {!history ? <Loader2 className="spin" /> : (
            <>
              <div className="grid2 mini-stats"><div><small>Online today</small><b>{fmtMin(history.todayMinutes)}</b></div><div><small>Online this week</small><b>{fmtMin(history.weekMinutes)}</b></div></div>
              <div className="table-wrap"><table><thead><tr><th>Went online</th><th>Went offline</th><th>Duration</th><th>Reason</th></tr></thead>
                <tbody>{history.sessions.map((s, i) => <tr key={i}><td>{new Date(s.onlineAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</td><td>{s.offlineAt ? new Date(s.offlineAt).toLocaleTimeString("en-IN", { timeStyle: "short" }) : <b className="pos">Online now</b>}</td><td>{fmtMin(s.minutes)}</td><td>{s.reason === "LOCATION_LOST" ? "GPS signal lost" : s.reason === "CAPTAIN" ? "You went offline" : s.reason || "—"}</td></tr>)}</tbody></table></div>
              {history.sessions.length === 0 && <p className="empty">No online sessions yet.</p>}
            </>
          )}
        </section>
      )}

      {tab === "settings" && (
        <section className="card settings">
          <div className="setting"><Bell size={17} /><div><b>Browser notifications</b><small>{"Notification" in window ? (Notification.permission === "granted" ? "Allowed: you'll be alerted to new rides when this tab is in the background." : Notification.permission === "denied" ? "Blocked in your browser settings." : "Not enabled yet.") : "Not supported in this browser."}</small></div>{"Notification" in window && Notification.permission === "default" && <button className="cbtn cbtn-soft" onClick={() => Notification.requestPermission()}>Enable</button>}</div>
          <div className="setting"><Clock3 size={17} /><div><b>Location sharing</b><small>Your GPS is shared only while you're online or on an active ride, and stops when you go offline. Browsers can't track location in the background, so keep this tab open while working.</small></div></div>
          <div className="setting"><LogOut size={17} /><div><b>Log out</b><small>You'll be set offline first (unless you're on a ride).</small></div><button className="cbtn cbtn-danger" onClick={logout}>Log out</button></div>
        </section>
      )}
    </div>
  );
}
