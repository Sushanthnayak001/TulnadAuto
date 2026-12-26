// Typed client for the TULNAD API (served under /api; proxied by Vite in development).
// The session lives in an HttpOnly cookie, so no token is ever handled in JavaScript.

export type User = { id: string; name: string; mobile: string; email: string; memberSince: number };
export type PlaceCategory = "Home" | "Office" | "Favourite" | "Other";
export type SavedPlace = {
  id: string;
  name: string;
  address: string;
  category: PlaceCategory;
  lat: number | null;
  lng: number | null;
  photoUrl: string | null;
  createdAt: number;
  updatedAt: number;
};
export type PlaceInput = Pick<SavedPlace, "name" | "address" | "category" | "lat" | "lng">;

export const PLACE_CATEGORIES: PlaceCategory[] = ["Home", "Office", "Favourite", "Other"];
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown, contentType?: string): Promise<T> {
  const headers: Record<string, string> = { "X-Tulnad-Client": "web" };
  let payload: BodyInit | undefined;
  if (body instanceof Blob) {
    payload = body;
    headers["Content-Type"] = contentType || body.type;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "Can't reach the Tulnad server. Check your connection and try again.");
  }
  const data = (res.headers.get("content-type") || "").includes("json") ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status}).`);
  return data as T;
}

export type EmergencyContact = { name: string; mobile: string };
export type Preferences = { emergencyContacts: EmergencyContact[] };

export const api = {
  me: () => request<{ user: User }>("GET", "/api/auth/me").then((r) => r.user),
  register: (input: { name: string; mobile: string; email: string; password: string }) =>
    request<{ user: User }>("POST", "/api/auth/register", input).then((r) => r.user),
  login: (email: string, password: string) =>
    request<{ user: User }>("POST", "/api/auth/login", { email, password }).then((r) => r.user),
  requestOtp: (mobile: string) => request<{ sent: boolean; demoCode?: string }>("POST", "/api/auth/otp/request", { mobile }),
  verifyOtp: (mobile: string, code: string) =>
    request<{ user: User }>("POST", "/api/auth/otp/verify", { mobile, code }).then((r) => r.user),
  logout: () => request<{ ok: true }>("POST", "/api/auth/logout"),
  updateMe: (input: { name: string; mobile: string; email: string }) =>
    request<{ user: User }>("PATCH", "/api/me", input).then((r) => r.user),
  forgotPassword: (mobile: string) => request<{ sent: boolean; demoCode?: string }>("POST", "/api/auth/password/forgot", { mobile }),
  resetPassword: (mobile: string, code: string, password: string) => request<{ ok: true }>("POST", "/api/auth/password/reset", { mobile, code, password }),
  changePassword: (current: string, password: string) => request<{ ok: true }>("POST", "/api/me/password", { current, password }),
  preferences: () => request<{ preferences: Preferences }>("GET", "/api/me/preferences").then((r) => r.preferences),
  savePreferences: (p: Preferences) => request<{ preferences: Preferences }>("PUT", "/api/me/preferences", p).then((r) => r.preferences),

  listPlaces: () => request<{ places: SavedPlace[] }>("GET", "/api/places").then((r) => r.places),
  createPlace: (input: PlaceInput) => request<{ place: SavedPlace }>("POST", "/api/places", input).then((r) => r.place),
  updatePlace: (id: string, input: Partial<PlaceInput>) =>
    request<{ place: SavedPlace }>("PATCH", `/api/places/${id}`, input).then((r) => r.place),
  deletePlace: (id: string) => request<{ ok: true }>("DELETE", `/api/places/${id}`),
  uploadPhoto: (id: string, file: Blob) =>
    request<{ place: SavedPlace }>("PUT", `/api/places/${id}/photo`, file, file.type).then((r) => r.place),
  removePhoto: (id: string) => request<{ place: SavedPlace }>("DELETE", `/api/places/${id}/photo`).then((r) => r.place),
};

/** Client-side photo check (the server re-validates). Returns an error message, or null if OK. */
export async function validatePhoto(file: File): Promise<string | null> {
  const extOk = /\.(jpe?g|png|webp)$/i.test(file.name);
  if (!PHOTO_TYPES.includes(file.type) && !extOk) return "Please choose a JPG, JPEG, PNG or WebP photo.";
  if (file.type && !PHOTO_TYPES.includes(file.type)) return "Please choose a JPG, JPEG, PNG or WebP photo.";
  if (file.size > MAX_PHOTO_BYTES) return `That photo is ${(file.size / 1048576).toFixed(1)} MB. The limit is 8 MB.`;
  if (file.size < 64) return "That photo file looks empty or damaged.";
  const ok = await new Promise<boolean>((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img.naturalWidth > 0); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
    img.src = url;
  });
  return ok ? null : "That file couldn't be opened as an image. Try another photo.";
}

/** Some phones report an empty MIME type; infer it from the extension so the server accepts it. */
export function withImageType(file: File): Blob {
  if (PHOTO_TYPES.includes(file.type)) return file;
  const ext = file.name.split(".").pop()?.toLowerCase();
  const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return new Blob([file], { type });
}

/* ------------------------------ Bookings ------------------------------ */

export type BookingStatus =
  | "SCHEDULED" | "REQUEST_RECEIVED" | "ACCEPTED" | "ARRIVING_AT_PICKUP" | "ARRIVED_AT_PICKUP"
  | "CUSTOMER_VERIFIED" | "RIDE_STARTED" | "RIDE_COMPLETED" | "CANCELLED";
export type GeoPoint = { address: string; lat: number; lng: number };
export type FareBreakdownView = { baseFare: number; distanceCharge: number; timeCharge: number; platformFee: number; stopsFee: number; estimatedTotal: number; waitingCharge?: number; surcharge?: number; multiplier?: number; minFareAdjustment?: number };
export type Booking = {
  id: string;
  code: string;
  status: BookingStatus;
  vehicle: string;
  pickup: GeoPoint;
  destination: GeoPoint;
  stops: string[];
  estimate: { distanceKm: number; durationMin: number; fare: number; breakdown: FareBreakdownView };
  final: { distanceKm: number; durationMin: number; fare: number; breakdown: FareBreakdownView } | null;
  paymentMethod: string;
  paymentStatus: string;
  instructions: string;
  scheduledFor: number | null;
  createdAt: number;
  acceptedAt: number | null;
  arrivedAt: number | null;
  startedAt: number | null;
  completedAt: number | null;
  cancelledAt: number | null;
  cancelledBy: "customer" | "captain" | "system" | "admin" | null;
  promoCode: string | null;
  discount: number;
  finalPayable: number | null;
  waitingMin: number | null;
  cancelReason: string | null;
  cancelFee: number;
  rating: number | null;
  feedback: string | null;
  otp: string | null;
  captain: null | {
    name: string;
    rating: number | null;
    ratingCount: number;
    photoUrl: string | null;
    maskedPhone: string;
    vehicle: { category: string; model: string; colour: string; regNumber: string } | null;
    location: { lat: number; lng: number; heading: number | null; accuracy: number | null; at: number } | null;
  };
  searching: { since: number; timeoutSec: number } | null;
  timeline: { status: string; actor: string; note: string | null; at: number }[];
  cancelReasons: string[];
  freeCancelSec: number;
  cancelFeeAmount: number;
};
export type BookingInput = {
  vehicle: string;
  pickup: GeoPoint;
  destination: GeoPoint;
  stops: GeoPoint[];
  paymentMethod: string;
  instructions?: string;
  routeDistanceKm?: number;
  routeDurationMin?: number;
  scheduledFor?: number;
  requestKey: string;
  promoCode?: string;
};
export type ChatMessage = { id: number; bookingId?: string; sender: "customer" | "captain"; body: string; createdAt: number };
export type AppNotification = { id: number; type: string; title: string; body: string; data: Record<string, unknown>; read: boolean; createdAt: number };

export const ACTIVE_BOOKING_STATUSES: BookingStatus[] = ["SCHEDULED", "REQUEST_RECEIVED", "ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED", "RIDE_STARTED"];

export const bookingsApi = {
  create: (input: BookingInput) => request<{ booking: Booking; duplicate: boolean }>("POST", "/api/bookings", input),
  list: () => request<{ bookings: Booking[] }>("GET", "/api/bookings").then((r) => r.bookings),
  active: () => request<{ booking: Booking | null }>("GET", "/api/bookings/active").then((r) => r.booking),
  get: (id: string) => request<{ booking: Booking }>("GET", `/api/bookings/${id}`).then((r) => r.booking),
  cancel: (id: string, reason: string) => request<{ booking: Booking }>("POST", `/api/bookings/${id}/cancel`, { reason }).then((r) => r.booking),
  rate: (id: string, rating: number, feedback: string) => request<{ booking: Booking }>("POST", `/api/bookings/${id}/rate`, { rating, feedback }).then((r) => r.booking),
  messages: (id: string) => request<{ messages: ChatMessage[] }>("GET", `/api/bookings/${id}/messages`).then((r) => r.messages),
  sendMessage: (id: string, body: string) => request<{ message: ChatMessage }>("POST", `/api/bookings/${id}/messages`, { body }).then((r) => r.message),
};
export const notificationsApi = {
  list: () => request<{ notifications: AppNotification[]; unread: number }>("GET", "/api/notifications"),
  markAllRead: () => request<{ ok: true }>("POST", "/api/notifications/read", { all: true }),
};

/* ------------------------------ Pricing, quotes, promotions, support ------------------------------ */

export type PricingRule = { key: string; label: string; description: string; capacity: number; baseFare: number; perKm: number; perMin: number; minFare: number; waitingPerMin: number; freeWaitingMin: number; cancelFee: number; surgeMultiplier: number };
export type Quote = {
  vehicle: string; distanceKm: number; durationMin: number; serviceArea: string | null;
  /** "route": the Google Maps route you saw; "estimate": straight-line based, because no usable route was available. */
  distanceSource: "route" | "estimate";
  serviceable: boolean; coverageMessage: string | null;
  fare: FareBreakdownView & { waitingCharge?: number; surcharge?: number; multiplier?: number; minFareAdjustment?: number; surcharges?: { label: string; multiplier: number }[]; stopFeeEach?: number };
  promoCode: string | null; discount: number; payable: number; promoError: string | null;
};
export type LivePromotion = { code: string; description: string; discountType: "PERCENT" | "FLAT"; value: number; minFare: number; maxDiscount: number | null; endsAt: number | null; vehicles: string[]; eligibility: string };
export type SupportCase = { id: number; code: string; category: string; subject: string; message: string; status: string; bookingId: string | null; resolution: string | null; createdAt: number; updatedAt: number; updates: { kind: string; body: string | null; at: number }[] };

export type WalletTransaction = { id: number; bookingId: string | null; type: "TOPUP" | "RIDE_PAYMENT" | "REFUND" | "ADJUSTMENT"; amount: number; description: string; reference: string | null; createdAt: number };
export type WalletState = { balance: number; topUpAvailable: boolean; topUpNote: string; transactions: WalletTransaction[] };

export const platformApi = {
  wallet: () => request<{ wallet: WalletState }>("GET", "/api/wallet").then((r) => r.wallet),
  pickupEtas: (lat: number, lng: number) => request<{ etas: Record<string, number | null> }>("GET", `/api/captains/eta?lat=${lat}&lng=${lng}`).then((r) => r.etas),
  pricing: () => request<{ categories: PricingRule[]; platformFee: number; stopFee: number }>("GET", "/api/pricing"),
  quote: (body: Omit<BookingInput, "requestKey" | "paymentMethod"> & { promoCode?: string }) => request<{ quote: Quote }>("POST", "/api/bookings/quote", body).then((r) => r.quote),
  promotions: () => request<{ promotions: LivePromotion[] }>("GET", "/api/promotions/active").then((r) => r.promotions),
  cases: () => request<{ cases: SupportCase[]; categories: string[] }>("GET", "/api/support/cases"),
  createCase: (body: { category: string; subject: string; message: string; bookingId?: string }) => request<{ case: { id: number; code: string } }>("POST", "/api/support/cases", body).then((r) => r.case),
  sos: (body: { note?: string; lat?: number; lng?: number }) => request<{ recorded: boolean; caseCode: string; message: string }>("POST", "/api/sos", body),
};
