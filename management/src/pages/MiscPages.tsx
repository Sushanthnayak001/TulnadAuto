import { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { errorText, get, patch, post } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { dt, label } from "../services/format";
import { Card, Empty, ErrorBox, Field, KV, Loading, PageHead } from "../components/ui";

export function AuditPage() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { get(`/audit${q ? `?action=${encodeURIComponent(q.toUpperCase())}` : ""}`).then((x) => setRows(x.entries)).catch((e) => setError(errorText(e))); }, [q]);
  useEffect(() => { const t = window.setTimeout(load, 250); return () => window.clearTimeout(t); }, [load]);
  return (
    <div className="page">
      <PageHead eyebrow="ACCOUNTABILITY" title="Audit log" />
      <div className="filters"><label className="search"><Search size={15} /><input placeholder="Filter by action, e.g. CAPTAIN or PAYOUT" value={q} onChange={(e) => setQ(e.target.value)} /></label></div>
      {error && <ErrorBox text={error} onRetry={load} />}
      {!rows ? <Loading /> : rows.length === 0 ? <Empty text="No entries" /> : (
        <div className="card table-card"><div className="table-wrap"><table>
          <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td>{dt(r.at)}</td><td>{r.admin}</td><td>{label(r.action)}</td><td><code>{r.target || "—"}</code></td><td><code className="wrap">{JSON.stringify(r.details)}</code></td></tr>)}</tbody>
        </table></div></div>
      )}
    </div>
  );
}

export function ProfilePage() {
  const { me, refresh } = useAuth();
  const [name, setName] = useState(me?.admin.name || "");
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState("");
  if (!me) return null;
  return (
    <div className="page narrow">
      <PageHead eyebrow="YOUR ACCOUNT" title="Profile" />
      {msg && <p className="notice">{msg}</p>}
      <div className="grid2">
        <Card title="Account">
          <KV k="Email" v={me.admin.email} /><KV k="Role" v={me.admin.roleLabel} />{me.admin.region && <KV k="Region" v={me.admin.region} />}<KV k="Last sign-in" v={dt(me.admin.lastLoginAt)} />
          <Field label="Display name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <button className="btn btn-primary sm" onClick={async () => { try { await patch("/auth/profile", { name }); await refresh(); setMsg("Name saved."); } catch (e) { setMsg(errorText(e)); } }}>Save</button>
        </Card>
        <Card title="Change password">
          <Field label="Current password"><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
          <Field label="New password (8+ characters)"><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
          <button className="btn btn-primary sm" onClick={async () => { try { await post("/auth/change-password", { current: cur, password: next }); setCur(""); setNext(""); setMsg("Password changed."); } catch (e) { setMsg(errorText(e)); } }}>Change password</button>
        </Card>
      </div>
      <Card title="Your permissions"><div className="chips">{me.permissions.map((p) => <span key={p} className="chip static" title={me.permissionCatalogue[p]}>{p}</span>)}</div><p className="muted small">Sessions end after 30 minutes of inactivity or 12 hours in total.</p></Card>
    </div>
  );
}
