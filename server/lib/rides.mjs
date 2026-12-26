// Ride engine: bookings, nearby-captain matching, offers, atomic assignment,
// validated status transitions, live GPS, cancellation, final fare and captain earnings.
//
// Booking status flow (validated server-side; clients can only *request* transitions):
//   SCHEDULED → REQUEST_RECEIVED → ACCEPTED → ARRIVING_AT_PICKUP → ARRIVED_AT_PICKUP
//            → CUSTOMER_VERIFIED → RIDE_STARTED → RIDE_COMPLETED
//   Any state before RIDE_STARTED → CANCELLED (customer / system).
//   Captain cancellation before RIDE_STARTED returns the booking to REQUEST_RECEIVED for re-dispatch.
import crypto from "node:crypto";
import { config } from "./config.mjs";
import { sql, tx } from "./db.mjs";
import { HttpError, now, cleanText, cleanCoords, maskMobile } from "./http.mjs";
import { newId } from "./auth.mjs";
import { emit, broadcast } from "./realtime.mjs";
import { notify } from "./notifications.mjs";
import { haversineKm, estimateRoad, PLATFORM_FEE, CITY_SPEED_KMH, ROAD_FACTOR } from "../../shared/fare.js";
import { quoteFare, requireEnabledCategory, areaFor, getCategoryRow, enabledCategoryKeys } from "./pricing.mjs";
import * as promos from "./promotions.mjs";
import { WALLET_METHOD, walletBalance, debitRide } from "./wallet.mjs";

export const ACTIVE_STATUSES = ["ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED", "RIDE_STARTED"];
export const OPEN_STATUSES = ["SCHEDULED", "REQUEST_RECEIVED", ...ACTIVE_STATUSES];
export const ELIGIBLE_CAPTAIN_STATUSES = ["APPROVED", "ACTIVE"];
const CANCELLABLE_BY_CUSTOMER = ["SCHEDULED", "REQUEST_RECEIVED", "ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"];
const CANCELLABLE_BY_CAPTAIN = ["ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"];
const OTP_VISIBLE = ["ACCEPTED", "ARRIVING_AT_PICKUP", "ARRIVED_AT_PICKUP"];
const PAYMENT_METHODS = ["UPI (GPay, PhonePe, Paytm)", "Debit / Credit Card", "Tulnad Wallet", "Cash to Captain"];
export const CUSTOMER_CANCEL_REASONS = ["Changed my plans", "Captain is taking too long", "Booked by mistake", "Found another ride", "Wrong pickup location", "Other"];
export const CAPTAIN_CANCEL_REASONS = ["Customer not at pickup", "Customer asked me to cancel", "Vehicle problem", "Pickup location unreachable", "Safety concern", "Other"];

const inList = (arr) => arr.map((s) => `'${s}'`).join(",");
const round1 = (n) => Math.round(n * 10) / 10;
const isCash = (method) => String(method).startsWith("Cash");
const pt = (lat, lng) => ({ lat, lng });
export const captainNet = (fare, fee = config.ride.platformFee) => Math.max(0, Math.round((fare - fee) * (1 - config.ride.commissionRate)));
/** Platform fee of a booking: recorded at completion; NULL on rides completed before it was configurable (fixed ₹5 then). */
export const feeOf = (b) => (b.platform_fee != null ? Number(b.platform_fee) : b.final_fare != null ? PLATFORM_FEE : config.ride.platformFee);

/* ------------------------------------------------------------------ */
/* Lookups                                                            */
/* ------------------------------------------------------------------ */

export const getBooking = async (id) => await sql("SELECT * FROM bookings WHERE id = ?").get(id) || null;
export const activeBookingForCaptain = async (captainId) =>
  await sql(`SELECT * FROM bookings WHERE captain_id = ? AND status IN (${inList(ACTIVE_STATUSES)}) ORDER BY accepted_at DESC LIMIT 1`).get(captainId) || null;
export const openBookingForCustomer = async (customerId) =>
  await sql(`SELECT * FROM bookings WHERE customer_id = ? AND status IN (${inList(OPEN_STATUSES)}) ORDER BY created_at DESC LIMIT 1`).get(customerId) || null;
const presenceOf = async (captainId) => await sql("SELECT * FROM captain_presence WHERE captain_id = ?").get(captainId) || null;

async function addEvent(bookingId, status, actor, note = null) {
  await sql("INSERT INTO booking_events (booking_id, status, actor, note, at) VALUES (?, ?, ?, ?, ?)").run(bookingId, status, actor, note, now());
}

/* ------------------------------------------------------------------ */
/* Views (what each role is allowed to see)                           */
/* ------------------------------------------------------------------ */

async function timeline(bookingId, { includeDispatch = false } = {}) {
  return (await sql("SELECT status, actor, note, at FROM booking_events WHERE booking_id = ? ORDER BY id").all(bookingId))
    .filter((e) => includeDispatch || !["OFFERED", "OFFER_EXPIRED", "OFFER_REJECTED"].includes(e.status));
}
function fareSummary(b) {
  return {
    estimate: { distanceKm: b.est_distance_km, durationMin: b.est_duration_min, fare: b.est_fare, breakdown: JSON.parse(b.est_fare_json) },
    final: b.final_fare == null ? null : {
      distanceKm: b.final_distance_km,
      durationMin: b.final_duration_min,
      fare: b.final_fare,
      breakdown: JSON.parse(b.final_fare_json),
    },
  };
}
function common(b) {
  return {
    id: b.id,
    code: b.code,
    status: b.status,
    vehicle: b.vehicle,
    pickup: { address: b.pickup_address, lat: b.pickup_lat, lng: b.pickup_lng },
    destination: { address: b.drop_address, lat: b.drop_lat, lng: b.drop_lng },
    stops: stopsOf(b).map((s) => s.address),
    stopPoints: stopsOf(b),
    ...fareSummary(b),
    paymentMethod: b.payment_method,
    paymentStatus: b.payment_status,
    instructions: b.instructions,
    scheduledFor: b.scheduled_for,
    promoCode: b.promo_code,
    discount: b.discount,
    finalPayable: b.final_payable,
    waitingMin: b.waiting_min,
    serviceArea: b.service_area,
    createdAt: b.created_at,
    acceptedAt: b.accepted_at,
    arrivedAt: b.arrived_at,
    verifiedAt: b.verified_at,
    startedAt: b.started_at,
    completedAt: b.completed_at,
    cancelledAt: b.cancelled_at,
    cancelledBy: b.cancelled_by,
    cancelReason: b.cancel_reason,
    cancelFee: b.cancel_fee,
    rating: b.rating,
    feedback: b.feedback,
  };
}

export async function bookingForCustomer(b) {
  let captain = null;
  if (b.captain_id) {
    const c = await sql("SELECT * FROM captains WHERE id = ?").get(b.captain_id);
    const v = await sql("SELECT * FROM captain_vehicles WHERE captain_id = ?").get(b.captain_id);
    const photo = await sql("SELECT version FROM captain_documents WHERE captain_id = ? AND type = 'PROFILE_PHOTO'").get(b.captain_id);
    const p = ACTIVE_STATUSES.includes(b.status) ? await presenceOf(b.captain_id) : null;
    if (c) {
      captain = {
        name: c.name,
        rating: c.rating_count ? round1(c.rating_sum / c.rating_count) : null,
        ratingCount: c.rating_count,
        photoUrl: photo ? `/api/bookings/${b.id}/captain-photo?v=${photo.version}` : null,
        maskedPhone: maskMobile(c.mobile),
        vehicle: v ? { category: v.category, model: v.model, colour: v.colour, regNumber: v.reg_number } : null,
        location: p && p.lat != null ? { lat: p.lat, lng: p.lng, heading: p.heading, accuracy: p.accuracy, at: p.loc_at } : null,
      };
    }
  }
  return {
    ...common(b),
    otp: OTP_VISIBLE.includes(b.status) ? b.otp : null,
    captain,
    searching: b.status === "REQUEST_RECEIVED" ? { since: b.search_started_at, timeoutSec: config.dispatch.searchTimeoutSec } : null,
    timeline: await timeline(b.id),
    cancelReasons: CUSTOMER_CANCEL_REASONS,
    freeCancelSec: config.ride.freeCancelSec,
    cancelFeeAmount: (await getCategoryRow(b.vehicle))?.cancel_fee ?? 25,
  };
}

