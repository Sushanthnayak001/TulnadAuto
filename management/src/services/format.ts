export const inr = (n: number | null | undefined) => (n == null ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`);
export const num = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("en-IN"));
export const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;
export const dt = (t: number | null | undefined) => (t ? new Date(t).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");
export const dateOnly = (t: number | null | undefined) => (t ? new Date(t).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const time = (t: number | null | undefined) => (t ? new Date(t).toLocaleTimeString("en-IN", { timeStyle: "short" }) : "—");
export const ago = (t: number | null | undefined) => {
  if (!t) return "—";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
export const dur = (sec: number | null | undefined) => (sec == null ? "—" : sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`);
export const label = (s: string | null | undefined) => (s ? s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : "—");
export const short = (a?: string) => (a || "").split(",")[0];
export const STATUS_TONE: Record<string, string> = {
  REQUEST_RECEIVED: "gold", SCHEDULED: "muted", ACCEPTED: "blue", ARRIVING_AT_PICKUP: "blue", ARRIVED_AT_PICKUP: "teal", CUSTOMER_VERIFIED: "teal",
  RIDE_STARTED: "green", RIDE_COMPLETED: "green", CANCELLED: "red",
  PENDING_VERIFICATION: "gold", APPROVED: "green", ACTIVE: "green", REJECTED: "red", SUSPENDED: "red", DRAFT: "muted",
  OPEN: "gold", IN_PROGRESS: "blue", ESCALATED: "red", RESOLVED: "green", CLOSED: "muted",
  URGENT: "red", HIGH: "gold", NORMAL: "muted", LOW: "muted",
  PENDING: "gold", CONFIRMED: "green", FAILED: "red", REQUESTED: "gold", APPROVED_PENDING_PROVIDER: "blue", COMPLETED: "green",
  MISSING: "muted", EXPIRED: "red", DISABLED: "red", OFFERED: "gold", EXPIRED_OFFER: "muted", CLOSED_OFFER: "muted",
};
export const RIDE_STATUSES = ["REQUEST_RECEIVED", "SCHEDULED", "ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED", "RIDE_STARTED", "RIDE_COMPLETED", "CANCELLED"];
