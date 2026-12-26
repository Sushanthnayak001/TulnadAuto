import { useCallback, useEffect, useState } from "react";
import { MapPinned, Plus, Radio, Save, Trash2 } from "lucide-react";
import { errorText, get, put } from "../services/api";
import { Card, ErrorBox, Field, Loading, PageHead } from "../components/ui";

export function SettingsPage() {
  const [s, setS] = useState<any>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { get("/settings").then((x) => { setS(x.settings); setError(""); }).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  const save = async (key: string, body: any) => { try { const r = await put(`/settings/${key}`, body); setS(r.settings); setMsg("Saved. The change is live for new requests."); } catch (e) { setMsg(errorText(e)); } };
  if (error && !s) return <ErrorBox text={error} onRetry={load} />;
  if (!s) return <Loading />;
  const d = s.dispatch;
  const setD = (k: string, v: any) => setS({ ...s, dispatch: { ...d, [k]: v } });
  return (
    <div className="page">
      <PageHead eyebrow="DISPATCH" title="Dispatch settings" />
      {msg && <p className="notice">{msg}</p>}
      <div className="grid2">
        <Card title="Automatic dispatch" icon={<Radio size={16} />}>
          <label className="toggle-row"><input type="checkbox" checked={s.autoDispatchEnabled} onChange={(e) => save("autoDispatchEnabled", { enabled: e.target.checked })} /><span><b>Send automatic ride offers</b><small>When off, requests stay on the captains' open board only.</small></span></label>
          <div className="grid2">
            <Field label="Matching radius (km)" hint="Who gets automatic notifications. Not a limit on accepting."><input type="number" step="0.5" value={d.radiusKm} onChange={(e) => setD("radiusKm", Number(e.target.value))} /></Field>
            <Field label="Strategy"><select value={d.strategy} onChange={(e) => setD("strategy", e.target.value)}><option value="sequential">Sequential (one captain at a time)</option><option value="batch">Batch (several at once)</option></select></Field>
            <Field label="Batch size"><input type="number" value={d.batchSize} onChange={(e) => setD("batchSize", Number(e.target.value))} disabled={d.strategy !== "batch"} /></Field>
            <Field label="Offer timeout (seconds)"><input type="number" value={d.offerTimeoutSec} onChange={(e) => setD("offerTimeoutSec", Number(e.target.value))} /></Field>
            <Field label="Give up after (seconds)"><input type="number" value={d.searchTimeoutSec} onChange={(e) => setD("searchTimeoutSec", Number(e.target.value))} /></Field>
            <Field label="GPS freshness (seconds)"><input type="number" value={d.locationFreshSec} onChange={(e) => setD("locationFreshSec", Number(e.target.value))} /></Field>
            <Field label="Auto-offline after silent GPS (seconds)"><input type="number" value={d.autoOfflineSec} onChange={(e) => setD("autoOfflineSec", Number(e.target.value))} /></Field>
          </div>
          <button className="btn btn-primary" onClick={() => save("dispatch", d)}><Save size={15} /> Save dispatch</button>
          <p className="muted small">Per-category radius overrides can be set in Vehicles & pricing.</p>
        </Card>
        <Card title="Request visibility (captains' open board)">
          <p className="muted small">Controls which open requests captains can browse and voluntarily accept. It never blocks a captain from accepting an automatic offer, and the Accept button is never disabled by distance.</p>
          {[["ALL", "Any distance", "Every open request for their vehicle category"], ["WITHIN_KM", "Within a distance", "Requests up to a set distance from the captain"], ["RADIUS_ONLY", "Matching radius only", "Only requests inside the automatic radius"]].map(([k, l, sub]) => (
            <label key={k} className="toggle-row"><input type="radio" name="vis" checked={s.visibility.mode === k} onChange={() => setS({ ...s, visibility: { ...s.visibility, mode: k } })} /><span><b>{l}</b><small>{sub}</small></span></label>
          ))}
          {s.visibility.mode === "WITHIN_KM" && <Field label="Maximum distance (km)"><input type="number" value={s.visibility.maxKm} onChange={(e) => setS({ ...s, visibility: { ...s.visibility, maxKm: Number(e.target.value) } })} /></Field>}
          <button className="btn btn-primary" onClick={() => save("visibility", s.visibility)}><Save size={15} /> Save visibility</button>
        </Card>
      </div>
      <Card title="Service areas" icon={<MapPinned size={16} />}>
        <p className="muted small">Pickups and destinations must fall inside an enabled area. The area's fare multiplier applies to rides starting there.</p>
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Centre (lat, lng)</th><th>Radius km</th><th>Fare ×</th><th>Enabled</th><th /></tr></thead>
          <tbody>{s.serviceAreas.map((a: any, i: number) => {
            const set = (k: string, v: any) => setS({ ...s, serviceAreas: s.serviceAreas.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
            return (
              <tr key={i}>
                <td><input value={a.name} onChange={(e) => set("name", e.target.value)} /></td>
                <td className="inline"><input type="number" step="0.0001" value={a.center.lat} onChange={(e) => set("center", { ...a.center, lat: Number(e.target.value) })} /><input type="number" step="0.0001" value={a.center.lng} onChange={(e) => set("center", { ...a.center, lng: Number(e.target.value) })} /></td>
                <td><input type="number" value={a.radiusKm} onChange={(e) => set("radiusKm", Number(e.target.value))} /></td>
                <td><input type="number" step="0.05" value={a.fareMultiplier} onChange={(e) => set("fareMultiplier", Number(e.target.value))} /></td>
                <td><input type="checkbox" checked={a.enabled} onChange={(e) => set("enabled", e.target.checked)} /></td>
                <td><button className="icon-btn" aria-label="Remove area" onClick={() => setS({ ...s, serviceAreas: s.serviceAreas.filter((_: any, j: number) => j !== i) })}><Trash2 size={15} /></button></td>
              </tr>
            );
          })}</tbody></table></div>
        <div className="inline"><button className="btn btn-ghost" onClick={() => setS({ ...s, serviceAreas: [...s.serviceAreas, { id: `area-${Date.now()}`, name: "New area", center: { lat: 13.3409, lng: 74.7421 }, radiusKm: 15, enabled: true, fareMultiplier: 1 }] })}><Plus size={15} /> Add area</button>
          <button className="btn btn-primary" onClick={() => save("serviceAreas", s.serviceAreas)}><Save size={15} /> Save service areas</button></div>
      </Card>
    </div>
  );
}
