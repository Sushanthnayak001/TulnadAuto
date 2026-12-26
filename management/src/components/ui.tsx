import { useEffect, type ReactNode } from "react";
import { AlertTriangle, Inbox, Loader2, X } from "lucide-react";
import { STATUS_TONE, label } from "../services/format";

export const Card = ({ title, icon, actions, children, className = "" }: { title?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card ${className}`}>
    {(title || actions) && <header className="card-head"><h2>{icon}{title}</h2>{actions && <div className="card-actions">{actions}</div>}</header>}
    {children}
  </section>
);
export const Stat = ({ label: l, value, sub, icon, tone = "" }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode; tone?: string }) => (
  <div className={`stat ${tone}`}>
    {icon && <span className="stat-icon">{icon}</span>}
    <small>{l}</small>
    <b>{value}</b>
    {sub && <em>{sub}</em>}
  </div>
);
export const Badge = ({ value, tone }: { value: string | null | undefined; tone?: string }) =>
  value ? <span className={`badge ${tone || STATUS_TONE[value] || "muted"}`}>{label(value)}</span> : null;
export const Loading = ({ text = "Loading…" }: { text?: string }) => <div className="loading"><Loader2 className="spin" size={20} /> {text}</div>;
export const Empty = ({ text, icon }: { text: string; icon?: ReactNode }) => <div className="empty">{icon || <Inbox size={22} />}<span>{text}</span></div>;
export const ErrorBox = ({ text, onRetry }: { text: string; onRetry?: () => void }) => (
  <div className="error-box"><AlertTriangle size={16} /><span>{text}</span>{onRetry && <button className="btn btn-ghost sm" onClick={onRetry}>Retry</button>}</div>
);
export const PageHead = ({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) => (
  <header className="page-head"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1></div>{children && <div className="page-actions">{children}</div>}</header>
);
export function Modal({ title, onClose, children, wide = false }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true">
        <header><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
export function Drawer({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="drawer-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true">
        <header><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></header>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}
export const Field = ({ label: l, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="field"><span>{l}</span>{children}{hint && <small>{hint}</small>}</label>
);
export const KV = ({ k, v }: { k: string; v: ReactNode }) => <div className="kv"><span>{k}</span><b>{v ?? "—"}</b></div>;

export type Range = { range: string; from?: string; to?: string };
export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const opts = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["custom", "Custom"]];
  return (
    <div className="range">
      <div className="seg">{opts.map(([k, l]) => <button key={k} className={value.range === k ? "on" : ""} onClick={() => onChange({ ...value, range: k })}>{l}</button>)}</div>
      {value.range === "custom" && (
        <span className="range-custom">
          <input type="date" value={value.from || ""} onChange={(e) => onChange({ ...value, from: e.target.value })} aria-label="From" />
          <span>to</span>
          <input type="date" value={value.to || ""} onChange={(e) => onChange({ ...value, to: e.target.value })} aria-label="To" />
        </span>
      )}
    </div>
  );
}
export const rangeQuery = (r: Range) => (r.range === "custom" ? (r.from && r.to ? `range=custom&from=${r.from}&to=${r.to}` : "range=7d") : `range=${r.range}`);