export async function bookingForCaptain(b, captainId) {
  if (b.captain_id !== captainId) {
    // No longer (or never) assigned to this captain: reveal nothing personal.
    return { id: b.id, code: b.code, status: b.captain_id ? "REASSIGNED" : b.status === "CANCELLED" ? "CANCELLED" : "UNASSIGNED", assignedToYou: false };
  }
  const customer = await sql("SELECT name, mobile FROM users WHERE id = ?").get(b.customer_id);
  const gross = b.final_fare ?? b.est_fare;
  return {
    ...common(b),
    assignedToYou: true,
    customer: customer ? { name: customer.name, maskedPhone: maskMobile(customer.mobile) } : null,
    earning: b.captain_earning != null
      ? { gross: b.final_fare, platformFee: feeOf(b), commission: b.commission, net: b.captain_earning, final: true }
      : { gross, platformFee: feeOf(b), commission: Math.round((gross - feeOf(b)) * config.ride.commissionRate), net: captainNet(gross), final: false },
    otpLockedUntil: b.otp_locked_until && b.otp_locked_until > now() ? b.otp_locked_until : null,
    arrivalRadiusM: config.ride.arrivalRadiusM,
    timeline: await timeline(b.id),
    cancelReasons: CAPTAIN_CANCEL_REASONS,
  };
}

export async function offerView(o, b) {
  b ??= await getBooking(o.booking_id);
  return {
    id: o.id,
    status: o.status,
    bookingId: b.id,
    code: b.code,
    vehicle: b.vehicle,
    pickup: { address: b.pickup_address, lat: b.pickup_lat, lng: b.pickup_lng },
    destination: { address: b.drop_address, lat: b.drop_lat, lng: b.drop_lng },
    stops: stopsOf(b).map((s) => s.address),
    stopPoints: stopsOf(b),
    distanceToPickupKm: o.distance_km,
    etaToPickupMin: o.eta_min,
    tripDistanceKm: b.est_distance_km,
    tripDurationMin: b.est_duration_min,
    estFare: b.est_fare,
    estEarning: captainNet(b.est_fare),
    payment: isCash(b.payment_method) ? "Cash" : "Online",
    instructions: b.instructions,
    offeredAt: o.offered_at,
    expiresAt: o.expires_at,
    timeoutSec: config.dispatch.offerTimeoutSec,
  };
}

/** Pushes the latest booking state to the customer and the assigned captain. */
export async function broadcastBooking(bookingId, extraCaptainIds = []) {
  const b = await getBooking(bookingId);
  if (!b) return;
  emit("customer", b.customer_id, "booking.updated", await bookingForCustomer(b));
  const captains = new Set([b.captain_id, ...extraCaptainIds].filter(Boolean));
  for (const id of captains) emit("captain", id, "booking.updated", await bookingForCaptain(b, id));
  broadcast("admin", "ops.booking", { id: b.id, code: b.code, status: b.status, vehicle: b.vehicle }); // management live view
}

/* ------------------------------------------------------------------ */
/* Booking creation                                                   */
/* ------------------------------------------------------------------ */

/** Any valid coordinate is accepted here; whether TULNAD operates there is decided separately (tripCoverage). */
function parsePoint(value, label) {
  if (!value || typeof value !== "object") throw new HttpError(400, `${label} is required.`);
  const address = cleanText(value.address, `${label} address`, 300);
  const { lat, lng } = cleanCoords(value.lat, value.lng, { required: true, label });
  return { address, lat, lng };
}

/** Stops are stored as { address, lat, lng }. Older bookings stored plain address strings. */
export function stopsOf(b) {
  return JSON.parse(b.stops_json || "[]").map((s) => (typeof s === "string" ? { address: s, lat: null, lng: null } : s));
}

/**
 * Operational coverage (separate from search, routing and the captain matching radius): pickup and destination
 * must be inside an enabled TULNAD service area and the trip within the maximum length. Customers can still pick
 * and quote any location; this only decides whether the trip can be booked, and the quote explains why not.
 */
export function tripCoverage(pickup, drop, straightKm) {
  const areas = config.serviceAreas.filter((a) => a.enabled).map((a) => a.name.split(" (")[0]).join(", ");
  const problems = [];
  if (!areaFor(pickup)) problems.push(`Pickup is outside the TULNAD service areas (${areas}).`);
  if (!areaFor(drop)) problems.push(`Destination is outside the TULNAD service areas (${areas}).`);
  if (straightKm > config.ride.maxTripKm) problems.push(`Trips can be up to ${config.ride.maxTripKm} km.`);
  return { serviceable: problems.length === 0, message: problems.join(" ") || null, areas };
}

async function uniqueCode() {
  for (;;) {
    const code = `TN${crypto.randomInt(100000, 1000000)}`;
    if (!await sql("SELECT 1 FROM bookings WHERE code = ?").get(code)) return code;
  }
}

/**
 * Validates a trip and prices it on the server: category (must be enabled), service area, plausible
 * distance/duration, admin fare rules (night/peak/surge/area multipliers) and an optional promo code.
 * Used for the customer's pre-booking quote and again, identically, when the booking is created.
 */
async function prepareTrip(customer, body, { promoRequired = true } = {}) {
  const category = await requireEnabledCategory(body.vehicle);
  const vehicle = category.key;
  const pickup = parsePoint(body.pickup, "Pickup");
  const drop = parsePoint(body.destination, "Destination");
  const straight = haversineKm(pickup, drop);
  if (straight < 0.05) throw new HttpError(400, "Pickup and destination are the same place.");
  // Stops need real coordinates (from Places, the map or a saved place) so the route and fare include them.
  const rawStops = Array.isArray(body.stops) ? body.stops.filter((s) => s && (typeof s !== "string" || s.trim())) : [];
  if (rawStops.length > 2) throw new HttpError(400, "You can add up to 2 stops.");
  const stops = rawStops.map((s, i) => {
    if (typeof s === "string") throw new HttpError(400, `Choose stop ${i + 1} from the suggestions or the map so we know exactly where it is.`);
    return parsePoint(s, `Stop ${i + 1}`);
  });
  const path = [pickup, ...stops, drop];
  const pathKm = path.slice(1).reduce((sum, p, i) => sum + haversineKm(path[i], p), 0);
  const coverage = tripCoverage(pickup, drop, straight);
  // Distance/duration: the customer's Google Directions route is used when it is plausible for these exact points
  // (never shorter than the straight line through every stop). Without a route, a clearly labelled estimate is used.
  const d = Number(body.routeDistanceKm);
  const m = Number(body.routeDurationMin);
  const routeOk = Number.isFinite(d) && d >= pathKm * 0.9 && d <= pathKm * 3 + 2;
  const est = { distanceKm: round1(pathKm * ROAD_FACTOR), durationMin: Math.max(1, Math.round(((pathKm * ROAD_FACTOR) / CITY_SPEED_KMH) * 60)) };
  const distanceKm = routeOk ? round1(d) : est.distanceKm;
  const minPlausible = (distanceKm / 80) * 60;
  const maxPlausible = Math.max(5, (distanceKm / 5) * 60);
  const durationOk = routeOk && Number.isFinite(m) && m >= minPlausible && m <= maxPlausible;
  const durationMin = durationOk ? Math.round(m) : Math.max(est.durationMin, Math.round((distanceKm / CITY_SPEED_KMH) * 60));
  const distanceSource = routeOk && durationOk ? "route" : "estimate";
  const area = areaFor(pickup);
  let scheduledFor = null;
  if (body.scheduledFor) {
    scheduledFor = Number(body.scheduledFor);
    if (!Number.isFinite(scheduledFor) || scheduledFor < now() + 15 * 60_000 || scheduledFor > now() + 7 * 86400_000) {
      throw new HttpError(400, "Scheduled rides must be between 15 minutes and 7 days from now.");
    }
  }
  const fare = { ...(await quoteFare(vehicle, distanceKm, durationMin, { stops: stops.length, at: scheduledFor || now(), area, row: category })), distanceSource };
  let promo = null;
  let discount = 0;
  let promoError = null;
  if (body.promoCode) {
    try {
      ({ promo, discount } = await promos.evaluatePromo(body.promoCode, customer.id, vehicle, fare.estimatedTotal));
    } catch (err) {
      if (promoRequired) throw err;
      promoError = err.message;
    }
  }
  return { category, vehicle, pickup, drop, stops, distanceKm, durationMin, distanceSource, coverage, area, scheduledFor, fare, promo, discount, promoError };
}

/** Pre-booking quote shown to the customer (same calculation as the booking itself). */
export async function quoteBooking(customer, body) {
  const t = await prepareTrip(customer, body, { promoRequired: false });
  return {
    vehicle: t.vehicle, distanceKm: t.distanceKm, durationMin: t.durationMin, distanceSource: t.distanceSource, serviceArea: t.area?.name || null,
    serviceable: t.coverage.serviceable, coverageMessage: t.coverage.message,
    fare: t.fare, promoCode: t.promo?.code || null, discount: t.discount, payable: t.fare.estimatedTotal - t.discount, promoError: t.promoError,
  };
}

