import { Bell, BellRing, CheckCheck, IndianRupee, Megaphone, ShieldCheck, Star, X } from "lucide-react";
import { useCaptain } from "../context/CaptainContext";

const ICON: Record<string, typeof Bell> = { NEW_RIDE_REQUEST: BellRing, RIDE_ASSIGNED: BellRing, CUSTOMER_CANCELLED: X, EARNINGS_UPDATED: IndianRupee, INCENTIVE: IndianRupee, VERIFICATION_UPDATE: ShieldCheck, ANNOUNCEMENT: Megaphone, NEW_RATING: Star, ACCOUNT_ALERT: Bell };

export function NotificationsPage() {
  const { notifications, unread, markAllRead } = useCaptain();
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  return (
    <div className="page narrow">
      <header className="page-head">
        <div><span className="eyebrow">ಸೂಚನೆಗಳು · NOTIFICATION CENTRE</span><h1>Notifications</h1></div>
        {unread > 0 && <button className="cbtn cbtn-soft" onClick={markAllRead}><CheckCheck size={16} /> Mark all read</button>}
      </header>
      {perm === "default" && <div className="banner info">Allow browser notifications to hear about new ride requests when this tab isn't in front. <button className="link" onClick={() => Notification.requestPermission()}>Allow</button></div>}
      {perm === "denied" && <div className="banner warn">Browser notifications are blocked for this site, so you'll only see alerts while this tab is open.</div>}
      {notifications.length === 0 && <div className="card empty">You're all caught up.</div>}
      <ul className="notes">
        {notifications.map((n) => {
          const Icon = ICON[n.type] || Bell;
          return (
            <li key={n.id} className={n.read ? "" : "unread"}>
              <span className={`note-icon n-${n.type.toLowerCase()}`}><Icon size={16} /></span>
              <div><b>{n.title}</b><p>{n.body}</p><small>{new Date(n.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small></div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
