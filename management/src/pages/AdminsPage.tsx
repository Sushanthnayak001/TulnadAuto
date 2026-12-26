import { useCallback, useEffect, useState } from "react";
import { KeyRound, Plus, ShieldCheck } from "lucide-react";
import { errorText, get, patch, post, put } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { dt } from "../services/format";
import { Badge, Card, ErrorBox, Field, Loading, Modal, PageHead } from "../components/ui";

export function AdminsPage() {
  const { me } = useAuth();
  const [admins, setAdmins] = useState<any[] | null>(null);
  const [roles, setRoles] = useState<any>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [creating, setCreating] = useState(false);
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null);
  const [roleEdit, setRoleEdit] = useState<any>(null);
  const load = useCallback(() => {
    get("/admins").then((x) => setAdmins(x.admins)).catch((e) => setError(errorText(e)));
    get("/roles").then(setRoles).catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  const change = async (a: any, body: any) => { try { await patch(`/admins/${a.id}`, body); setMsg(`${a.name} updated.`); load(); } catch (e) { setMsg(errorText(e)); } };
  if (error) return <ErrorBox text={error} onRetry={load} />;
  if (!admins || !roles) return <Loading />;
  return (
    <div className="page">
      <PageHead eyebrow="ACCESS CONTROL" title="Admins & roles"><button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={15} /> Add admin</button></PageHead>
      {msg && <p className="notice">{msg}</p>}
      {temp && <p className="notice warn"><KeyRound size={14} /> Temporary password for {temp.email}: <code>{temp.password}</code>. Share it securely; it's shown only once and must be changed at first sign-in.</p>}
      <Card title="Admin users">
        <div className="table-wrap"><table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Region</th><th>Status</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{admins.map((a) => (
            <tr key={a.id}>
              <td>{a.name}{a.id === me?.admin.id && <small className="muted"> (you)</small>}{a.mustChangePassword && <small className="muted block">must change password</small>}</td>
              <td>{a.email}</td>
              <td><select value={a.role} disabled={a.id === me?.admin.id} onChange={(e) => change(a, { role: e.target.value, region: e.target.value === "REGIONAL_MANAGER" ? roles.regions[0] : undefined })}>{roles.roles.map((r: any) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></td>
              <td>{a.role === "REGIONAL_MANAGER" ? <select value={a.region || ""} onChange={(e) => change(a, { region: e.target.value })}>{roles.regions.map((r: string) => <option key={r}>{r}</option>)}</select> : "—"}</td>
              <td><Badge value={a.status} tone={a.status === "ACTIVE" ? "green" : "red"} /></td>
              <td>{dt(a.lastLoginAt)}</td>
              <td>{a.id !== me?.admin.id && <>
                <button className="btn btn-ghost sm" onClick={() => change(a, { status: a.status === "ACTIVE" ? "DISABLED" : "ACTIVE" })}>{a.status === "ACTIVE" ? "Disable" : "Enable"}</button>{" "}
                <button className="btn btn-ghost sm" onClick={async () => { try { const r = await post(`/admins/${a.id}/reset-password`); setTemp({ email: a.email, password: r.temporaryPassword }); } catch (e) { setMsg(errorText(e)); } }}>Reset password</button>
              </>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>
      <Card title="Roles & permissions" icon={<ShieldCheck size={16} />}>
        <div className="table-wrap"><table className="matrix">
          <thead><tr><th>Permission</th>{roles.roles.map((r: any) => <th key={r.key}>{r.label}</th>)}</tr></thead>
          <tbody>{Object.entries(roles.permissions).map(([p, desc]: any) => (
            <tr key={p}><td><b>{p}</b><small className="muted block">{desc}</small></td>{roles.roles.map((r: any) => <td key={r.key} className="center">{r.permissions.includes(p) ? "✓" : ""}</td>)}</tr>
          ))}</tbody>
        </table></div>
        <div className="chips">{roles.roles.filter((r: any) => r.editable).map((r: any) => <button key={r.key} className="chip" onClick={() => setRoleEdit(r)}>Edit {r.label}</button>)}</div>
      </Card>
      {creating && <CreateAdmin roles={roles} onClose={() => setCreating(false)} onCreated={(email, password) => { setCreating(false); setTemp({ email, password }); load(); }} />}
      {roleEdit && <RoleModal role={roleEdit} catalogue={roles.permissions} onClose={() => setRoleEdit(null)} onSaved={() => { setRoleEdit(null); setMsg("Role permissions saved."); load(); }} />}
    </div>
  );
}

function CreateAdmin({ roles, onClose, onCreated }: { roles: any; onClose: () => void; onCreated: (email: string, password: string) => void }) {
  const [f, setF] = useState({ name: "", email: "", role: "CUSTOMER_SUPPORT", region: roles.regions[0] });
  const [error, setError] = useState("");
  return (
    <Modal title="Add admin" onClose={onClose}>
      <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Work email"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Role"><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roles.roles.map((r: any) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></Field>
      {f.role === "REGIONAL_MANAGER" && <Field label="Region"><select value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })}>{roles.regions.map((r: string) => <option key={r}>{r}</option>)}</select></Field>}
      <p className="muted small">A temporary password is generated; the admin must change it when they first sign in.</p>
      {error && <p className="notice bad">{error}</p>}
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={async () => { try { const r = await post("/admins", f); onCreated(r.admin.email, r.temporaryPassword); } catch (e) { setError(errorText(e)); } }}>Create</button></div>
    </Modal>
  );
}

function RoleModal({ role, catalogue, onClose, onSaved }: { role: any; catalogue: Record<string, string>; onClose: () => void; onSaved: () => void }) {
  const [perms, setPerms] = useState<string[]>(role.permissions);
  const [error, setError] = useState("");
  return (
    <Modal title={`${role.label} permissions`} onClose={onClose} wide>
      <div className="perm-grid">{Object.entries(catalogue).map(([p, d]) => (
        <label key={p} className="perm"><input type="checkbox" checked={perms.includes(p)} onChange={(e) => setPerms(e.target.checked ? [...perms, p] : perms.filter((x) => x !== p))} /><span><b>{p}</b><small>{d}</small></span></label>
      ))}</div>
      {error && <p className="notice bad">{error}</p>}
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={async () => { try { await put(`/roles/${role.key}`, { permissions: perms }); onSaved(); } catch (e) { setError(errorText(e)); } }}>Save</button></div>
    </Modal>
  );
}
