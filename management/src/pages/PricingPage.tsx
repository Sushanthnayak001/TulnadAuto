import { useCallback, useEffect, useState } from "react";
import { History, Plus, Save, Tags } from "lucide-react";
import { errorText, get, post, put } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { dt, inr, pct } from "../services/format";
import { Badge, Card, ErrorBox, Field, Loading, Modal, PageHead } from "../components/ui";

const FIELDS: [string, string, string][] = [
  ["baseFare", "Base fare (₹)", "number"], ["perKm", "Per km (₹)", "number"], ["perMin", "Per minute (₹)", "number"], ["minFare", "Minimum fare (₹)", "number"],
  ["stopFee", "Charge per additional stop (₹)", "number"], ["waitingPerMin", "Waiting per minute (₹)", "number"], ["freeWaitingMin", "Free waiting (min)", "number"], ["cancelFee", "Late cancellation charge (₹)", "number"],
  ["nightMultiplier", "Night multiplier (×)", "number"], ["nightStart", "Night from", "time"], ["nightEnd", "Night until", "time"],
  ["surgeMultiplier", "Surge multiplier now (×)", "number"], ["matchRadiusKm", "Category matching radius (km, blank = platform)", "number"],
  ["capacity", "Seats", "number"], ["sortOrder", "Display order", "number"],
];