export async function createBooking(customer, body) {
  // Duplicate protection first: the same request key returns the same booking (before re-checking promos).
  const requestKey = cleanText(body.requestKey, "Request key", 64, { required: false }) || null;
  if (requestKey) {
    const existing = await sql("SELECT * FROM bookings WHERE customer_id = ? AND request_key = ?").get(customer.id, requestKey);
    if (existing) return { booking: existing, duplicate: true };
  }
  const { vehicle, pickup, drop, stops, distanceKm, durationMin, coverage, area, scheduledFor, fare, promo, discount } = await prepareTrip(customer, body);
  if (!coverage.serviceable) throw new HttpError(400, coverage.message);

  const paymentMethod = PAYMENT_METHODS.includes(body.paymentMethod) ? body.paymentMethod : null;
  if (!paymentMethod) throw new HttpError(400, "Choose a payment method.");
  if (paymentMethod === WALLET_METHOD) {
    const balance = await walletBalance(customer.id);
    const payable = fare.estimatedTotal - discount;
    if (balance < payable) throw new HttpError(400, `Your Tulnad Wallet balance (₹${balance}) doesn't cover this ride (₹${payable}). Choose another payment method.`);
  }
  const instructions = cleanText(body.instructions, "Instructions", 200, { required: false });

  // One open booking per customer.
  const open = await openBookingForCustomer(customer.id);
  if (open) throw new HttpError(409, "You already have a ride in progress. Finish or cancel it before booking another.", { bookingId: open.id });

  const id = newId();
  const t = now();
  const status = scheduledFor ? "SCHEDULED" : "REQUEST_RECEIVED";
  await tx(async () => {
    await sql(`INSERT INTO bookings (id, code, customer_id, vehicle, pickup_address, pickup_lat, pickup_lng, drop_address, drop_lat, drop_lng,
         stops_json, est_distance_km, est_duration_min, est_fare, est_fare_json, payment_method, instructions, status, otp,
         request_key, scheduled_for, search_started_at, created_at, updated_at, service_area, promo_code, discount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, await uniqueCode(), customer.id, vehicle, pickup.address, pickup.lat, pickup.lng, drop.address, drop.lat, drop.lng,
      JSON.stringify(stops), distanceKm, durationMin, fare.estimatedTotal, JSON.stringify(fare), paymentMethod, instructions, status,
      String(crypto.randomInt(0, 10000)).padStart(4, "0"), requestKey, scheduledFor, scheduledFor ? null : t, t, t,
      area?.id || null, promo?.code || null, discount,
    );
    if (promo) await promos.reserve(promo, id, customer.id, discount);
    await addEvent(id, status, "customer");
  });
  if (!scheduledFor) {
    await dispatchBooking(id);
    announceRequests(vehicle);
  }
  return { booking: await getBooking(id), duplicate: false };
}

/* ------------------------------------------------------------------ */
/* Matching & dispatch                                                */
/* ------------------------------------------------------------------ */

/** Automatic-dispatch radius: the category's own radius if set, else the platform radius. */
export const matchRadiusFor = async (vehicle) => (await getCategoryRow(vehicle))?.match_radius_km ?? config.dispatch.radiusKm;

/** Eligible captains for a booking, nearest first. */
export async function findCandidates(b) {
  const fresh = now() - config.dispatch.locationFreshSec * 1000;
  const rows = await sql(`
    SELECT c.id, p.lat, p.lng, p.loc_at FROM captains c
    JOIN captain_presence p ON p.captain_id = c.id
    JOIN captain_vehicles v ON v.captain_id = c.id
    WHERE p.online = 1
      AND c.status IN (${inList(ELIGIBLE_CAPTAIN_STATUSES)})
      AND v.category = ?
      AND p.lat IS NOT NULL AND p.loc_at >= ?
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.captain_id = c.id AND b.status IN (${inList(ACTIVE_STATUSES)}))
      AND NOT EXISTS (SELECT 1 FROM ride_offers o WHERE o.captain_id = c.id AND o.status = 'OFFERED')
      AND NOT EXISTS (SELECT 1 FROM ride_offers o2 WHERE o2.captain_id = c.id AND o2.booking_id = ?)
  `).all(b.vehicle, fresh, b.id);
  const pickup = pt(b.pickup_lat, b.pickup_lng);
  const radius = await matchRadiusFor(b.vehicle);
  return rows
    .map((r) => ({ ...r, distanceKm: haversineKm(pt(r.lat, r.lng), pickup) }))
    .filter((r) => r.distanceKm <= radius)
    .sort((a, b2) => a.distanceKm - b2.distanceKm);
}

/**
 * Approximate pickup time from the nearest available captain in each enabled category, for the booking screen.
 * Uses the same eligibility as automatic dispatch; returns minutes only (no captain identity or location).
 */
export async function pickupEtas(point) {
  const fresh = now() - config.dispatch.locationFreshSec * 1000;
  const rows = await sql(`
    SELECT v.category, p.lat, p.lng FROM captains c
    JOIN captain_presence p ON p.captain_id = c.id
    JOIN captain_vehicles v ON v.captain_id = c.id
    WHERE p.online = 1 AND c.status IN (${inList(ELIGIBLE_CAPTAIN_STATUSES)}) AND p.lat IS NOT NULL AND p.loc_at >= ?
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.captain_id = c.id AND b.status IN (${inList(ACTIVE_STATUSES)}))`).all(fresh);
  const etas = {};
  for (const key of await enabledCategoryKeys()) {
    const radius = await matchRadiusFor(key);
    const near = rows.filter((r) => r.category === key && haversineKm(pt(r.lat, r.lng), point) <= radius).map((r) => estimateRoad(pt(r.lat, r.lng), point).durationMin);
    etas[key] = near.length ? Math.max(1, Math.min(...near)) : null;
  }
  return etas;
}

async function makeOffer(b, cand) {
  const road = estimateRoad(pt(cand.lat, cand.lng), pt(b.pickup_lat, b.pickup_lng));
  const id = newId();
  const t = now();
  await sql("INSERT INTO ride_offers (id, booking_id, captain_id, status, distance_km, eta_min, offered_at, expires_at) VALUES (?, ?, ?, 'OFFERED', ?, ?, ?, ?)")
    .run(id, b.id, cand.id, road.distanceKm, road.durationMin, t, t + config.dispatch.offerTimeoutSec * 1000);
  await addEvent(b.id, "OFFERED", "system", `captain:${cand.id}`);
  const offer = await sql("SELECT * FROM ride_offers WHERE id = ?").get(id);
  const view = await offerView(offer, b);
  emit("captain", cand.id, "ride.offer", view);
  await notify("captain", cand.id, {
    type: "NEW_RIDE_REQUEST",
    title: `New ${b.vehicle.replace("Tulnad ", "")} ride request`,
    body: `Pickup ${road.distanceKm} km away · ${b.pickup_address.split(",")[0]} → ${b.drop_address.split(",")[0]}`,
    data: { offerId: id, bookingCode: b.code },
    dedupeKey: `offer:${id}`,
  });
}

/**
 * Offers a searching booking to the next eligible captain(s), or gives up after the search timeout.
 * Runs as one serialised transaction so the dispatch loop and a request handler can't offer the same
 * booking twice or pick the same captain at the same moment.
 */
export async function dispatchBooking(bookingId) {
  return tx(() => dispatchBookingLocked(bookingId));
}
async function dispatchBookingLocked(bookingId) {
  const b = await getBooking(bookingId);
  if (!b || b.status !== "REQUEST_RECEIVED") return;
  const active = (await sql("SELECT COUNT(*) AS n FROM ride_offers WHERE booking_id = ? AND status = 'OFFERED'").get(b.id)).n;
  // With automatic dispatch switched off, requests stay on the open board only (no pushed offers).
  const wanted = !config.autoDispatchEnabled ? 0 : config.dispatch.strategy === "batch" ? Math.max(0, config.dispatch.batchSize - active) : active ? 0 : 1;
  if (wanted > 0) {
    const candidates = (await findCandidates(b)).slice(0, wanted);
    for (const c of candidates) await makeOffer(b, c);
    if (candidates.length || active) return;
  } else if (active) {
    return;
  }
  if (now() - b.search_started_at > config.dispatch.searchTimeoutSec * 1000) {
    await systemCancel(b, "No captains available nearby. Please try again in a few minutes.");
  }
}

async function closeOffers(bookingId, reason, exceptOfferId = null) {
  const offers = (await sql("SELECT * FROM ride_offers WHERE booking_id = ? AND status = 'OFFERED'").all(bookingId)).filter((o) => o.id !== exceptOfferId);
  for (const o of offers) {
    await sql("UPDATE ride_offers SET status = 'CLOSED', responded_at = ?, reason = ? WHERE id = ?").run(now(), reason, o.id);
  }
  return offers;
}
const announceClosed = (offers, reason) => offers.forEach((o) => emit("captain", o.captain_id, "ride.offer.closed", { offerId: o.id, bookingId: o.booking_id, reason }));

async function systemCancel(b, reason) {
  let closed = [];
  await tx(async () => {
    await sql("UPDATE bookings SET status = 'CANCELLED', cancelled_at = ?, cancelled_by = 'system', cancel_reason = ?, updated_at = ? WHERE id = ?").run(now(), reason, now(), b.id);
    closed = await closeOffers(b.id, "CANCELLED");
    await addEvent(b.id, "CANCELLED", "system", reason);
    await promos.release(b.id);
  });
  announceClosed(closed, "CANCELLED");
  await broadcastBooking(b.id);
  announceRequests(b.vehicle);
  await notify("customer", b.customer_id, { type: "BOOKING_CANCELLED", title: "No captain found", body: reason, data: { bookingId: b.id }, dedupeKey: `cancel:${b.id}` });
}

/* ------------------------------------------------------------------ */
/* Offers: accept / reject                                            */
/* ------------------------------------------------------------------ */

export async function currentOffers(captainId) {
  return (await Promise.all((await sql("SELECT * FROM ride_offers WHERE captain_id = ? AND status = 'OFFERED' AND expires_at > ?").all(captainId, now())).map(async (o) => await offerView(o))));
}

/** Tells connected captains that the pool of open requests for a vehicle category changed (no personal data). */
export const announceRequests = (vehicle) => broadcast("captain", "requests.changed", { vehicle });

/**
 * Atomically assigns a searching booking to a captain. Shared by both ways of accepting:
 *  - accepting an automatic offer (offerId set), and
 *  - voluntarily claiming a request from the open-requests board (offerId null), at any distance.
 * The matching radius only decides who is *notified*; it is never an acceptance restriction.
 * All other eligibility rules are enforced here for both paths.
 */
async function assignRide(captain, bookingId, offerId) {
  let closed = [];
  let released = [];
  await tx(async () => {
    const o = offerId ? await sql("SELECT * FROM ride_offers WHERE id = ? AND captain_id = ?").get(offerId, captain.id) : null;
    if (offerId) {
      if (!o) throw new HttpError(404, "Ride request not found.");
      if (o.status !== "OFFERED") throw new HttpError(409, "This ride request is no longer available.");
      if (o.expires_at <= now()) {
        await sql("UPDATE ride_offers SET status = 'EXPIRED', responded_at = ? WHERE id = ?").run(now(), o.id);
        throw new HttpError(409, "This ride request has expired.");
      }
    }
    const b = await getBooking(bookingId);
    if (!b) throw new HttpError(404, "Ride request not found.");
    // Eligibility (unchanged): approved/active account, online, matching vehicle, no active ride.
    assertCanWork(captain);
    if (!(await presenceOf(captain.id))?.online) throw new HttpError(409, "Go online to accept rides.");
    const vehicle = await sql("SELECT category FROM captain_vehicles WHERE captain_id = ?").get(captain.id);
    if (!vehicle || vehicle.category !== b.vehicle) throw new HttpError(403, `This is a ${b.vehicle} request. You can only accept ${vehicle?.category || "your vehicle category's"} rides.`);
    if (await activeBookingForCaptain(captain.id)) throw new HttpError(409, "Finish your current ride before accepting another.");
    const previous = await sql("SELECT status FROM ride_offers WHERE booking_id = ? AND captain_id = ?").get(b.id, captain.id);
    if (previous?.status === "CANCELLED_BY_CAPTAIN") throw new HttpError(409, "You cancelled this ride earlier, so it can't be assigned to you again.");

    // Atomic assignment: only succeeds if the booking is still searching and unassigned.
    const t = now();
    const r = await sql("UPDATE bookings SET status = 'ACCEPTED', captain_id = ?, accepted_at = ?, updated_at = ? WHERE id = ? AND status = 'REQUEST_RECEIVED' AND captain_id IS NULL")
      .run(captain.id, t, t, b.id);
    if (r.changes !== 1) {
      if (o) await sql("UPDATE ride_offers SET status = 'CLOSED', responded_at = ?, reason = 'TAKEN' WHERE id = ?").run(t, o.id);
      throw new HttpError(409, b.status === "CANCELLED" ? "The customer cancelled this request." : "Another captain has already accepted this ride.");
    }
    if (o) {
      await sql("UPDATE ride_offers SET status = 'ACCEPTED', responded_at = ? WHERE id = ?").run(t, o.id);
    } else {
      // Record the voluntary claim in the dispatch log (insert, or upgrade an earlier expired/rejected offer).
      const road = estimateRoad(await presenceOf(captain.id) || pt(b.pickup_lat, b.pickup_lng), pt(b.pickup_lat, b.pickup_lng));
      await sql(`INSERT INTO ride_offers (id, booking_id, captain_id, status, distance_km, eta_min, offered_at, expires_at, responded_at, reason)
           VALUES (?, ?, ?, 'ACCEPTED', ?, ?, ?, ?, ?, 'SELF_SELECTED')
           ON CONFLICT(booking_id, captain_id) DO UPDATE SET status = 'ACCEPTED', responded_at = excluded.responded_at, reason = 'SELF_SELECTED'`)
        .run(newId(), b.id, captain.id, road.distanceKm, road.durationMin, t, t, t);
    }
    closed = await closeOffers(b.id, "TAKEN", o?.id ?? null);
    // A captain who takes a ride can't also hold offers for other bookings: release them for re-dispatch.
    released = await sql("SELECT * FROM ride_offers WHERE captain_id = ? AND status = 'OFFERED' AND booking_id != ?").all(captain.id, b.id);
    for (const x of released) await sql("UPDATE ride_offers SET status = 'CLOSED', responded_at = ?, reason = 'CAPTAIN_BUSY' WHERE id = ?").run(t, x.id);
    await addEvent(b.id, "ACCEPTED", "captain", o ? null : "Accepted from open requests");
  });
  announceClosed(closed, "TAKEN");
  announceClosed(released, "CAPTAIN_BUSY");
  for (const x of released) await dispatchBooking(x.booking_id);
  await broadcastBooking(bookingId);
  const b = await getBooking(bookingId);
  announceRequests(b.vehicle);
  await notify("customer", b.customer_id, {
    type: "CAPTAIN_ASSIGNED",
    title: "Captain assigned",
    body: `${captain.name} accepted your ride ${b.code}. Your trip OTP is ${b.otp}.`,
    data: { bookingId },
    dedupeKey: `assigned:${bookingId}:${captain.id}`,
  });
  await notify("captain", captain.id, { type: "RIDE_ASSIGNED", title: "Ride assigned", body: `Ride ${b.code} is yours. Head to the pickup.`, data: { bookingId }, dedupeKey: `assigned:${bookingId}` });
  return b;
}

export async function acceptOffer(captain, offerId) {
  const o = await sql("SELECT booking_id FROM ride_offers WHERE id = ? AND captain_id = ?").get(offerId, captain.id);
  if (!o) throw new HttpError(404, "Ride request not found.");
  return await assignRide(captain, o.booking_id, offerId);
}

/** Voluntary claim from the open-requests board. Distance is shown to the captain, never used to refuse. */
export async function claimRequest(captain, bookingId) {
  return await assignRide(captain, bookingId, null);
}

/**
 * Open (searching) requests for the captain's vehicle category, nearest first, at any distance.
 * Same privacy as an automatic offer: no customer identity before acceptance.
 */
export async function openRequestsFor(captain) {
  assertCanWork(captain);
  const p = await presenceOf(captain.id);
  if (!p?.online) throw new HttpError(409, "Go online to see available ride requests.");
  if (!p.lat || !p.loc_at || p.loc_at < now() - config.dispatch.locationFreshSec * 1000) {
    throw new HttpError(409, "We need your current GPS location to show distances to pickups.");
  }
  const vehicle = await sql("SELECT category FROM captain_vehicles WHERE captain_id = ?").get(captain.id);
  if (!vehicle) return [];
  const here = pt(p.lat, p.lng);
  const rows = await sql(`SELECT b.* FROM bookings b WHERE b.status = 'REQUEST_RECEIVED' AND b.captain_id IS NULL AND b.vehicle = ?
                    AND NOT EXISTS (SELECT 1 FROM ride_offers o WHERE o.booking_id = b.id AND o.captain_id = ? AND o.status = 'CANCELLED_BY_CAPTAIN')`)
    .all(vehicle.category, captain.id);
  const vis = config.visibility;
  return (await Promise.all(rows
    .map(async (b) => {
      const pickup = pt(b.pickup_lat, b.pickup_lng);
      const straight = haversineKm(here, pickup);
      const road = estimateRoad(here, pickup);
      const radius = await matchRadiusFor(b.vehicle);
      const offer = await sql("SELECT id, expires_at FROM ride_offers WHERE booking_id = ? AND captain_id = ? AND status = 'OFFERED'").get(b.id, captain.id);
      return {
        bookingId: b.id,
        code: b.code,
        vehicle: b.vehicle,
        pickup: { address: b.pickup_address, lat: b.pickup_lat, lng: b.pickup_lng },
        destination: { address: b.drop_address, lat: b.drop_lat, lng: b.drop_lng },
        stops: stopsOf(b).map((s) => s.address),
    stopPoints: stopsOf(b),
        distanceToPickupKm: road.distanceKm,
        straightLineKm: round1(straight),
        etaToPickupMin: road.durationMin,
        tripDistanceKm: b.est_distance_km,
        tripDurationMin: b.est_duration_min,
        estFare: b.est_fare,
        estEarning: captainNet(b.est_fare),
        payment: isCash(b.payment_method) ? "Cash" : "Online",
        instructions: b.instructions,
        requestedAt: b.search_started_at || b.created_at,
        radiusKm: radius,
        outsideRadius: straight > radius,
        offeredToYou: offer ? { offerId: offer.id, expiresAt: offer.expires_at } : null,
      };
    })))
    // Visibility is a browsing rule set by management; it never blocks accepting an automatic offer.
    .filter((r) => vis.mode === "ALL" || r.offeredToYou || (vis.mode === "WITHIN_KM" ? r.straightLineKm <= vis.maxKm : !r.outsideRadius))
    .sort((a, b2) => a.straightLineKm - b2.straightLineKm)
    .slice(0, 30);
}

export async function rejectOffer(captain, offerId, reason) {
  const o = await sql("SELECT * FROM ride_offers WHERE id = ? AND captain_id = ?").get(offerId, captain.id);
  if (!o) throw new HttpError(404, "Ride request not found.");
  if (o.status !== "OFFERED") return; // already expired/closed: nothing to do
  await sql("UPDATE ride_offers SET status = 'REJECTED', responded_at = ?, reason = ? WHERE id = ?").run(now(), cleanText(reason, "Reason", 120, { required: false }) || null, o.id);
  await addEvent(o.booking_id, "OFFER_REJECTED", "captain");
  await dispatchBooking(o.booking_id); // offer it to the next captain straight away
}

/* ------------------------------------------------------------------ */
/* Availability & GPS                                                 */
/* ------------------------------------------------------------------ */

function assertCanWork(captain) {
  if (!ELIGIBLE_CAPTAIN_STATUSES.includes(captain.status)) {
    const msg = {
      DRAFT: "Finish and submit your application first.",
      PENDING_VERIFICATION: "Your application is still being verified.",
      REJECTED: "Your application was not approved. Please contact support.",
      SUSPENDED: "Your account is suspended. Please contact support.",
    }[captain.status] || "Your account can't take rides right now.";
    throw new HttpError(403, msg);
  }
}

/** Validates a browser GPS fix. Returns the cleaned fix or throws. */
export function cleanFix(data, prev) {
  const { lat, lng } = cleanCoords(data?.lat, data?.lng, { required: true, label: "GPS" });
  const accuracy = Number.isFinite(Number(data.accuracy)) && Number(data.accuracy) >= 0 ? Number(data.accuracy) : null;
  if (accuracy !== null && accuracy > 1500) throw new HttpError(422, "GPS accuracy is too low. Move to an open area and try again.");
  const t = now();
  const ts = Number.isFinite(Number(data.timestamp)) ? Number(data.timestamp) : t;
  if (ts > t + 30_000) throw new HttpError(422, "GPS timestamp is in the future. Check your device clock.");
  if (ts < t - 120_000) throw new HttpError(422, "GPS fix is too old.");
  if (prev?.loc_at && prev.lat != null) {
    if (ts <= prev.loc_at) throw new HttpError(409, "Out-of-order GPS fix ignored.");
    // Reject GPS glitches: a large jump (> 2 km) that would need an impossible speed (> 250 km/h).
    const hours = (ts - prev.loc_at) / 3600_000;
    const km = haversineKm(pt(prev.lat, prev.lng), { lat, lng });
    if (km > 2 && hours < 0.5 && km / Math.max(hours, 1 / 3600) > 250) throw new HttpError(422, "GPS jump ignored (impossible speed).");
  }
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  return { lat, lng, accuracy, heading: num(data.heading), speed: num(data.speed), ts };
}

export async function setAvailability(captain, online, fixData) {
  const t = now();
  const presence = await presenceOf(captain.id);
  if (online) {
    assertCanWork(captain);
    if (!await sql("SELECT 1 FROM captain_vehicles WHERE captain_id = ?").get(captain.id)) throw new HttpError(400, "Add your vehicle before going online.");
    if (!fixData) throw new HttpError(400, "Your current GPS location is needed to go online.");
    const fix = cleanFix(fixData, null);
    await tx(async () => {
      await sql(`INSERT INTO captain_presence (captain_id, online, lat, lng, accuracy, heading, speed, loc_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(captain_id) DO UPDATE SET online = 1, lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy,
           heading = excluded.heading, speed = excluded.speed, loc_at = excluded.loc_at, updated_at = excluded.updated_at`)
        .run(captain.id, fix.lat, fix.lng, fix.accuracy, fix.heading, fix.speed, fix.ts, t);
      if (!presence?.online) await sql("INSERT INTO captain_availability_log (captain_id, online_at) VALUES (?, ?)").run(captain.id, t);
      if (captain.status === "APPROVED") await sql("UPDATE captains SET status = 'ACTIVE', updated_at = ? WHERE id = ?").run(t, captain.id);
    });
    setImmediate(() => dispatchAllSearching().catch((err) => console.error("dispatch failed:", err.message))); // a newly online captain may match a waiting booking
  } else {
    if (await activeBookingForCaptain(captain.id)) {
      throw new HttpError(409, "You have a ride in progress. Complete it, or cancel it with a reason, before going offline.");
    }
    await goOffline(captain.id, "CAPTAIN");
  }
  emit("captain", captain.id, "presence.updated", await presenceView(captain.id));
  broadcast("admin", "ops.presence", { captainId: captain.id, online: (await presenceView(captain.id)).online });
  return await presenceView(captain.id);
}

async function goOffline(captainId, reason) {
  let closed = [];
  await tx(async () => {
    await sql("UPDATE captain_presence SET online = 0, updated_at = ? WHERE captain_id = ?").run(now(), captainId);
    await sql("UPDATE captain_availability_log SET offline_at = ?, offline_reason = ? WHERE captain_id = ? AND offline_at IS NULL").run(now(), reason, captainId);
    const pending = await sql("SELECT * FROM ride_offers WHERE captain_id = ? AND status = 'OFFERED'").all(captainId);
    for (const o of pending) await sql("UPDATE ride_offers SET status = 'CLOSED', responded_at = ?, reason = 'CAPTAIN_OFFLINE' WHERE id = ?").run(now(), o.id);
    closed = pending;
  });
  announceClosed(closed, "CAPTAIN_OFFLINE");
  for (const o of closed) await dispatchBooking(o.booking_id);
  broadcast("admin", "ops.presence", { captainId, online: false });
}

export async function presenceView(captainId) {
  const p = await presenceOf(captainId);
  return {
    online: Boolean(p?.online),
    location: p && p.lat != null ? { lat: p.lat, lng: p.lng, accuracy: p.accuracy, heading: p.heading, at: p.loc_at } : null,
    locationFresh: Boolean(p?.loc_at && p.loc_at >= now() - config.dispatch.locationFreshSec * 1000),
  };
}

/** Stores a captain GPS fix; while a ride is active, records the trail and streams it to the customer. */
export async function updateLocation(captain, data) {
  const prev = await presenceOf(captain.id);
  const fix = cleanFix(data, prev);
  const t = now();
  await sql(`INSERT INTO captain_presence (captain_id, online, lat, lng, accuracy, heading, speed, loc_at, updated_at) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(captain_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy,
       heading = excluded.heading, speed = excluded.speed, loc_at = excluded.loc_at, updated_at = excluded.updated_at`)
    .run(captain.id, fix.lat, fix.lng, fix.accuracy, fix.heading, fix.speed, fix.ts, t);

  let b = await activeBookingForCaptain(captain.id);
  if (b) {
    if (b.status === "ACCEPTED") {
      await sql("UPDATE bookings SET status = 'ARRIVING_AT_PICKUP', updated_at = ? WHERE id = ? AND status = 'ACCEPTED'").run(t, b.id);
      await addEvent(b.id, "ARRIVING_AT_PICKUP", "captain");
      await broadcastBooking(b.id);
      b = await getBooking(b.id);
    }
    const last = await sql("SELECT * FROM ride_track WHERE booking_id = ? ORDER BY id DESC LIMIT 1").get(b.id);
    if (!last || last.phase !== b.status || haversineKm(pt(last.lat, last.lng), fix) >= 0.01 || fix.ts - last.at >= 15_000) {
      await sql("INSERT INTO ride_track (booking_id, phase, lat, lng, accuracy, at) VALUES (?, ?, ?, ?, ?, ?)").run(b.id, b.status, fix.lat, fix.lng, fix.accuracy, fix.ts);
    }
    emit("customer", b.customer_id, "captain.location", { bookingId: b.id, lat: fix.lat, lng: fix.lng, heading: fix.heading, accuracy: fix.accuracy, at: fix.ts });
  }
  broadcast("admin", "captain.location", { captainId: captain.id, lat: fix.lat, lng: fix.lng, heading: fix.heading, at: fix.ts, bookingId: b?.id || null });
  return { ok: true, at: fix.ts };
}

/* ------------------------------------------------------------------ */
/* Ride progress (captain)                                            */
/* ------------------------------------------------------------------ */

async function captainBooking(captain, bookingId) {
  const b = await getBooking(bookingId);
  if (!b || b.captain_id !== captain.id) throw new HttpError(404, "Ride not found.");
  return b;
}
async function freshFix(captainId, maxAgeMs = 60_000) {
  const p = await presenceOf(captainId);
  if (!p?.loc_at || p.lat == null || p.loc_at < now() - maxAgeMs) return null;
  return pt(p.lat, p.lng);
}
async function transition(b, from, to, actor, extraSql = "", extraArgs = []) {
  const t = now();
  const r = await sql(`UPDATE bookings SET status = ?, updated_at = ?${extraSql} WHERE id = ? AND status IN (${inList(from)})`).run(to, t, ...extraArgs, b.id);
  if (r.changes !== 1) throw new HttpError(409, "The ride status changed. Please refresh.");
  await addEvent(b.id, to, actor);
}

export async function markArrived(captain, bookingId) {
  const b = await captainBooking(captain, bookingId);
  if (!["ACCEPTED", "ARRIVING_AT_PICKUP"].includes(b.status)) throw new HttpError(409, `Can't mark arrival while the ride is ${b.status}.`);
  const here = await freshFix(captain.id);
  if (!here) throw new HttpError(409, "We need your current GPS location to confirm arrival.");
  const meters = Math.round(haversineKm(here, pt(b.pickup_lat, b.pickup_lng)) * 1000);
  if (meters > config.ride.arrivalRadiusM) {
    throw new HttpError(409, `You're ${meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`} from the pickup. Get within ${config.ride.arrivalRadiusM} m to mark arrival.`, { distanceM: meters });
  }
  await tx(async () => await transition(b, ["ACCEPTED", "ARRIVING_AT_PICKUP"], "ARRIVED_AT_PICKUP", "captain", ", arrived_at = ?", [now()]));
  await broadcastBooking(b.id);
  await notify("customer", b.customer_id, { type: "CAPTAIN_ARRIVED", title: "Your captain has arrived", body: `Share your trip OTP ${b.otp} with ${captain.name} to start the ride.`, data: { bookingId: b.id }, dedupeKey: `arrived:${b.id}:${captain.id}` });
  return await getBooking(b.id);
}

export async function verifyTripOtp(captain, bookingId, otp) {
  const b = await captainBooking(captain, bookingId);
  if (b.status !== "ARRIVED_AT_PICKUP") throw new HttpError(409, "Mark arrival at the pickup before verifying the customer.");
  if (b.otp_locked_until && b.otp_locked_until > now()) throw new HttpError(429, "Too many wrong codes. Wait a moment, then ask the customer for their OTP again.");
  const given = String(otp ?? "").replace(/\D/g, "");
  if (given.length !== 4 || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(b.otp))) {
    const attempts = b.otp_attempts + 1;
    if (attempts >= config.ride.otpMaxAttempts) {
      await sql("UPDATE bookings SET otp_attempts = 0, otp_locked_until = ? WHERE id = ?").run(now() + 120_000, b.id);
      throw new HttpError(429, "Too many wrong codes. Verification is locked for 2 minutes.");
    }
    await sql("UPDATE bookings SET otp_attempts = ? WHERE id = ?").run(attempts, b.id);
    throw new HttpError(400, `That OTP is incorrect. ${config.ride.otpMaxAttempts - attempts} attempt(s) left.`);
  }
  await tx(async () => await transition(b, ["ARRIVED_AT_PICKUP"], "CUSTOMER_VERIFIED", "captain", ", verified_at = ?, otp_attempts = 0", [now()]));
  await broadcastBooking(b.id);
  return await getBooking(b.id);
}

export async function startRide(captain, bookingId) {
  const b = await captainBooking(captain, bookingId);
  if (b.status !== "CUSTOMER_VERIFIED") throw new HttpError(409, "Verify the customer's OTP before starting the ride.");
  const t = now();
  await tx(async () => {
    await transition(b, ["CUSTOMER_VERIFIED"], "RIDE_STARTED", "captain", ", started_at = ?", [t]);
    const here = await freshFix(captain.id, 120_000) || pt(b.pickup_lat, b.pickup_lng);
    await sql("INSERT INTO ride_track (booking_id, phase, lat, lng, accuracy, at) VALUES (?, 'RIDE_STARTED', ?, ?, NULL, ?)").run(b.id, here.lat, here.lng, t);
  });
  await broadcastBooking(b.id);
  await notify("customer", b.customer_id, { type: "RIDE_STARTED", title: "Ride started", body: `Enjoy your ride to ${b.drop_address.split(",")[0]}.`, data: { bookingId: b.id }, dedupeKey: `started:${b.id}` });
  return await getBooking(b.id);
}

/** Distance actually driven during the trip, from the recorded GPS trail. */
async function trackedTripKm(bookingId) {
  const pts = await sql("SELECT lat, lng FROM ride_track WHERE booking_id = ? AND phase = 'RIDE_STARTED' ORDER BY id").all(bookingId);
  let km = 0;
  for (let i = 1; i < pts.length; i++) km += haversineKm(pts[i - 1], pts[i]);
  return km;
}

export async function completeRide(captain, bookingId) {
  const b = await captainBooking(captain, bookingId);
  if (b.status !== "RIDE_STARTED") throw new HttpError(409, "Start the ride before completing it.");
  const t = now();
  const end = await freshFix(captain.id, 120_000);
  if (end) await sql("INSERT INTO ride_track (booking_id, phase, lat, lng, accuracy, at) VALUES (?, 'RIDE_STARTED', ?, ?, NULL, ?)").run(b.id, end.lat, end.lng, t);
  // Final fare from the real trip: GPS-trail distance (never less than the straight line actually covered) and elapsed time.
  const straight = haversineKm(pt(b.pickup_lat, b.pickup_lng), end || pt(b.drop_lat, b.drop_lng));
  const distanceKm = round1(Math.max(await trackedTripKm(b.id), straight));
  const durationMin = Math.max(1, Math.round((t - b.started_at) / 60_000));
  // Waiting time = from arrival at pickup until the customer was verified.
  const waitingMin = b.arrived_at && b.verified_at ? Math.round(((b.verified_at - b.arrived_at) / 60_000) * 10) / 10 : 0;
  const fare = await quoteFare(b.vehicle, distanceKm, durationMin, { stops: stopsOf(b).length, waitingMin, at: b.started_at, area: areaFor(pt(b.pickup_lat, b.pickup_lng)) });
  const gross = fare.estimatedTotal;
  const fee = fare.platformFee;
  const commission = Math.round((gross - fee) * config.ride.commissionRate);
  const net = gross - fee - commission; // captains earn on the full fare; Tulnad funds promo discounts
  const cash = isCash(b.payment_method);
  const wallet = b.payment_method === WALLET_METHOD;
  let payable = gross;
  await tx(async () => {
    const discount = await promos.redeem(b.id, gross);
    payable = gross - discount;
    await transition(b, ["RIDE_STARTED"], "RIDE_COMPLETED", "captain",
      ", completed_at = ?, final_distance_km = ?, final_duration_min = ?, final_fare = ?, final_fare_json = ?, commission = ?, captain_earning = ?, payment_status = ?, discount = ?, final_payable = ?, waiting_min = ?, platform_fee = ?",
      [t, distanceKm, durationMin, gross, JSON.stringify(fare), commission, net, cash ? "CASH_COLLECTED" : wallet ? "WALLET_PAID" : "PAID_DEMO", discount, payable, waitingMin, fee]);
    if (wallet) await debitRide(b.customer_id, b.id, b.code, payable); // same transaction as the completion
    await ledger(captain.id, b.id, "EARNING", net, `Ride ${b.code}: fare ₹${gross} − commission ₹${commission} − platform fee ₹${fee}`, `ride:${b.id}`);
    if (cash) await ledger(captain.id, b.id, "CASH_COLLECTED", -payable, `Ride ${b.code}: cash collected from customer${payable < gross ? ` (₹${gross - payable} promo paid by Tulnad)` : ""}`, `cash:${b.id}`);
  });
  const bonuses = await applyIncentives(captain.id);
  await broadcastBooking(b.id);
  await notify("customer", b.customer_id, { type: "RIDE_COMPLETED", title: "Ride completed", body: `Total ₹${payable}${payable < gross ? ` after ₹${gross - payable} promo` : ""} (${cash ? "pay cash to your captain" : wallet ? "paid from your Tulnad Wallet" : "paid online"}). Rate your ride!`, data: { bookingId: b.id }, dedupeKey: `completed:${b.id}` });
  await notify("captain", captain.id, { type: "EARNINGS_UPDATED", title: `You earned ₹${net}`, body: `Ride ${b.code} completed. Fare ₹${gross}, commission ₹${commission}.`, data: { bookingId: b.id }, dedupeKey: `earned:${b.id}` });
  for (const bonus of bonuses) {
    await notify("captain", captain.id, { type: "INCENTIVE", title: `Bonus unlocked: ₹${bonus.bonus}`, body: `${bonus.title}: ${bonus.description}`, data: { incentive: bonus.id }, dedupeKey: bonus.key });
  }
  return await getBooking(b.id);
}

/* ------------------------------------------------------------------ */
/* Cancellation                                                       */
/* ------------------------------------------------------------------ */

export async function cancelByCustomer(customer, bookingId, reasonInput) {
  const b = await getBooking(bookingId);
  if (!b || b.customer_id !== customer.id) throw new HttpError(404, "Booking not found.");
  if (!CANCELLABLE_BY_CUSTOMER.includes(b.status)) throw new HttpError(409, b.status === "RIDE_STARTED" ? "A ride can't be cancelled after it has started. Use SOS if you need help." : "This booking can no longer be cancelled.");
  const reason = cleanText(reasonInput, "Reason", 200, { required: false }) || "Cancelled by customer";
  const lateCancel = Boolean(b.captain_id) && (["ARRIVED_AT_PICKUP", "CUSTOMER_VERIFIED"].includes(b.status) || now() - b.accepted_at > config.ride.freeCancelSec * 1000);
  const fee = lateCancel ? Math.round((await getCategoryRow(b.vehicle))?.cancel_fee ?? config.ride.customerCancelFee) : 0;
  let closed = [];
  await tx(async () => {
    await sql("UPDATE bookings SET status = 'CANCELLED', cancelled_at = ?, cancelled_by = 'customer', cancel_reason = ?, cancel_fee = ?, updated_at = ? WHERE id = ?").run(now(), reason, fee, now(), b.id);
    closed = await closeOffers(b.id, "CANCELLED");
    await addEvent(b.id, "CANCELLED", "customer", reason);
    await promos.release(b.id);
    if (fee && b.captain_id) await ledger(b.captain_id, b.id, "CANCELLATION_COMPENSATION", fee, `Ride ${b.code}: customer cancelled late`, `cancelfee:${b.id}`);
  });
  announceClosed(closed, "CANCELLED");
  await broadcastBooking(b.id);
  announceRequests(b.vehicle);
  if (b.captain_id) {
    await notify("captain", b.captain_id, { type: "CUSTOMER_CANCELLED", title: "Customer cancelled the ride", body: `Ride ${b.code} was cancelled: ${reason}${fee ? `. You receive ₹${fee} compensation.` : "."}`, data: { bookingId: b.id }, dedupeKey: `cancel:${b.id}` });
  }
  return await getBooking(b.id);
}

export async function cancelByCaptain(captain, bookingId, reasonInput) {
  const b = await captainBooking(captain, bookingId);
  if (!CANCELLABLE_BY_CAPTAIN.includes(b.status)) throw new HttpError(409, b.status === "RIDE_STARTED" ? "A started ride can't be cancelled. Complete it, or use SOS / Support if there's a problem." : "This ride can no longer be cancelled.");
  const reason = cleanText(reasonInput, "Reason", 200);
  await tx(async () => {
    await sql("UPDATE ride_offers SET status = 'CANCELLED_BY_CAPTAIN', reason = ? WHERE booking_id = ? AND captain_id = ?").run(reason, b.id, captain.id);
    // Captains whose earlier offer merely expired or was withdrawn may be offered it again;
    // those who rejected it (or just cancelled it) stay excluded. The audit trail lives in booking_events.
    await sql("DELETE FROM ride_offers WHERE booking_id = ? AND status IN ('EXPIRED', 'CLOSED')").run(b.id);
    // Hand the booking back to dispatch so another captain can take it.
    await sql(`UPDATE bookings SET status = 'REQUEST_RECEIVED', captain_id = NULL, accepted_at = NULL, arrived_at = NULL, verified_at = NULL,
         otp_attempts = 0, otp_locked_until = NULL, search_started_at = ?, updated_at = ? WHERE id = ?`).run(now(), now(), b.id);
    await addEvent(b.id, "CAPTAIN_CANCELLED", "captain", reason);
    await addEvent(b.id, "REQUEST_RECEIVED", "system", "Finding another captain");
  });
  await broadcastBooking(b.id, [captain.id]);
  await notify("customer", b.customer_id, { type: "CAPTAIN_CANCELLED", title: "Your captain cancelled", body: "Sorry about that. We're finding you another captain now.", data: { bookingId: b.id }, dedupeKey: `capcancel:${b.id}:${captain.id}` });
  await dispatchBooking(b.id);
  announceRequests(b.vehicle); // back in the open pool
  return await getBooking(b.id);
}

/* ------------------------------------------------------------------ */
/* Management actions                                                 */
/* ------------------------------------------------------------------ */

/**
 * Every online captain of the booking's category with distance/ETA to the pickup and the reason they
 * can or can't take it. Used by the dispatch console; the radius is shown as a recommendation only.
 */
export async function nearbyCaptainsFor(b, limit = 25) {
  const fresh = now() - config.dispatch.locationFreshSec * 1000;
  const radius = await matchRadiusFor(b.vehicle);
  const pickup = pt(b.pickup_lat, b.pickup_lng);
  const rows = await sql(`SELECT c.id, c.name, c.status, c.rating_sum, c.rating_count, p.lat, p.lng, p.loc_at, v.reg_number, v.category
                    FROM captains c JOIN captain_presence p ON p.captain_id = c.id JOIN captain_vehicles v ON v.captain_id = c.id
                    WHERE p.online = 1 AND p.lat IS NOT NULL AND v.category = ?`).all(b.vehicle);
  return (await Promise.all(rows.map(async (r) => {
    const km = haversineKm(pt(r.lat, r.lng), pickup);
    const road = estimateRoad(pt(r.lat, r.lng), pickup);
    const busy = Boolean(await activeBookingForCaptain(r.id));
    const pending = await sql("SELECT booking_id FROM ride_offers WHERE captain_id = ? AND status = 'OFFERED'").get(r.id);
    const prev = await sql("SELECT status FROM ride_offers WHERE captain_id = ? AND booking_id = ?").get(r.id, b.id);
    const reason = !ELIGIBLE_CAPTAIN_STATUSES.includes(r.status) ? "Not approved"
      : r.loc_at < fresh ? "GPS not fresh"
      : busy ? "On a ride"
      : pending && pending.booking_id !== b.id ? "Holding another offer"
      : prev?.status === "CANCELLED_BY_CAPTAIN" ? "Cancelled this ride earlier"
      : prev?.status === "REJECTED" ? "Rejected this request"
      : pending ? "Offer pending" : null;
    return {
      captainId: r.id, name: r.name, regNumber: r.reg_number, vehicle: r.category,
      rating: r.rating_count ? round1(r.rating_sum / r.rating_count) : null,
      location: { lat: r.lat, lng: r.lng, at: r.loc_at },
      straightLineKm: round1(km), roadKm: road.distanceKm, etaMin: road.durationMin,
      withinRadius: km <= radius, eligible: !reason || reason === "Offer pending" || reason === "Rejected this request", reason,
    };
  }))).sort((a, c) => a.straightLineKm - c.straightLineKm).slice(0, limit);
}

/** Manual dispatch: send this request to a specific captain (any distance), with the usual eligibility rules. */
export async function adminOfferToCaptain(bookingId, captainId) {
  const b = await getBooking(bookingId);
  if (!b || b.status !== "REQUEST_RECEIVED") throw new HttpError(409, "Only searching requests can be offered.");
  const c = await sql("SELECT * FROM captains WHERE id = ?").get(captainId);
  if (!c) throw new HttpError(404, "Captain not found.");
  if (!ELIGIBLE_CAPTAIN_STATUSES.includes(c.status)) throw new HttpError(409, "This captain isn't approved.");
  const p = await presenceOf(captainId);
  if (!p?.online || !p.loc_at || p.loc_at < now() - config.dispatch.locationFreshSec * 1000) throw new HttpError(409, "This captain isn't online with fresh GPS.");
  const v = await sql("SELECT category FROM captain_vehicles WHERE captain_id = ?").get(captainId);
  if (v?.category !== b.vehicle) throw new HttpError(409, `This captain drives ${v?.category || "no vehicle"}, not ${b.vehicle}.`);
  if (await activeBookingForCaptain(captainId)) throw new HttpError(409, "This captain is on a ride.");
  if (await sql("SELECT 1 FROM ride_offers WHERE captain_id = ? AND status = 'OFFERED'").get(captainId)) throw new HttpError(409, "This captain is already considering another offer.");
  const prev = await sql("SELECT status FROM ride_offers WHERE captain_id = ? AND booking_id = ?").get(captainId, b.id);
  if (prev?.status === "CANCELLED_BY_CAPTAIN") throw new HttpError(409, "This captain cancelled this ride earlier.");
  await sql("DELETE FROM ride_offers WHERE captain_id = ? AND booking_id = ? AND status IN ('EXPIRED', 'CLOSED', 'REJECTED')").run(captainId, b.id);
  await makeOffer(b, { id: captainId, lat: p.lat, lng: p.lng });
  await addEvent(b.id, "MANUAL_OFFER", "admin", `captain:${captainId}`);
  return await getBooking(b.id);
}

/** Management cancellation (any time before completion), with a reason shown to both parties. */
export async function adminCancelBooking(bookingId, reasonInput, adminName) {
  const b = await getBooking(bookingId);
  if (!b) throw new HttpError(404, "Booking not found.");
  if (!OPEN_STATUSES.includes(b.status)) throw new HttpError(409, "This booking is already finished.");
  const reason = cleanText(reasonInput, "Reason", 200);
  let closed = [];
  await tx(async () => {
    await sql("UPDATE bookings SET status = 'CANCELLED', cancelled_at = ?, cancelled_by = 'admin', cancel_reason = ?, updated_at = ? WHERE id = ?").run(now(), reason, now(), b.id);
    closed = await closeOffers(b.id, "CANCELLED");
    await addEvent(b.id, "CANCELLED", "admin", `${reason} (by ${adminName})`);
    await promos.release(b.id);
  });
  announceClosed(closed, "CANCELLED");
  await broadcastBooking(b.id);
  announceRequests(b.vehicle);
  await notify("customer", b.customer_id, { type: "BOOKING_CANCELLED", title: "Ride cancelled by Tulnad", body: reason, data: { bookingId: b.id }, dedupeKey: `admincancel:${b.id}` });
  if (b.captain_id) await notify("captain", b.captain_id, { type: "CUSTOMER_CANCELLED", title: "Ride cancelled by Tulnad", body: `Ride ${b.code}: ${reason}`, data: { bookingId: b.id }, dedupeKey: `admincancel:${b.id}` });
  return await getBooking(b.id);
}

/* ------------------------------------------------------------------ */
/* Ratings & chat                                                     */
/* ------------------------------------------------------------------ */

export async function rateRide(customer, bookingId, body) {
  const b = await getBooking(bookingId);
  if (!b || b.customer_id !== customer.id) throw new HttpError(404, "Booking not found.");
  if (b.status !== "RIDE_COMPLETED" || !b.captain_id) throw new HttpError(409, "You can rate a ride once it's completed.");
  if (b.rating) throw new HttpError(409, "You've already rated this ride.");
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, "Rating must be 1 to 5 stars.");
  const feedback = cleanText(body.feedback, "Feedback", 500, { required: false });
  await tx(async () => {
    await sql("UPDATE bookings SET rating = ?, feedback = ?, rated_at = ?, updated_at = ? WHERE id = ? AND rating IS NULL").run(rating, feedback, now(), now(), b.id);
    await sql("UPDATE captains SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?").run(rating, b.captain_id);
  });
  await notify("captain", b.captain_id, { type: "NEW_RATING", title: `New ${rating}★ rating`, body: feedback ? `"${feedback}"` : `For ride ${b.code}.`, data: { bookingId: b.id }, dedupeKey: `rating:${b.id}` });
  await broadcastBooking(b.id);
  return await getBooking(b.id);
}

export async function listMessages(bookingId) {
  return await sql(`SELECT id, sender_role AS sender, body, created_at AS "createdAt" FROM booking_messages WHERE booking_id = ? ORDER BY id LIMIT 200`).all(bookingId);
}
export async function postMessage(b, senderRole, bodyText) {
  if (![...ACTIVE_STATUSES].includes(b.status)) throw new HttpError(409, "Chat is available while a ride is in progress.");
  const body = cleanText(bodyText, "Message", 500);
  const r = await sql("INSERT INTO booking_messages (booking_id, sender_role, body, created_at) VALUES (?, ?, ?, ?) RETURNING id").run(b.id, senderRole, body, now());
  const msg = { id: Number(r.lastInsertRowid), bookingId: b.id, sender: senderRole, body, createdAt: now() };
  emit("customer", b.customer_id, "chat.message", msg);
  if (b.captain_id) emit("captain", b.captain_id, "chat.message", msg);
  return msg;
}

/* ------------------------------------------------------------------ */
/* Ledger & incentives                                                */
/* ------------------------------------------------------------------ */

export async function ledger(captainId, bookingId, type, amount, description, dedupeKey = null) {
  await sql("INSERT INTO captain_ledger (captain_id, booking_id, type, amount, description, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(captainId, bookingId, type, Math.round(amount), description, dedupeKey, now());
}

// All captain-facing day/week boundaries use India Standard Time.
const IST_MS = 5.5 * 3600_000;
export const startOfDay = (t = now()) => Math.floor((t + IST_MS) / 86400_000) * 86400_000 - IST_MS;
export function startOfWeek(t = now()) {
  const day = startOfDay(t);
  const weekday = new Date(day + IST_MS).getUTCDay(); // 0 = Sunday
  return day - ((weekday + 6) % 7) * 86400_000; // Monday
}
export function startOfMonth(t = now()) {
  const d = new Date(t + IST_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - IST_MS;
}

export async function incentiveProgress(captainId) {
  return (await Promise.all(config.incentives.map(async (rule) => {
    const from = rule.period === "day" ? startOfDay() : startOfWeek();
    const count = (await sql("SELECT COUNT(*) AS n FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED' AND completed_at >= ?").get(captainId, from)).n;
    const key = `incentive:${rule.id}:${from}`;
    const paid = Boolean(await sql("SELECT 1 FROM captain_ledger WHERE captain_id = ? AND dedupe_key = ?").get(captainId, key));
    return { ...rule, count, achieved: count >= rule.target, paid, key, periodStart: from };
  })));
}
async function applyIncentives(captainId) {
  const unlocked = [];
  for (const p of await incentiveProgress(captainId)) {
    if (p.achieved && !p.paid) {
      await ledger(captainId, null, "INCENTIVE", p.bonus, `${p.title}: ${p.description}`, p.key);
      unlocked.push(p);
    }
  }
  return unlocked;
}

/* ------------------------------------------------------------------ */
/* Background loop                                                    */
/* ------------------------------------------------------------------ */

async function dispatchAllSearching() {
  for (const { id } of await sql("SELECT id FROM bookings WHERE status = 'REQUEST_RECEIVED' ORDER BY created_at").all()) await dispatchBooking(id);
}

export async function tick() {
  const t = now();
  // 1. Expire unanswered offers and move on to the next captain.
  for (const o of await sql("SELECT * FROM ride_offers WHERE status = 'OFFERED' AND expires_at <= ?").all(t)) {
    await sql("UPDATE ride_offers SET status = 'EXPIRED', responded_at = ? WHERE id = ? AND status = 'OFFERED'").run(t, o.id);
    await addEvent(o.booking_id, "OFFER_EXPIRED", "system", `captain:${o.captain_id}`);
    emit("captain", o.captain_id, "ride.offer.closed", { offerId: o.id, bookingId: o.booking_id, reason: "EXPIRED" });
  }
  // 2. Release scheduled rides shortly before their time.
  for (const b of await sql("SELECT * FROM bookings WHERE status = 'SCHEDULED' AND scheduled_for <= ?").all(t + config.dispatch.scheduleLeadMin * 60_000)) {
    await sql("UPDATE bookings SET status = 'REQUEST_RECEIVED', search_started_at = ?, updated_at = ? WHERE id = ? AND status = 'SCHEDULED'").run(t, t, b.id);
    await addEvent(b.id, "REQUEST_RECEIVED", "system", "Scheduled ride released for dispatch");
    await broadcastBooking(b.id);
    announceRequests(b.vehicle);
  }
  // 3. Dispatch every searching booking.
  await dispatchAllSearching();
  // 4. Captains marked online whose GPS has been silent for too long go offline (unless mid-ride).
  const stale = await sql("SELECT captain_id FROM captain_presence WHERE online = 1 AND (loc_at IS NULL OR loc_at < ?)").all(t - config.dispatch.autoOfflineSec * 1000);
  for (const { captain_id } of stale) {
    if (await activeBookingForCaptain(captain_id)) continue;
    await goOffline(captain_id, "LOCATION_LOST");
    emit("captain", captain_id, "presence.updated", await presenceView(captain_id));
    await notify("captain", captain_id, { type: "ACCOUNT_ALERT", title: "You were set offline", body: "We stopped receiving your GPS location, so you've been set offline. Go online again when you're ready.", dedupeKey: `autooffline:${captain_id}:${startOfDay()}:${Math.floor(t / 600_000)}` });
  }
}

let loop = null;
export function startDispatchLoop() {
  if (loop) return;
  let running = false; // a slow database must not stack overlapping ticks
  loop = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (err) {
      console.error("dispatch tick failed:", err);
    } finally {
      running = false;
    }
  }, config.dispatch.tickMs);
  loop.unref();
}
