import { useState, type ReactNode } from "react";
import {
  Activity, BadgePercent, Bell, Car, CircleUserRound, ClipboardList, Gauge, IndianRupee, LifeBuoy, LogOut, Map, Menu,
  Radio, ScrollText, Settings, ShieldCheck, Tags, Users, Wifi, WifiOff, X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useConnection } from "../hooks/useLive";
import { go } from "../hooks/useRoute";

export const NAV = [
  { group: "Operations", items: [
    { path: "/dashboard", label: "Dashboard", icon: Gauge, perm: "dashboard.view" },
    { path: "/live", label: "Live operations", icon: Map, perm: "live.view" },
    { path: "/dispatch", label: "Dispatch & requests", icon: Radio, perm: "rides.view" },
    { path: "/rides", label: "Rides", icon: Activity, perm: "rides.view" },
  ] },
  { group: "People", items: [
    { path: "/captains", label: "Captains", icon: Car, perm: "captains.view" },
    { path: "/customers", label: "Customers", icon: Users, perm: "customers.view" },
    { path: "/support", label: "Support & SOS", icon: LifeBuoy, perm: "support.view" },
    { path: "/notifications", label: "Notifications", icon: Bell, perm: "notifications.send" },
  ] },
  { group: "Business", items: [
    { path: "/pricing", label: "Vehicles & pricing", icon: Tags, perm: "pricing.view" },
    { path: "/finance", label: "Finance & payouts", icon: IndianRupee, perm: "finance.view" },
    { path: "/promotions", label: "Promotions", icon: BadgePercent, perm: "promotions.manage" },
  ] },
  { group: "Administration", items: [
    { path: "/settings", label: "Dispatch settings", icon: Settings, perm: "dispatch.configure" },
    { path: "/admins", label: "Admins & roles", icon: ShieldCheck, perm: "admins.manage" },
    { path: "/audit", label: "Audit log", icon: ScrollText, perm: "audit.view" },
  ] },
];

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const { me, can, logout } = useAuth();
  const conn = useConnection();
  const [open, setOpen] = useState(false);
  if (!me) return null;
  const nav = (p: string) => { go(p); setOpen(false); };
  return (
    <div className="shell">
      {open && <button className="backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <aside className={`side ${open ? "open" : ""}`}>
        <div className="side-brand">
          <svg viewBox="0 0 56 30" aria-hidden="true"><path d="M4 26C9 13 19 6 31 6c10 0 17.5 5 21 12" stroke="#32C6A6" strokeWidth="6.5" fill="none" strokeLinecap="round" /><path d="M17 26c3.4-6 8.4-9 14.2-9 4.4 0 8.2 1.7 11 4.6" stroke="#F4B942" strokeWidth="3.4" fill="none" strokeLinecap="round" /></svg>
          <span><b>TULNAD</b><small>MANAGEMENT</small></span>
          <button className="side-x" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav>
          {NAV.map((g) => {
            const items = g.items.filter((i) => can(i.perm));
            if (!items.length) return null;
            return (
              <div key={g.group} className="nav-group">
                <small>{g.group}</small>
                {items.map(({ path: p, label, icon: Icon }) => (
                  <button key={p} className={path === p || path.startsWith(`${p}/`) ? "on" : ""} onClick={() => nav(p)}><Icon size={17} />{label}</button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="side-foot">
          <span className="kn">ನಮ್ಮ ತುಳುನಾಡು</span>
          <small>Operations console · Coastal Karnataka</small>
        </div>
      </aside>
      <div className="main">
        <header className="top">
          <button className="top-menu" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
          <span className={`conn ${conn}`} title="Live connection">{conn === "open" ? <Wifi size={13} /> : <WifiOff size={13} />}{conn === "open" ? "Live" : conn === "connecting" ? "Connecting…" : "Reconnecting…"}</span>
          {me.admin.region && <span className="region-pill">Region: {me.admin.region}</span>}
          <div className="top-spacer" />
          <button className="me" onClick={() => nav("/profile")}>
            <CircleUserRound size={20} />
            <span><b>{me.admin.name}</b><small>{me.admin.roleLabel}</small></span>
          </button>
          <button className="icon-btn" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={18} /></button>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
export { ClipboardList };
