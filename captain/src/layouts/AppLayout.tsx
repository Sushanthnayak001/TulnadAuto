import { useState, type ReactNode } from "react";
import {
  Bell, CircleHelp, FileClock, Gauge, History, Loader2, LogOut, Menu, Power, Star, UserRound, Wallet, Wifi, WifiOff, X,
} from "lucide-react";
import { useCaptain, POOR_ACCURACY_M } from "../context/CaptainContext";
import { Brand, statusLabel } from "../components/Common";
import { navigate } from "../App";
import coast from "../assets/culture/panambur.webp";

const NAV = [
  { path: "/dashboard", label: "Dashboard", icon: Gauge },
  { path: "/rides", label: "Ride History", icon: History },
  { path: "/earnings", label: "Earnings & Wallet", icon: Wallet },
  { path: "/ratings", label: "Ratings & Feedback", icon: Star },
  { path: "/notifications", label: "Notifications", icon: Bell },
  { path: "/profile", label: "Profile & Documents", icon: UserRound },
  { path: "/support", label: "Help, Support & SOS", icon: CircleHelp },
];

export function AppLayout({ route, children }: { route: string; children: ReactNode }) {
  const { captain, presence, connection, unread, logout, toasts, dismissToast, gps, activeRide } = useCaptain();
  const [open, setOpen] = useState(false);
  if (!captain) return null;
  const go = (p: string) => { navigate(p); setOpen(false); };
  return (
    <div className="shell">
      {open && <button className="shell-backdrop" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <aside className={`side ${open ? "open" : ""}`}>
        <div className="side-top"><Brand /><button className="side-close" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button></div>
        <nav>
          {NAV.map(({ path, label, icon: Icon }) => (
            <button key={path} className={route === path || (path === "/dashboard" && route === "/status") ? "active" : ""} onClick={() => go(path)}>
              <Icon size={18} /> <span>{label}</span>
              {path === "/notifications" && unread > 0 && <i className="nav-badge">{unread}</i>}
            </button>
          ))}
          {!captain.canWork && <button className={route === "/status" ? "active" : ""} onClick={() => go("/status")}><FileClock size={18} /> <span>Application status</span></button>}
        </nav>
        <div className="side-art" style={{ backgroundImage: `linear-gradient(180deg, rgba(9,47,48,0) 0%, rgba(9,47,48,.85) 70%), url(${coast})` }}>
          <b>ನಮ್ಮ ಊರು, ನಮ್ಮ ಸವಾರಿ</b>
          <small>Drive with Tulunad's own ride platform</small>
        </div>
        <button className="side-logout" onClick={logout}><LogOut size={17} /> Log out</button>
      </aside>

      <div className="main">
        <header className="top">
          <button className="top-menu" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
          <div className="top-status">
            <span className={`pill ${connection === "open" ? "ok" : "warn"}`} title="Live connection to Tulnad">
              {connection === "open" ? <Wifi size={13} /> : <WifiOff size={13} />} {connection === "open" ? "Connected" : connection === "connecting" ? "Connecting…" : "Reconnecting…"}
            </span>
            {gps.tracking && (
              <span className={`pill ${gps.error ? "bad" : gps.fix && gps.fix.accuracy !== null && gps.fix.accuracy > POOR_ACCURACY_M ? "warn" : "ok"}`} title={gps.error || "Live GPS"}>
                GPS {gps.error ? "problem" : gps.fix ? `±${Math.round(gps.fix.accuracy ?? 0)} m` : "…"}
              </span>
            )}
          </div>
          {captain.canWork && <OnlineToggle />}
          <button className="top-bell" onClick={() => navigate("/notifications")} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
            <Bell size={19} />{unread > 0 && <i>{unread > 9 ? "9+" : unread}</i>}
          </button>
          <button className="top-me" onClick={() => navigate("/profile")}>
            {captain.photoUrl ? <img src={captain.photoUrl} alt="" /> : <span>{captain.name[0]}</span>}
            <span className="top-me-text"><b>{captain.name.split(" ")[0]}</b><small className={`st-${captain.status.toLowerCase()}`}>{statusLabel[captain.status]}</small></span>
          </button>
        </header>
        {presence?.online && !activeRide && gps.error && <div className="banner bad">{gps.error}</div>}
        <main className="content">{children}</main>
      </div>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}><span>{t.text}</span><button onClick={() => dismissToast(t.id)} aria-label="Dismiss"><X size={14} /></button></div>)}
      </div>
    </div>
  );
}

export function OnlineToggle() {
  const { presence, goOnline, goOffline, busyAvailability, activeRide } = useCaptain();
  const online = Boolean(presence?.online);
  return (
    <button
      className={`online-toggle ${online ? "on" : ""}`}
      onClick={() => (online ? goOffline() : goOnline())}
      disabled={busyAvailability || (online && Boolean(activeRide))}
      title={online && activeRide ? "Finish your current ride before going offline" : undefined}
      aria-pressed={online}
    >
      <span className="online-knob">{busyAvailability ? <Loader2 size={14} className="spin" /> : <Power size={14} />}</span>
      <b>{online ? "ONLINE" : "GO ONLINE"}</b>
    </button>
  );
}
