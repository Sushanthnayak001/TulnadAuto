import { useCallback, useEffect, useState } from "react";
import { BadgePercent, Plus } from "lucide-react";
import { errorText, get, post, put } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { dateOnly, dt, inr, label } from "../services/format";
import { Badge, Empty, ErrorBox, Field, Loading, Modal, PageHead } from "../components/ui";

const toInput = (t: number | null) => (t ? new Date(t - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");

export function PromotionsPage() {
  const [d, setD] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<any>(null);
  const [usage, setUsage] = useState<any>(null);
  const load = useCallback(() => { get("/promotions").then((x) => { setD(x.promotions); setError(""); }).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  return (
    <div className="page">
      <PageHead eyebrow="OFFERS" title="Promotions"><button className="btn btn-primary" onClick={() => setEdit({})}><Plus size={15} /> New promotion</button></PageHead>
      <p className="muted">Promo codes are validated on the server when customers get a quote and book. The discount is recalculated on the final fare; Tulnad funds it, so captains still earn on the full fare.</p>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!d ? <Loading /> : d.length === 0 ? <Empty text="No promotions yet." icon={<BadgePercent size={22} />} /> : (
        <div className="card table-card"><div className="table-wrap"><table>
          <thead><tr><th>Code</th><th>Discount</th><th>Rules</th><th>Valid</th><th>Usage</th><th>Given</th><th>Status</th><th /></tr></thead>
          <tbody>{d.map((p) => (
            <tr key={p.id}>
              <td><b>{p.code}</b><small className="muted block">{p.description}</small></td>
              <td>{p.discountType === "PERCENT" ? `${p.value}%${p.maxDiscount ? ` (max ${inr(p.maxDiscount)})` : ""}` : inr(p.value)}</td>
              <td><small>Min ride {inr(p.minFare)} · {p.perCustomerLimit}/customer · {label(p.eligibility)}{p.vehicles.length ? ` · ${p.vehicles.join(", ")}` : ""}</small></td>
              <td><small>{p.startsAt ? dateOnly(p.startsAt) : "Now"} → {p.endsAt ? dateOnly(p.endsAt) : "No expiry"}</small></td>
              <td>{p.uses}{p.usageLimit ? ` / ${p.usageLimit}` : ""}<small className="muted block">{p.redeemed} redeemed</small></td>
              <td>{inr(p.discountGiven)}</td>
              <td>{p.live ? <Badge value="LIVE" tone="green" /> : p.enabled ? <Badge value="SCHEDULED_OR_ENDED" tone="muted" /> : <Badge value="DISABLED" tone="red" />}</td>
              <td><button className="btn btn-ghost sm" onClick={() => setEdit(p)}>Edit</button> <button className="btn btn-ghost sm" onClick={() => get(`/promotions/${p.id}`).then(setUsage)}>Usage</button></td>
            </tr>
          ))}</tbody>
        </table></div></div>
      )}
      {edit && <PromoModal promo={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      {usage && (
        <Modal title={`${usage.promotion.code} usage`} onClose={() => setUsage(null)} wide>
          {usage.redemptions.length === 0 ? <Empty text="Not used yet" /> : <div className="table-wrap"><table><thead><tr><th>When</th><th>Booking</th><th>Customer</th><th>Discount</th><th>Status</th></tr></thead>
            <tbody>{usage.redemptions.map((r: any, i: number) => <tr key={i}><td>{dt(r.at)}</td><td>{r.bookingCode}</td><td>{r.customer}</td><td>{inr(r.discount)}</td><td><Badge value={r.status} tone={r.status === "REDEEMED" ? "green" : r.status === "RELEASED" ? "muted" : "gold"} /></td></tr>)}</tbody></table></div>}
        </Modal>
      )}
    </div>
  );
}

function PromoModal({ promo, onClose, onSaved }: { promo: any; onClose: () => void; onSaved: () => void }) {
  const { me } = useAuth();
  const [f, setF] = useState<any>({ code: promo.code || "", description: promo.description || "", discountType: promo.discountType || "FLAT", value: promo.value ?? 50, minFare: promo.minFare ?? 0, maxDiscount: promo.maxDiscount ?? "", usageLimit: promo.usageLimit ?? "", perCustomerLimit: promo.perCustomerLimit ?? 1, eligibility: promo.eligibility || "ALL", vehicles: promo.vehicles || [], enabled: promo.enabled ?? true, startsAt: toInput(promo.startsAt), endsAt: toInput(promo.endsAt) });
  const [error, setError] = useState("");
  const save = async () => {
    const body = { ...f, startsAt: f.startsAt ? new Date(f.startsAt).getTime() : null, endsAt: f.endsAt ? new Date(f.endsAt).getTime() : null };
    try { if (promo.id) await put(`/promotions/${promo.id}`, body); else await post("/promotions", body); onSaved(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Modal title={promo.id ? `Edit ${promo.code}` : "New promotion"} onClose={onClose} wide>
      <div className="grid3">
        <Field label="Code"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
        <Field label="Description"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Type"><select value={f.discountType} onChange={(e) => setF({ ...f, discountType: e.target.value })}><option value="FLAT">Flat ₹ off</option><option value="PERCENT">Percent off</option></select></Field>
        <Field label={f.discountType === "PERCENT" ? "Percent" : "Amount (₹)"}><input type="number" value={f.value} onChange={(e) => setF({ ...f, value: Number(e.target.value) })} /></Field>
        <Field label="Minimum ride value (₹)"><input type="number" value={f.minFare} onChange={(e) => setF({ ...f, minFare: Number(e.target.value) })} /></Field>
        <Field label="Maximum discount (₹, optional)"><input type="number" value={f.maxDiscount} onChange={(e) => setF({ ...f, maxDiscount: e.target.value })} /></Field>
        <Field label="Starts (optional)"><input type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
        <Field label="Expires (optional)"><input type="datetime-local" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></Field>
        <Field label="Total usage limit (optional)"><input type="number" value={f.usageLimit} onChange={(e) => setF({ ...f, usageLimit: e.target.value })} /></Field>
        <Field label="Uses per customer"><input type="number" value={f.perCustomerLimit} onChange={(e) => setF({ ...f, perCustomerLimit: Number(e.target.value) })} /></Field>
        <Field label="Eligibility"><select value={f.eligibility} onChange={(e) => setF({ ...f, eligibility: e.target.value })}><option value="ALL">All customers</option><option value="NEW_CUSTOMERS">First ride only</option></select></Field>
      </div>
      <div className="checks">
        <span className="muted small">Vehicles (none = all):</span>
        {me?.vehicleCategories.map((c) => <label key={c.key}><input type="checkbox" checked={f.vehicles.includes(c.key)} onChange={(e) => setF({ ...f, vehicles: e.target.checked ? [...f.vehicles, c.key] : f.vehicles.filter((v: string) => v !== c.key) })} /> {c.key}</label>)}
        <label><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Enabled</label>
      </div>
      {error && <p className="notice bad">{error}</p>}
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save promotion</button></div>
    </Modal>
  );
}
