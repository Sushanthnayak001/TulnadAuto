import { useCallback, useEffect, useState } from "react";
import { Send } from "lucide-react";
import { errorText, get, post } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { dt, label } from "../services/format";
import { Card, Empty, Field, Loading, PageHead } from "../components/ui";

export function NotificationsPage() {
  const { me } = useAuth();
  const [audience, setAudience] = useState<any>({ type: "ALL_CAPTAINS" });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [channels, setChannels] = useState<string[]>(["IN_APP"]);
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [d, setD] = useState<any>(null);
  const load = useCallback(() => { get("/notifications/campaigns").then(setD).catch(() => undefined); }, []);
  useEffect(load, [load]);
  const pickRole = audience.type === "CAPTAINS" ? "captain" : audience.type === "CUSTOMERS" ? "customer" : null;
  useEffect(() => {
    if (!pickRole || !q.trim()) { setResults([]); return; }
    const t = window.setTimeout(() => get(`/lookup?role=${pickRole}&q=${encodeURIComponent(q)}`).then((r) => setResults(r.results)).catch(() => setResults([])), 250);
    return () => window.clearTimeout(t);
  }, [q, pickRole]);
  const send = async () => {
    try {
      const a = pickRole ? { type: audience.type, ids: picked.map((p) => p.id) } : audience;
      const r = await post("/notifications/send", { audience: a, title, body, channels });
      setMsg(`Sent to ${r.recipients} recipient(s) in-app.${r.skipped.length ? ` ${r.skipped.join(" & ")} not sent: no provider configured.` : ""}`);
      setTitle(""); setBody(""); setPicked([]); load();
    } catch (e) { setMsg(errorText(e)); }
  };
  return (
    <div className="page">
      <PageHead eyebrow="COMMUNICATION" title="Notifications" />
      {msg && <p className="notice">{msg}</p>}
      <div className="grid2">
        <Card title="New message">
          <Field label="Audience">
            <select value={audience.type} onChange={(e) => { setAudience({ type: e.target.value }); setPicked([]); }}>
              <option value="ALL_CAPTAINS">All captains</option><option value="ALL_CUSTOMERS">All customers</option>
              <option value="CAPTAINS">Selected captains</option><option value="CUSTOMERS">Selected customers</option>
              <option value="REGION">A region</option><option value="VEHICLE">A vehicle category (captains)</option>
            </select>
          </Field>
          {audience.type === "REGION" && <div className="grid2">
            <Field label="Region"><select value={audience.region || ""} onChange={(e) => setAudience({ ...audience, region: e.target.value })}><option value="">Choose…</option>{me?.cities.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Who"><select value={audience.role || ""} onChange={(e) => setAudience({ ...audience, role: e.target.value || undefined })}><option value="">Captains & customers</option><option value="captain">Captains</option><option value="customer">Customers (last pickup in region)</option></select></Field>
          </div>}
          {audience.type === "VEHICLE" && <Field label="Vehicle"><select value={audience.vehicle || ""} onChange={(e) => setAudience({ ...audience, vehicle: e.target.value })}><option value="">Choose…</option>{me?.vehicleCategories.map((c) => <option key={c.key}>{c.key}</option>)}</select></Field>}
          {pickRole && <>
            <Field label={`Search ${pickRole}s`}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name" /></Field>
            <div className="chips">{results.filter((r) => !picked.some((p) => p.id === r.id)).map((r) => <button key={r.id} className="chip" onClick={() => setPicked([...picked, r])}>+ {r.name}</button>)}</div>
            <div className="chips">{picked.map((p) => <button key={p.id} className="chip on" onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}>{p.name} ×</button>)}</div>
          </>}
          <Field label="Title"><input maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Message"><textarea rows={4} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          <div className="checks">
            {["IN_APP", "EMAIL", "SMS"].map((c) => <label key={c} className={d && !d.channels[c] ? "disabled" : ""}><input type="checkbox" checked={channels.includes(c)} disabled={c === "IN_APP" || (d && !d.channels[c])} onChange={(e) => setChannels(e.target.checked ? [...channels, c] : channels.filter((x) => x !== c))} /> {c === "IN_APP" ? "In-app" : c === "EMAIL" ? "Email" : "SMS"}{d && !d.channels[c] && " (not configured)"}</label>)}
          </div>
          <button className="btn btn-primary" disabled={!title.trim() || !body.trim() || (pickRole !== null && !picked.length)} onClick={send}><Send size={15} /> Send</button>
        </Card>
        <Card title="Sent messages">
          {!d ? <Loading /> : d.campaigns.length === 0 ? <Empty text="Nothing sent yet" /> : <ul className="list">{d.campaigns.map((c: any) => (
            <li key={c.id}><div className="list-static"><b>{c.title}</b><p className="small">{c.body}</p><small className="muted">{label(c.audience?.type)}{c.audience?.region ? ` · ${c.audience.region}` : ""}{c.audience?.vehicle ? ` · ${c.audience.vehicle}` : ""} · {c.recipients} recipients · {dt(c.createdAt)} · {c.sentBy}{c.channels.skipped?.length ? ` · skipped ${c.channels.skipped.join(", ")}` : ""}</small></div></li>
          ))}</ul>}
        </Card>
      </div>
    </div>
  );
}
