export type CaptainStatus = "DRAFT" | "PENDING_VERIFICATION" | "APPROVED" | "ACTIVE" | "REJECTED" | "SUSPENDED";
/** Vehicle categories are managed in the Management website; these three are the defaults. */
export type VehicleType = "Tulnad Bike" | "Tulnad Auto" | "Tulnad Car" | (string & {});
export type LatLng = { lat: number; lng: number };
export type GeoPoint = LatLng & { address: string };

export type CaptainDocument = {
  type: string;
  label: string;
  imageOnly: boolean;
  required: boolean;
  status: "MISSING" | "PENDING" | "APPROVED" | "REJECTED";
  note: string | null;
  mime: string | null;
  uploadedAt: number | null;
  url: string | null;
};
export type Presence = { online: boolean; location: (LatLng & { accuracy: number | null; heading: number | null; at: number }) | null; locationFresh: boolean };
export type Captain = {
  id: string;
  name: string;
  mobile: string;
  email: string;
  address: string;
  city: string;
  language: string;
  status: CaptainStatus;
  statusReason: string | null;
  mobileVerified: boolean;
  licenceNumber: string | null;
  idType: string | null;
  idLast4: string | null;
  panLast4: string | null;
  rating: number | null;
  ratingCount: number;
  createdAt: number;
  submittedAt: number | null;
  approvedAt: number | null;
  vehicle: { category: VehicleType; regNumber: string; model: string; colour: string; updatedAt: number } | null;
  photoUrl: string | null;
  documents: CaptainDocument[];
  missing: string[];
  canWork: boolean;
  presence: Presence;
};
export type Meta = {
  languages: string[];
  cities: string[];
  idTypes: string[];
  vehicleTypes: VehicleType[];
  vehicleCategories?: { key: string; label: string; description: string; capacity: number; requiresPermit: boolean }[];
  supportCategories?: string[];
  documents: { type: string; label: string; imageOnly: boolean; requiredFor: VehicleType[] }[];
  offerTimeoutSec: number;
  commissionRate: number;
};
export type Offer = {
  id: string;
  status: string;
  bookingId: string;
  code: string;
  vehicle: VehicleType;
  pickup: GeoPoint;
  destination: GeoPoint;
  stops: string[];
  /** Exact stop coordinates (null only on old bookings that stored text). */
  stopPoints?: StopPoint[];
  distanceToPickupKm: number;
  etaToPickupMin: number;
  tripDistanceKm: number;
  tripDurationMin: number;
  estFare: number;
  estEarning: number;
  payment: "Cash" | "Online";
  instructions: string;
  offeredAt: number;
  expiresAt: number;
  timeoutSec: number;
};
export type RideStatus =
  | "REQUEST_RECEIVED" | "ACCEPTED" | "ARRIVING_AT_PICKUP" | "ARRIVED_AT_PICKUP" | "CUSTOMER_VERIFIED"
  | "RIDE_STARTED" | "RIDE_COMPLETED" | "CANCELLED" | "REASSIGNED" | "UNASSIGNED";
export type Fare = { baseFare: number; distanceCharge: number; timeCharge: number; platformFee: number; stopsFee: number; estimatedTotal: number };
export type Ride = {
  id: string;
  code: string;
  status: RideStatus;
  assignedToYou: boolean;
  vehicle?: VehicleType;
  pickup?: GeoPoint;
  destination?: GeoPoint;
  stops?: string[];
  stopPoints?: StopPoint[];
  estimate?: { distanceKm: number; durationMin: number; fare: number; breakdown: Fare };
  final?: { distanceKm: number; durationMin: number; fare: number; breakdown: Fare } | null;
  paymentMethod?: string;
  paymentStatus?: string;
  instructions?: string;
  createdAt?: number;
  acceptedAt?: number | null;
  arrivedAt?: number | null;
  startedAt?: number | null;
  completedAt?: number | null;
  cancelledAt?: number | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  cancelFee?: number;
  rating?: number | null;
  feedback?: string | null;
  customer?: { name: string; maskedPhone: string } | null;
  earning?: { gross: number; platformFee: number; commission: number; net: number; final: boolean };
  otpLockedUntil?: number | null;
  arrivalRadiusM?: number;
  timeline?: { status: string; actor: string; note: string | null; at: number }[];
  cancelReasons?: string[];
};
export type Notification = { id: number; type: string; title: string; body: string; data: Record<string, unknown>; read: boolean; createdAt: number };
export type Wallet = { balance: number; pending: number; owedToTulnad: number; settled: number };
export type Incentive = { id: string; title: string; description: string; period: "day" | "week"; target: number; bonus: number; count: number; achieved: boolean; paid: boolean; periodStart: number };
export type Dashboard = {
  todayEarnings: number;
  todayRides: number;
  totalRides: number;
  rating: number | null;
  ratingCount: number;
  onlineMinutesToday: number;
  weeklyEarnings: number;
  wallet: Wallet;
  incentives: Incentive[];
};
export type PeriodTotals = { rides: number; gross: number; commission: number; platformFees: number; net: number; incentives: number; compensation: number; total: number; distanceKm: number };
export type Earnings = {
  summary: { today: PeriodTotals; week: PeriodTotals; month: PeriodTotals };
  daily: { day: number; net: number; rides: number }[];
  rides: { code: string; completedAt: number; vehicle: string; payment: string; distanceKm: number; durationMin: number; gross: number; commission: number; platformFee: number; net: number }[];
  transactions: { id: number; type: string; amount: number; description: string; bookingCode: string | null; createdAt: number }[];
  payouts: { id: string; amount: number; method: string; reference: string; status: string; createdAt: number }[];
  wallet: Wallet;
  incentives: Incentive[];
  commissionRate: number;
  platformFee: number;
};
export type ChatMessage = { id: number; bookingId?: string; sender: "customer" | "captain"; body: string; createdAt: number };

/** A searching request visible on the open-requests board (any distance). */
export type OpenRequest = {
  bookingId: string;
  code: string;
  vehicle: VehicleType;
  pickup: GeoPoint;
  destination: GeoPoint;
  stops: string[];
  /** Exact stop coordinates (null only on old bookings that stored text). */
  stopPoints?: StopPoint[];
  distanceToPickupKm: number;
  straightLineKm: number;
  etaToPickupMin: number;
  tripDistanceKm: number;
  tripDurationMin: number;
  estFare: number;
  estEarning: number;
  payment: "Cash" | "Online";
  instructions: string;
  requestedAt: number;
  radiusKm: number;
  outsideRadius: boolean;
  offeredToYou: { offerId: string; expiresAt: number } | null;
};

export type StopPoint = { address: string; lat: number | null; lng: number | null };
