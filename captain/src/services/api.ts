export type SupportCase = { id: number; code: string; category: string; subject: string; message: string; status: string; bookingId: string | null; resolution: string | null; createdAt: number; updatedAt: number; updates: { kind: string; body: string | null; at: number }[] };
// Typed client for the shared TULNAD backend's captain API.
// The captain session is an HttpOnly cookie (tulnad_csid), separate from the customer session.
import type { Captain, ChatMessage, Dashboard, Earnings, Meta, Notification, Offer, OpenRequest, Presence, Ride } from "../types";

export class ApiError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const h: Record<string, string> = { "X-Tulnad-Client": "web", ...headers };
  let payload: BodyInit | undefined;
  if (body instanceof Blob) {
    payload = body;
    h["Content-Type"] = body.type;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers: h, body: payload, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Can't reach Tulnad. Check your internet connection.");
  }
  const data = (res.headers.get("content-type") || "").includes("json") ? await res.json() : null;
  if (!res.ok) {
    const { error, ...extra } = data || {};
    throw new ApiError(res.status, error || `Request failed (${res.status}).`, extra);
  }
  return data as T;
}

export type Fix = { lat: number; lng: number; accuracy: number | null; heading: number | null; speed: number | null; timestamp: number };

export const api = {
  meta: () => request<Meta>("GET", "/api/captain/meta"),
  requestOtp: (mobile: string, purpose: "register" | "login" | "reset") => request<{ sent: boolean; demoCode?: string }>("POST", "/api/captain/otp/request", { mobile, purpose }),
  register: (input: Record<string, string>) => request<{ captain: Captain }>("POST", "/api/captain/register", input).then((r) => r.captain),
  login: (email: string, password: string, remember: boolean) => request<{ captain: Captain }>("POST", "/api/captain/login", { email, password, remember }).then((r) => r.captain),
  verifyOtp: (mobile: string, code: string, remember: boolean) => request<{ captain: Captain }>("POST", "/api/captain/otp/verify", { mobile, code, remember }).then((r) => r.captain),
  resetPassword: (mobile: string, code: string, password: string) => request<{ ok: true }>("POST", "/api/captain/password/reset", { mobile, code, password }),
  logout: () => request<{ ok: true }>("POST", "/api/captain/logout"),

  me: () => request<{ captain: Captain }>("GET", "/api/captain/me").then((r) => r.captain),
  updateMe: (input: { address?: string; city?: string; language?: string }) => request<{ captain: Captain }>("PATCH", "/api/captain/me", input).then((r) => r.captain),
  saveVehicle: (input: { category: string; regNumber: string; model: string; colour: string }) => request<{ captain: Captain }>("PUT", "/api/captain/vehicle", input).then((r) => r.captain),
  saveVerification: (input: { licenceNumber: string; idType: string; idNumber: string; panNumber: string }) => request<{ captain: Captain }>("PATCH", "/api/captain/verification", input).then((r) => r.captain),
  uploadDocument: (type: string, file: Blob) => request<{ captain: Captain }>("PUT", `/api/captain/documents/${type}`, file).then((r) => r.captain),
  submitApplication: () => request<{ captain: Captain }>("POST", "/api/captain/application/submit").then((r) => r.captain),

  dashboard: () => request<Dashboard>("GET", "/api/captain/dashboard"),
  setAvailability: (online: boolean, location?: Fix) => request<{ presence: Presence }>("POST", "/api/captain/availability", { online, location }).then((r) => r.presence),
  sendLocation: (fix: Fix) => request<{ ok: true; at: number }>("POST", "/api/captain/location", fix),
  availabilityHistory: () => request<{ sessions: { onlineAt: number; offlineAt: number | null; reason: string | null; minutes: number }[]; todayMinutes: number; weekMinutes: number }>("GET", "/api/captain/availability/history"),

  offers: () => request<{ offers: Offer[] }>("GET", "/api/captain/offers").then((r) => r.offers),
  acceptOffer: (id: string) => request<{ ride: Ride }>("POST", `/api/captain/offers/${id}/accept`).then((r) => r.ride),
  rejectOffer: (id: string, reason?: string) => request<{ ok: true }>("POST", `/api/captain/offers/${id}/reject`, { reason }),

  openRequests: () => request<{ requests: OpenRequest[]; radiusKm: number }>("GET", "/api/captain/requests/open"),
  claimRequest: (bookingId: string) => request<{ ride: Ride }>("POST", `/api/captain/requests/${bookingId}/accept`).then((r) => r.ride),
  activeRide: () => request<{ ride: Ride | null }>("GET", "/api/captain/rides/active").then((r) => r.ride),
  rides: (status?: "completed" | "cancelled") => request<{ rides: Ride[] }>("GET", `/api/captain/rides${status ? `?status=${status}` : ""}`).then((r) => r.rides),
  ride: (id: string) => request<{ ride: Ride }>("GET", `/api/captain/rides/${id}`).then((r) => r.ride),
  arrived: (id: string) => request<{ ride: Ride }>("POST", `/api/captain/rides/${id}/arrived`).then((r) => r.ride),
  verifyTripOtp: (id: string, otp: string) => request<{ ride: Ride }>("POST", `/api/captain/rides/${id}/verify-otp`, { otp }).then((r) => r.ride),
  startRide: (id: string) => request<{ ride: Ride }>("POST", `/api/captain/rides/${id}/start`).then((r) => r.ride),
  completeRide: (id: string) => request<{ ride: Ride }>("POST", `/api/captain/rides/${id}/complete`).then((r) => r.ride),
  cancelRide: (id: string, reason: string) => request<{ ride: Ride }>("POST", `/api/captain/rides/${id}/cancel`, { reason }).then((r) => r.ride),
  messages: (id: string) => request<{ messages: ChatMessage[] }>("GET", `/api/captain/rides/${id}/messages`).then((r) => r.messages),
  sendMessage: (id: string, body: string) => request<{ message: ChatMessage }>("POST", `/api/captain/rides/${id}/messages`, { body }).then((r) => r.message),

  earnings: () => request<Earnings>("GET", "/api/captain/earnings"),
  ratings: () => request<{ rating: number | null; count: number; distribution: { stars: number; count: number }[]; feedback: { code: string; rating: number; feedback: string | null; ratedAt: number; customer: string }[] }>("GET", "/api/captain/ratings"),
  notifications: () => request<{ notifications: Notification[]; unread: number }>("GET", "/api/captain/notifications"),
  markRead: (ids: number[] | "all") => request<{ ok: true }>("POST", "/api/captain/notifications/read", ids === "all" ? { all: true } : { ids }),
  sos: (note: string) => request<{ recorded: boolean; emergencyNumber: string; message: string }>("POST", "/api/captain/sos", { note }),
  supportTickets: () => request<{ tickets: SupportCase[] }>("GET", "/api/captain/support"),
  createTicket: (subject: string, message: string, category = "OTHER") => request<{ ticket: { id: number; code: string } }>("POST", "/api/captain/support", { subject, message, category }),
};

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const DOC_TYPES = [...PHOTO_TYPES, "application/pdf"];

/** Client-side check before upload (the server re-validates contents). */
export function validateUpload(file: File, imageOnly: boolean): string | null {
  const allowed = imageOnly ? PHOTO_TYPES : DOC_TYPES;
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const extOk = imageOnly ? ["jpg", "jpeg", "png", "webp"].includes(ext) : ["jpg", "jpeg", "png", "webp", "pdf"].includes(ext);
  if (!allowed.includes(file.type) && !extOk) return imageOnly ? "Please choose a JPG, PNG or WebP photo." : "Please choose a JPG, PNG, WebP or PDF file.";
  const max = imageOnly ? 8 : 10;
  if (file.size > max * 1048576) return `That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${max} MB.`;
  if (file.size < 64) return "That file looks empty or damaged.";
  return null;
}
export function withType(file: File): Blob {
  if (DOC_TYPES.includes(file.type)) return file;
  const ext = file.name.split(".").pop()?.toLowerCase();
  const type = ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return new Blob([file], { type });
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