export function PricingPage() {
  const { can } = useAuth();
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => { get("/pricing").then((x) => { setD(x); setError(""); }).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  return (
    <div className="page">
      <PageHead eyebrow="SERVICE CATEGORIES" title="Vehicles & pricing">{can("pricing.edit") && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={15} /> Add category</button>}</PageHead>
      <p className="muted">Fares are always calculated on the server from these rules: base + distance + time + additional stops, then night / peak / surge / service-area multipliers, waiting charges and the minimum fare, plus the platform fee. Commission is {pct(d.commissionRate)} (Finance → Commission). Customers see these as estimates; the final fare uses the actual trip.</p>
      <PlatformFeeCard current={d.platformFee} canEdit={can("pricing.edit")} onSaved={load} />
      <div className="cat-grid">
        {d.categories.map((c: any) => (
          <Card key={c.key} title={<>{c.label} <small className="muted">{c.key}</small></>} icon={<Tags size={16} />} actions={<>{c.enabled ? <Badge value="ENABLED" tone="green" /> : <Badge value="DISABLED" tone="red" />}{can("pricing.edit") && <button className="btn btn-ghost sm" onClick={() => setEditing(c)}>Edit</button>}</>}>
            <p className="muted small">{c.description} · {c.capacity} seat{c.capacity > 1 ? "s" : ""}{c.requiresPermit ? " · needs commercial permit" : ""}</p>
            <div className="fare-rules">
              <div><small>Base</small><b>{inr(c.baseFare)}</b></div><div><small>Per km</small><b>{inr(c.perKm)}</b></div><div><small>Per min</small><b>{inr(c.perMin)}</b></div><div><small>Minimum</small><b>{inr(c.minFare)}</b></div>
              <div><small>Per stop</small><b>{inr(c.stopFee)}</b></div><div><small>Waiting</small><b>{inr(c.waitingPerMin)}/min</b><em>after {c.freeWaitingMin} min</em></div><div><small>Late cancel</small><b>{inr(c.cancelFee)}</b></div>
              <div><small>Night</small><b>×{c.nightMultiplier}</b><em>{c.nightStart}–{c.nightEnd}</em></div><div><small>Surge</small><b>×{c.surgeMultiplier}</b><em>{c.peakWindows.length ? `${c.peakWindows.length} peak window(s)` : "no peak windows"}</em></div>
            </div>
            <small className="muted">Matching radius: {c.matchRadiusKm ? `${c.matchRadiusKm} km (category)` : "platform default"} · updated {dt(c.updatedAt)}</small>
          </Card>
        ))}
      </div>
      <Card title="Service areas" actions={<span className="muted small">Edit in Dispatch settings</span>}>
        <div className="table-wrap"><table><thead><tr><th>Area</th><th>Radius</th><th>Fare multiplier</th><th>Status</th></tr></thead>
          <tbody>{d.serviceAreas.map((a: any) => <tr key={a.id}><td>{a.name}</td><td>{a.radiusKm} km</td><td>×{a.fareMultiplier}</td><td>{a.enabled ? <Badge value="ENABLED" tone="green" /> : <Badge value="DISABLED" tone="red" />}</td></tr>)}</tbody></table></div>
      </Card>
      <Card title="Pricing change history" icon={<History size={16} />}>
        {d.history.length === 0 ? <p className="muted">No changes yet.</p> : (
          <div className="table-wrap"><table><thead><tr><th>When</th><th>Admin</th><th>What</th><th>Old value</th><th>New value</th></tr></thead>
            <tbody>{d.history.map((h: any) => <tr key={h.id}><td>{dt(h.at)}</td><td>{h.admin}</td><td>{h.entity}</td><td><code>{h.before ? JSON.stringify(h.before) : "—"}</code></td><td><code>{JSON.stringify(h.after)}</code></td></tr>)}</tbody></table></div>
        )}
      </Card>
      {(editing || creating) && <CategoryModal category={editing} onClose={() => { setEditing(null); setCreating(false); }} onSaved={() => { setEditing(null); setCreating(false); load(); }} />}
    </div>
  );
}

function PlatformFeeCard({ current, canEdit, onSaved }: { current: number; canEdit: boolean; onSaved: () => void }) {
  const [value, setValue] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setValue(String(current)), [current]);
  const n = Number(value);
  const valid = value !== "" && Number.isFinite(n) && n >= 0 && n <= 100;
  const save = async () => {
    if (busy || !valid) return;
    setBusy(true);
    setMsg(null);
    try { const r = await put("/pricing/platform-fee", { platformFee: n }); setMsg({ ok: true, text: `Platform fee set to ${inr(r.platformFee)} for new quotes and rides completed from now.` }); onSaved(); }
    catch (e) { setMsg({ ok: false, text: errorText(e) }); }
    finally { setBusy(false); }
  };
  return (
    <Card title="Platform fee (per ride)">
      <p className="muted small">Added to every fare after multipliers. Each completed ride records the fee it was charged, so past finance figures don't change.</p>
      <div className="inline"><span>₹</span><input type="number" min="0" max="100" step="0.5" aria-label="Platform fee (₹)" value={value} disabled={!canEdit || busy} onChange={(e) => { setValue(e.target.value); setMsg(null); }} />
        {canEdit && <button className="btn btn-primary" disabled={busy || !valid || n === current} onClick={save}>{busy ? "Saving…" : "Save"}</button>}</div>
      {!valid && <small className="bad-text">Enter an amount between ₹0 and ₹100.</small>}
      {msg && <p className={msg.ok ? "notice" : "notice warn"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </Card>
  );
}

function CategoryModal({ category, onClose, onSaved }: { category: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>(category ? { ...category } : { key: "Tulnad ", label: "", description: "", enabled: true, capacity: 4, baseFare: 50, perKm: 18, perMin: 2, minFare: 70, waitingPerMin: 2, freeWaitingMin: 3, cancelFee: 40, nightMultiplier: 1.2, nightStart: "22:00", nightEnd: "05:00", surgeMultiplier: 1, matchRadiusKm: "", stopFee: 15, requiresPermit: true, sortOrder: 10, peakWindows: [] });
  const [preview, setPreview] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rules = () => ({ ...f, matchRadiusKm: f.matchRadiusKm === "" ? null : f.matchRadiusKm });
  useEffect(() => {
    const t = window.setTimeout(() => {
      post("/pricing/preview", { key: category?.key || null, rules: rules() }).then((r) => { setPreview(r.trips); setError(""); }).catch((e) => { setPreview(null); setError(errorText(e)); });
    }, 300);
    return () => window.clearTimeout(t);
  }, [JSON.stringify(f)]); // eslint-disable-line react-hooks/exhaustive-deps
  const setNum = (k: string, v: string, type: string) => setF({ ...f, [k]: type === "number" ? (v === "" ? "" : Number(v)) : v });
  return (
    <Modal title={category ? `Edit ${category.label}` : "New vehicle category"} onClose={onClose} wide>
      <div className="grid3">
        {!category && <Field label="Key" hint='e.g. "Tulnad Premium"'><input value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} /></Field>}
        <Field label="Label"><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
        <Field label="Description"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        {FIELDS.map(([k, l, type]) => <Field key={k} label={l}><input type={type} step="any" value={f[k] ?? ""} onChange={(e) => setNum(k, e.target.value, type)} /></Field>)}
      </div>
      <div className="checks">
        <label><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Enabled for booking & captain registration</label>
        <label><input type="checkbox" checked={f.requiresPermit} onChange={(e) => setF({ ...f, requiresPermit: e.target.checked })} /> Captains need a commercial permit & fitness certificate</label>
      </div>
      <h3>Peak windows</h3>
      {f.peakWindows.map((p: any, i: number) => (
        <div key={i} className="inline">
          <input type="time" value={p.start} onChange={(e) => setF({ ...f, peakWindows: f.peakWindows.map((x: any, j: number) => (j === i ? { ...x, start: e.target.value } : x)) })} />
          <input type="time" value={p.end} onChange={(e) => setF({ ...f, peakWindows: f.peakWindows.map((x: any, j: number) => (j === i ? { ...x, end: e.target.value } : x)) })} />
          <input type="number" step="0.05" value={p.multiplier} onChange={(e) => setF({ ...f, peakWindows: f.peakWindows.map((x: any, j: number) => (j === i ? { ...x, multiplier: Number(e.target.value) } : x)) })} />
          <button className="btn btn-ghost sm" onClick={() => setF({ ...f, peakWindows: f.peakWindows.filter((_: any, j: number) => j !== i) })}>Remove</button>
        </div>
      ))}
      <button className="link" onClick={() => setF({ ...f, peakWindows: [...f.peakWindows, { start: "08:00", end: "10:00", multiplier: 1.2 }] })}>+ Add peak window</button>
      <h3>Fare preview (before saving)</h3>
      {preview ? (
        <div className="table-wrap"><table><thead><tr><th>Trip</th><th>Current</th><th>Proposed (day)</th><th>Proposed (night)</th><th>Breakdown (day)</th></tr></thead>
          <tbody>{preview.map((t) => (
            <tr key={t.label}><td>{t.label}<small className="muted block">{t.km} km · {t.min} min{t.stops ? ` · ${t.stops} stop` : ""}</small></td><td>{t.current ? inr(t.current.estimatedTotal) : "—"}</td>
              <td><b>{inr(t.proposed.estimatedTotal)}</b>{t.current && t.proposed.estimatedTotal !== t.current.estimatedTotal && <small className={t.proposed.estimatedTotal > t.current.estimatedTotal ? "bad-text block" : "good-text block"}>{t.proposed.estimatedTotal > t.current.estimatedTotal ? "+" : ""}{inr(t.proposed.estimatedTotal - t.current.estimatedTotal)}</small>}</td>
              <td>{inr(t.proposedNight.estimatedTotal)}</td>
              <td><small>base {inr(t.proposed.baseFare)} + km {inr(t.proposed.distanceCharge)} + time {inr(t.proposed.timeCharge)}{t.proposed.stopsFee ? ` + stops ${inr(t.proposed.stopsFee)}` : ""}{t.proposed.surcharge ? ` + surcharge ${inr(t.proposed.surcharge)}` : ""}{t.proposed.minFareAdjustment ? ` + min-fare ${inr(t.proposed.minFareAdjustment)}` : ""} + fee {inr(t.proposed.platformFee)}</small></td></tr>
          ))}</tbody></table></div>
      ) : <p className="muted">{error ? "" : "Calculating…"}</p>}
      {error && <p className="notice warn" role="alert">{error}</p>}
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !preview} onClick={async () => {
          if (busy) return;
          setBusy(true);
          setError("");
          try { if (category) await put(`/pricing/categories/${encodeURIComponent(category.key)}`, rules()); else await post("/pricing/categories", rules()); onSaved(); } catch (e) { setError(errorText(e)); setBusy(false); }
        }}><Save size={15} /> {busy ? "Saving…" : "Save changes"}</button></div>
    </Modal>
  );
}
