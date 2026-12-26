// Management website API (/api/mgmt/*). Admin sessions + role permissions on every endpoint,
// audit log on every change. Reuses the shared ride engine, pricing, promotions and support modules.
import crypto from "node:crypto";
import { config } from "../lib/config.mjs";
import { sql, tx } from "../lib/db.mjs";
import { HttpError, now, readJson, sendJson, cleanText, cleanEmail, cleanPassword, rateLimit, formatMobile, maskMobile } from "../lib/http.mjs";
import { verifyPassword, DUMMY_HASH, hashPassword, newId } from "../lib/auth.mjs";
import {
  PERMISSIONS, ROLES, adminView, audit, can, consumePasswordReset, createAdmin, endAdminSession, issuePasswordReset,
  needsSetup, permissionsFor, requireMgmt, requirePermission, setRolePermissions, startAdminSession,
} from "../lib/adminAuth.mjs";
import { sendFile } from "../lib/files.mjs";
import { notify } from "../lib/notifications.mjs";
import { emit } from "../lib/realtime.mjs";
import * as rides from "../lib/rides.mjs";
import * as pricing from "../lib/pricing.mjs";
import * as promos from "../lib/promotions.mjs";
import { currentSettings, saveSetting } from "../lib/settings.mjs";
import { addCaseEvent, CASE_CATEGORIES, CASE_STATUSES, PRIORITIES } from "../lib/support.mjs";
import { captainView, documentsView, walletState, DOCUMENTS, CITIES } from "./captain.mjs";
import { haversineKm } from "../../shared/fare.js";

const round1 = (n) => Math.round(n * 10) / 10;
const IST = 5.5 * 3600_000;
const DAY = 86400_000;
const ACTIVE = rides.ACTIVE_STATUSES;
const inList = (a) => a.map((s) => `'${s}'`).join(",");

// City centres used to scope Regional Managers to their region.
const REGION_CENTERS = {
  Mangaluru: { lat: 12.9141, lng: 74.856 }, Udupi: { lat: 13.3409, lng: 74.7421 }, Manipal: { lat: 13.3525, lng: 74.7928 },
  Surathkal: { lat: 13.0108, lng: 74.7943 }, Kasaragod: { lat: 12.4996, lng: 74.9869 }, Puttur: { lat: 12.7597, lng: 75.2016 },
  Moodabidri: { lat: 13.0687, lng: 74.9946 }, Karkala: { lat: 13.2155, lng: 74.9944 },
};
const REGION_KM = 25;
const regionOf = (admin) => (admin.role === "REGIONAL_MANAGER" && admin.region ? admin.region : null);
const inRegion = (admin, point) => {
  const r = regionOf(admin);
  if (!r || !point) return true;
  const c = REGION_CENTERS[r];
  return c ? haversineKm(c, point) <= REGION_KM : true;
};

const maskEmail = (e) => {
  const [u, d] = String(e).split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
};
const contact = (admin, mobile, email) => (can(admin, "customers.pii") ? { phone: formatMobile(mobile), email } : { phone: maskMobile(mobile), email: maskEmail(email), masked: true });

/** Channels that actually deliver today. Flip EMAIL/SMS to true only after wiring a real provider in. */
const DELIVERY_CHANNELS = { IN_APP: true, EMAIL: false, SMS: false };

/* ---------------- date ranges (IST) ---------------- */
const dayStart = (t) => Math.floor((t + IST) / DAY) * DAY - IST;
function parseRange(url) {
  const r = url.searchParams.get("range") || "7d";
  const today = dayStart(now());
  if (r === "today") return { key: r, from: today, to: now() + 1 };
  if (r === "yesterday") return { key: r, from: today - DAY, to: today };
  if (r === "30d") return { key: r, from: today - 29 * DAY, to: now() + 1 };
  if (r === "custom") {
    const f = Date.parse(`${url.searchParams.get("from")}T00:00:00+05:30`);
    const t = Date.parse(`${url.searchParams.get("to")}T00:00:00+05:30`);
    if (!Number.isFinite(f) || !Number.isFinite(t) || t < f) throw new HttpError(400, "Choose a valid custom date range.");
    if (t - f > 366 * DAY) throw new HttpError(400, "Custom ranges can be up to one year.");
    return { key: r, from: f, to: t + DAY };
  }
  return { key: "7d", from: today - 6 * DAY, to: now() + 1 };
}
function daysIn(range) {
  const out = [];
  for (let d = dayStart(range.from); d < range.to; d += DAY) out.push(d);
  return out.slice(-62);
}

/* ---------------- views ---------------- */
async function bookingRow(admin, b) {
  const cu = await sql("SELECT name, mobile, email FROM users WHERE id = ?").get(b.customer_id);
  const ca = b.captain_id ? await sql("SELECT c.name, c.mobile, v.reg_number FROM captains c LEFT JOIN captain_vehicles v ON v.captain_id = c.id WHERE c.id = ?").get(b.captain_id) : null;
  return {
    id: b.id, code: b.code, status: b.status, vehicle: b.vehicle, createdAt: b.created_at, updatedAt: b.updated_at,
    pickup: { address: b.pickup_address, lat: b.pickup_lat, lng: b.pickup_lng }, destination: { address: b.drop_address, lat: b.drop_lat, lng: b.drop_lng },
    fare: b.final_fare ?? b.est_fare, payable: b.final_payable ?? (b.est_fare - (b.discount || 0)), discount: b.discount || 0, paymentMethod: b.payment_method,
    customer: cu ? { id: b.customer_id, name: cu.name } : null,
    captain: ca ? { id: b.captain_id, name: ca.name, regNumber: ca.reg_number } : null,
    serviceArea: b.service_area, cancelledBy: b.cancelled_by,
  };
}
async function bookingDetail(admin, b) {
  const base = await rides.bookingForCustomer(b);
  const cu = await sql("SELECT id, name, mobile, email, status FROM users WHERE id = ?").get(b.customer_id);
  const ca = b.captain_id ? await sql("SELECT * FROM captains WHERE id = ?").get(b.captain_id) : null;
  const presence = ca ? await sql("SELECT lat, lng, loc_at, online FROM captain_presence WHERE captain_id = ?").get(ca.id) : null;
  const offers = (await sql(`SELECT o.*, c.name AS captain_name FROM ride_offers o JOIN captains c ON c.id = o.captain_id WHERE o.booking_id = ? ORDER BY o.offered_at`).all(b.id))
    .map((o) => ({ captainId: o.captain_id, captain: o.captain_name, status: o.status, distanceKm: o.distance_km, etaMin: o.eta_min, offeredAt: o.offered_at, respondedAt: o.responded_at, reason: o.reason }));
  return {
    ...base,
    otp: undefined, // never shown in management
    timeline: await sql("SELECT status, actor, note, at FROM booking_events WHERE booking_id = ? ORDER BY id").all(b.id),
    customer: cu ? { id: cu.id, name: cu.name, status: cu.status, ...contact(admin, cu.mobile, cu.email) } : null,
    captain: ca ? {
      id: ca.id, name: ca.name, phone: can(admin, "captains.view") ? formatMobile(ca.mobile) : maskMobile(ca.mobile),
      rating: ca.rating_count ? round1(ca.rating_sum / ca.rating_count) : null, vehicle: base.captain?.vehicle || null,
      location: can(admin, "live.view") && presence?.lat != null ? { lat: presence.lat, lng: presence.lng, at: presence.loc_at } : null,
    } : null,
    offers,
    track: can(admin, "live.view") ? await sql("SELECT lat, lng, phase, at FROM ride_track WHERE booking_id = ? ORDER BY id").all(b.id) : [],
    nearbyCaptains: b.status === "REQUEST_RECEIVED" && can(admin, "live.view") ? await rides.nearbyCaptainsFor(b) : [],
    earnings: b.final_fare != null ? { gross: b.final_fare, discount: b.discount, payable: b.final_payable, commission: b.commission, platformFee: rides.feeOf(b), captainNet: b.captain_earning } : null,
    cases: await sql("SELECT id, code, category, status, priority FROM support_tickets WHERE booking_id = ? ORDER BY id DESC").all(b.id),
    matchRadiusKm: await rides.matchRadiusFor(b.vehicle),
  };
}
async function captainSummary(c) {
  const v = await sql("SELECT category, reg_number FROM captain_vehicles WHERE captain_id = ?").get(c.id);
  const p = await sql("SELECT online, loc_at FROM captain_presence WHERE captain_id = ?").get(c.id);
  const st = await sql("SELECT COUNT(*) AS rides, COALESCE(SUM(captain_earning), 0) AS earned FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED'").get(c.id);
  const photo = await sql("SELECT version FROM captain_documents WHERE captain_id = ? AND type = 'PROFILE_PHOTO'").get(c.id);
  return {
    id: c.id, name: c.name, mobile: formatMobile(c.mobile), email: c.email, city: c.city, status: c.status, createdAt: c.created_at, submittedAt: c.submitted_at,
    vehicle: v ? { category: v.category, regNumber: v.reg_number } : null,
    online: Boolean(p?.online && p.loc_at >= now() - config.dispatch.locationFreshSec * 1000),
    rating: c.rating_count ? round1(c.rating_sum / c.rating_count) : null, ratingCount: c.rating_count,
    completedRides: st.rides, earnings: st.earned,
    photoUrl: photo ? `/api/mgmt/captains/${c.id}/documents/PROFILE_PHOTO/file?v=${photo.version}` : null,
  };
}
const today = () => new Date(now() + IST).toISOString().slice(0, 10);
async function mgmtDocuments(admin, captainId) {
  const base = `/api/mgmt/captains/${captainId}/documents`;
  const extra = new Map((await sql("SELECT type, expires_on, reviewed_by FROM captain_documents WHERE captain_id = ?").all(captainId)).map((d) => [d.type, d]));
  return (await documentsView(captainId, base)).map((d) => {
    const x = extra.get(d.type);
    const expired = x?.expires_on && x.expires_on < today();
    return { ...d, status: expired && d.status !== "MISSING" ? "EXPIRED" : d.status, expiresOn: x?.expires_on || null, reviewedBy: x?.reviewed_by || null, url: can(admin, "documents.view") || d.type === "PROFILE_PHOTO" ? d.url : null };
  });
}

/* ---------------- dashboard ---------------- */
async function dashboard(admin, url) {
  const range = parseRange(url);
  const fresh = now() - config.dispatch.locationFreshSec * 1000;
  const count = async (q, ...a) => (await sql(q).get(...a)).n;
  const approved = await count("SELECT COUNT(*) AS n FROM captains WHERE status IN ('APPROVED', 'ACTIVE')");
  const online = await count("SELECT COUNT(*) AS n FROM captain_presence p JOIN captains c ON c.id = p.captain_id WHERE p.online = 1 AND p.loc_at >= ? AND c.status IN ('APPROVED','ACTIVE')", fresh);
  const inRange = await sql(`SELECT COUNT(*) AS bookings,
      SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END) AS cancelled,
      COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN final_fare END), 0) AS gross,
      COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN final_payable END), 0) AS payments,
      COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN commission END), 0) AS commission,
      COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN captain_earning END), 0) AS "captainEarnings",
      COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN discount END), 0) AS discounts,
      COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN COALESCE(platform_fee, 5) END), 0) AS fees
    FROM bookings WHERE created_at >= ? AND created_at < ?`).get(range.from, range.to);
  const platformFees = inRange.fees;
  const t0 = dayStart(now());
  const series = (await Promise.all(daysIn(range).map(async (d) => {
    const r = await sql("SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN 1 ELSE 0 END) AS done, COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN final_fare END), 0) AS gross, COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN commission END), 0) + COALESCE(SUM(CASE WHEN status = 'RIDE_COMPLETED' THEN COALESCE(platform_fee, 5) END), 0) AS platform FROM bookings WHERE created_at >= ? AND created_at < ?").get(d, d + DAY);
    return {
      day: d, bookings: r.n, completed: r.done || 0, revenue: r.gross, platformRevenue: r.platform,
      newCustomers: await count("SELECT COUNT(*) AS n FROM users WHERE created_at >= ? AND created_at < ?", d, d + DAY),
      newCaptains: await count("SELECT COUNT(*) AS n FROM captains WHERE created_at >= ? AND created_at < ?", d, d + DAY),
    };
  })));
  const statusDist = await sql("SELECT status, COUNT(*) AS n FROM bookings WHERE created_at >= ? AND created_at < ? GROUP BY status").all(range.from, range.to);
  const avgRide = await sql("SELECT AVG(rating) AS a, COUNT(rating) AS n FROM bookings WHERE rating IS NOT NULL AND rated_at >= ? AND rated_at < ?").get(range.from, range.to);
  const avgCaptain = await sql("SELECT AVG(CAST(rating_sum AS REAL) / rating_count) AS a FROM captains WHERE rating_count > 0").get();
  const alerts = [];
  const sos = await count("SELECT COUNT(*) AS n FROM sos_events WHERE status = 'OPEN'");
  if (sos) alerts.push({ level: "critical", kind: "SOS", text: `${sos} open SOS alert${sos > 1 ? "s" : ""}`, link: "/support?category=SOS" });
  const waiting = (await sql("SELECT COUNT(*) AS n FROM bookings WHERE status = 'REQUEST_RECEIVED' AND search_started_at < ?").get(now() - 60_000)).n;
  if (waiting) alerts.push({ level: "warning", kind: "DISPATCH", text: `${waiting} request${waiting > 1 ? "s" : ""} waiting over 1 minute for a captain`, link: "/dispatch" });
  const urgent = await count("SELECT COUNT(*) AS n FROM support_tickets WHERE priority IN ('URGENT', 'HIGH') AND status IN ('OPEN', 'IN_PROGRESS', 'ESCALATED')");
  if (urgent) alerts.push({ level: "warning", kind: "SUPPORT", text: `${urgent} high-priority support case${urgent > 1 ? "s" : ""} open`, link: "/support" });
  const pendingCount = await count("SELECT COUNT(*) AS n FROM captains WHERE status = 'PENDING_VERIFICATION'");
  if (pendingCount) alerts.push({ level: "info", kind: "VERIFICATION", text: `${pendingCount} captain application${pendingCount > 1 ? "s" : ""} awaiting verification`, link: "/captains?status=PENDING_VERIFICATION" });
  const expired = await count("SELECT COUNT(DISTINCT captain_id) AS n FROM captain_documents WHERE expires_on IS NOT NULL AND expires_on < ?", today());
  if (expired) alerts.push({ level: "warning", kind: "DOCUMENTS", text: `${expired} captain${expired > 1 ? "s have" : " has"} expired documents`, link: "/captains" });
  return {
    range,
    totals: {
      customers: await count("SELECT COUNT(*) AS n FROM users"),
      captains: await count("SELECT COUNT(*) AS n FROM captains"),
      approvedCaptains: approved,
      pendingApprovals: pendingCount,
      onlineCaptains: online,
      offlineCaptains: Math.max(0, approved - online),
      activeRides: await count(`SELECT COUNT(*) AS n FROM bookings WHERE status IN (${inList(ACTIVE)})`),
      pendingRequests: await count("SELECT COUNT(*) AS n FROM bookings WHERE status = 'REQUEST_RECEIVED'"),
      scheduled: await count("SELECT COUNT(*) AS n FROM bookings WHERE status = 'SCHEDULED'"),
      bookingsToday: await count("SELECT COUNT(*) AS n FROM bookings WHERE created_at >= ?", t0),
      bookingsWeek: await count("SELECT COUNT(*) AS n FROM bookings WHERE created_at >= ?", rides.startOfWeek()),
      bookingsMonth: await count("SELECT COUNT(*) AS n FROM bookings WHERE created_at >= ?", rides.startOfMonth()),
      avgRideRating: avgRide.a ? round1(avgRide.a) : null,
      ratingsCount: avgRide.n,
      avgCaptainRating: avgCaptain.a ? round1(avgCaptain.a) : null,
      avgCustomerRating: null, // captains don't rate customers yet
    },
    period: {
      bookings: inRange.bookings, completed: inRange.completed || 0, cancelled: inRange.cancelled || 0,
      grossRevenue: inRange.gross, customerPayments: inRange.payments, discounts: inRange.discounts,
      commission: inRange.commission, platformFees, platformRevenue: inRange.commission + platformFees - inRange.discounts, captainEarnings: inRange.captainEarnings,
    },
    series,
    statusDistribution: statusDist.map((s) => ({ status: s.status, count: s.n })),
    recentBookings: (await Promise.all((await sql("SELECT * FROM bookings ORDER BY created_at DESC LIMIT 8").all()).map(async (b) => await bookingRow(admin, b)))),
    recentCustomers: (await sql("SELECT id, name, created_at FROM users ORDER BY created_at DESC LIMIT 6").all()).map((u) => ({ id: u.id, name: u.name, createdAt: u.created_at })),
    recentCaptains: (await Promise.all((await sql("SELECT * FROM captains ORDER BY created_at DESC LIMIT 6").all()).map(captainSummary))),
    pendingApprovals: (await Promise.all((await sql("SELECT * FROM captains WHERE status = 'PENDING_VERIFICATION' ORDER BY submitted_at LIMIT 8").all()).map(captainSummary))),
    alerts,
  };
}

/* ---------------- live operations ---------------- */
async function live(admin) {
  const fresh = now() - config.dispatch.locationFreshSec * 1000;
  const bookings = (await Promise.all((await sql(`SELECT * FROM bookings WHERE status IN ('REQUEST_RECEIVED', ${inList(ACTIVE)}) OR (status IN ('RIDE_COMPLETED','CANCELLED') AND updated_at >= ?) ORDER BY created_at DESC LIMIT 300`).all(now() - 3 * 3600_000))
    .filter((b) => inRegion(admin, { lat: b.pickup_lat, lng: b.pickup_lng }))
    .map(async (b) => {
      const row = await bookingRow(admin, b);
      const p = b.captain_id && ACTIVE.includes(b.status) ? await sql("SELECT lat, lng, loc_at FROM captain_presence WHERE captain_id = ?").get(b.captain_id) : null;
      return { ...row, captainLocation: p?.lat != null ? { lat: p.lat, lng: p.lng, at: p.loc_at } : null, searchingSec: b.status === "REQUEST_RECEIVED" ? Math.round((now() - b.search_started_at) / 1000) : null };
    })));
  const region = regionOf(admin);
  const captains = (await Promise.all((await sql(`SELECT c.id, c.name, c.city, c.status, p.lat, p.lng, p.loc_at, p.heading, v.category, v.reg_number FROM captain_presence p
                        JOIN captains c ON c.id = p.captain_id LEFT JOIN captain_vehicles v ON v.captain_id = c.id WHERE p.online = 1 AND p.lat IS NOT NULL`).all())
    .filter((c) => !region || c.city === region || inRegion(admin, c))
    .map(async (c) => {
      const active = await rides.activeBookingForCaptain(c.id);
      return { id: c.id, name: c.name, vehicle: c.category, regNumber: c.reg_number, location: { lat: c.lat, lng: c.lng, heading: c.heading, at: c.loc_at }, stale: c.loc_at < fresh, busy: Boolean(active), bookingId: active?.id || null, bookingStatus: active?.status || null };
    })));
  return { bookings, captains, radiusKm: config.dispatch.radiusKm, serviceAreas: config.serviceAreas, region };
}

/* ---------------- finance ---------------- */
async function finance(admin, url) {
  const range = parseRange(url);
  const r = await sql(`SELECT COUNT(*) AS rides, COALESCE(SUM(final_fare), 0) AS gross, COALESCE(SUM(final_payable), 0) AS payments,
      COALESCE(SUM(CASE WHEN payment_method LIKE 'Cash%' THEN final_payable END), 0) AS cash,
      COALESCE(SUM(CASE WHEN payment_method NOT LIKE 'Cash%' THEN final_payable END), 0) AS online,
      COALESCE(SUM(discount), 0) AS discounts, COALESCE(SUM(commission), 0) AS commission, COALESCE(SUM(captain_earning), 0) AS "captainNet", COALESCE(SUM(COALESCE(platform_fee, 5)), 0) AS fees
      FROM bookings WHERE status = 'RIDE_COMPLETED' AND completed_at >= ? AND completed_at < ?`).get(range.from, range.to);
  const extras = await sql("SELECT type, COALESCE(SUM(amount), 0) AS total FROM captain_ledger WHERE type IN ('INCENTIVE', 'CANCELLATION_COMPENSATION') AND created_at >= ? AND created_at < ? GROUP BY type").all(range.from, range.to);
  const incentives = extras.find((e) => e.type === "INCENTIVE")?.total || 0;
  const compensation = extras.find((e) => e.type === "CANCELLATION_COMPENSATION")?.total || 0;
  const cancelFees = (await sql("SELECT COALESCE(SUM(cancel_fee), 0) AS n FROM bookings WHERE cancelled_at >= ? AND cancelled_at < ?").get(range.from, range.to)).n;
  const refunds = await sql("SELECT status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM refunds WHERE created_at >= ? AND created_at < ? GROUP BY status").all(range.from, range.to);
  const balances = await sql("SELECT c.id, c.name, COALESCE(SUM(l.amount), 0) AS balance FROM captains c JOIN captain_ledger l ON l.captain_id = c.id GROUP BY c.id").all();
  const pendingPayouts = (await sql("SELECT COALESCE(SUM(amount), 0) AS n FROM captain_payouts WHERE status = 'PENDING'").get()).n;
  const confirmed = (await sql("SELECT COALESCE(SUM(amount), 0) AS n FROM captain_payouts WHERE status = 'CONFIRMED' AND COALESCE(confirmed_at, created_at) >= ? AND COALESCE(confirmed_at, created_at) < ?").get(range.from, range.to)).n;
  const platformFees = r.fees;
  return {
    range,
    totals: {
      rides: r.rides, grossRideValue: r.gross, customerPayments: r.payments, cashCollectedByCaptains: r.cash, onlinePayments: r.online,
      discounts: r.discounts, platformCommission: r.commission, platformFees, platformRevenue: r.commission + platformFees - r.discounts,
      captainEarnings: r.captainNet + incentives + compensation, captainRideEarnings: r.captainNet, incentives, cancellationCompensation: compensation, cancellationFees: cancelFees,
      taxes: null, // GST is not configured yet
      refunds: Object.fromEntries(refunds.map((x) => [x.status, { count: x.n, total: x.total }])),
      outstandingPayouts: balances.reduce((s, b) => s + Math.max(0, b.balance), 0),
      commissionDueFromCaptains: balances.reduce((s, b) => s + Math.max(0, -b.balance), 0),
      payoutsPendingConfirmation: pendingPayouts,
      completedPayouts: confirmed,
    },
    commissionRate: config.ride.commissionRate,
    platformFee: config.ride.platformFee,
    paymentsNote: "Online payments are in demo mode: no payment gateway is connected, so online amounts are recorded but not collected.",
    series: (await Promise.all(daysIn(range).map(async (d) => {
      const x = await sql("SELECT COALESCE(SUM(final_fare), 0) AS gross, COALESCE(SUM(commission), 0) AS commission, COUNT(*) AS n, COALESCE(SUM(captain_earning), 0) AS captain, COALESCE(SUM(COALESCE(platform_fee, 5)), 0) AS fees FROM bookings WHERE status = 'RIDE_COMPLETED' AND completed_at >= ? AND completed_at < ?").get(d, d + DAY);
      return { day: d, gross: x.gross, platform: x.commission + x.fees, captain: x.captain };
    }))),
    captainBalances: (await Promise.all(balances.filter((b) => b.balance !== 0).sort((a, b) => b.balance - a.balance).slice(0, 100)
      .map(async (b) => ({ ...b, pendingPayout: await sql("SELECT id, amount FROM captain_payouts WHERE captain_id = ? AND status = 'PENDING'").get(b.id) || null })))),
    payouts: (await sql("SELECT p.*, c.name FROM captain_payouts p JOIN captains c ON c.id = p.captain_id ORDER BY p.created_at DESC LIMIT 100").all())
      .map((p) => ({ id: p.id, captainId: p.captain_id, captain: p.name, amount: p.amount, method: p.method, reference: p.reference, utr: p.utr, status: p.status, createdBy: p.created_by, createdAt: p.created_at, confirmedAt: p.confirmed_at })),
    refunds: (await sql("SELECT r.*, b.code FROM refunds r LEFT JOIN bookings b ON b.id = r.booking_id ORDER BY r.created_at DESC LIMIT 100").all())
      .map((x) => ({ id: x.id, bookingCode: x.code, caseId: x.case_id, amount: x.amount, reason: x.reason, status: x.status, providerRef: x.provider_ref, decidedBy: x.decided_by, createdAt: x.created_at, updatedAt: x.updated_at })),
  };
}
async function financeRides(range) {
  return (await sql(`SELECT b.*, c.name AS captain_name FROM bookings b LEFT JOIN captains c ON c.id = b.captain_id WHERE b.status = 'RIDE_COMPLETED' AND b.completed_at >= ? AND b.completed_at < ? ORDER BY b.completed_at DESC LIMIT 1000`).all(range.from, range.to))
    .map((b) => ({ code: b.code, completedAt: b.completed_at, vehicle: b.vehicle, captain: b.captain_name, payment: b.payment_method, distanceKm: b.final_distance_km, gross: b.final_fare, discount: b.discount, payable: b.final_payable, commission: b.commission, platformFee: rides.feeOf(b), captainNet: b.captain_earning, promo: b.promo_code }));
}
const csv = (rows, cols) => {
  const esc = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `\uFEFF${[cols.map((c) => c[0]).join(","), ...rows.map((r) => cols.map((c) => esc(typeof c[1] === "function" ? c[1](r) : r[c[1]])).join(","))].join("\r\n")}\r\n`;
};
const istTime = (t) => (t ? new Date(t + IST).toISOString().replace("T", " ").slice(0, 16) : "");

/* ---------------- notifications ---------------- */
async function audienceRecipients(a) {
  switch (a?.type) {
    case "ALL_CUSTOMERS": return (await sql("SELECT id FROM users WHERE status = 'ACTIVE'").all()).map((r) => ["customer", r.id]);
    case "ALL_CAPTAINS": return (await sql("SELECT id FROM captains WHERE status IN ('APPROVED','ACTIVE','PENDING_VERIFICATION')").all()).map((r) => ["captain", r.id]);
    case "CUSTOMERS": { const ids = (a.ids || []).slice(0, 1000).map(String); return (ids.length ? await sql("SELECT id FROM users WHERE id = ANY(?::text[])").all(ids) : []).map((r) => ["customer", r.id]); }
    case "CAPTAINS": { const ids = (a.ids || []).slice(0, 1000).map(String); return (ids.length ? await sql("SELECT id FROM captains WHERE id = ANY(?::text[])").all(ids) : []).map((r) => ["captain", r.id]); }
    case "REGION": {
      if (!REGION_CENTERS[a.region]) throw new HttpError(400, "Choose a region.");
      const caps = (await sql("SELECT id FROM captains WHERE city = ? AND status IN ('APPROVED','ACTIVE')").all(a.region)).map((r) => ["captain", r.id]);
      // Customers whose most recent pickup was in the region.
      const custs = (await sql("SELECT customer_id, pickup_lat, pickup_lng FROM bookings b WHERE created_at = (SELECT MAX(created_at) FROM bookings WHERE customer_id = b.customer_id)").all())
        .filter((r) => haversineKm(REGION_CENTERS[a.region], { lat: r.pickup_lat, lng: r.pickup_lng }) <= REGION_KM).map((r) => ["customer", r.customer_id]);
      return a.role === "captain" ? caps : a.role === "customer" ? custs : [...caps, ...custs];
    }
    case "VEHICLE": return (await sql("SELECT c.id FROM captains c JOIN captain_vehicles v ON v.captain_id = c.id WHERE v.category = ? AND c.status IN ('APPROVED','ACTIVE')").all(a.vehicle)).map((r) => ["captain", r.id]);
    default: throw new HttpError(400, "Choose an audience.");
  }
}

/* ---------------- routes ---------------- */
export async function mgmtRoutes(req, res, url) {
  if (!url.pathname.startsWith("/api/mgmt/")) return false;
  const path = url.pathname.slice("/api/mgmt".length);
  const method = req.method;
  const send = (status, body) => (sendJson(res, status, body), true);
  let m;

  /* ----- public: setup, login, password reset ----- */
  if (path === "/setup" && method === "GET") return send(200, { needsSetup: await needsSetup() });
  if (path === "/setup" && method === "POST") {
    if (!await needsSetup()) throw new HttpError(409, "Setup is already complete.");
    const body = await readJson(req);
    const given = Buffer.from(String(body.setupKey || ""));
    const expected = Buffer.from(config.adminKey);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new HttpError(401, "That setup key is wrong. It's printed in the server log (or set with ADMIN_KEY).");
    const admin = await createAdmin({ name: cleanText(body.name, "Name", 60), email: cleanEmail(body.email), password: cleanPassword(body.password), role: "SUPER_ADMIN" });
    await audit(admin, "SETUP", admin.email);
    await startAdminSession(req, res, admin);
    return send(201, { admin: adminView(admin), permissions: await permissionsFor(admin.role) });
  }
  if (path === "/auth/login" && method === "POST") {
    const body = await readJson(req);
    const email = cleanEmail(body.email);
    rateLimit(`mlogin:${req.socket.remoteAddress}:${email}`, 8, 15 * 60_000);
    const a = await sql("SELECT * FROM admin_users WHERE email = ?").get(email);
    const ok = await verifyPassword(typeof body.password === "string" ? body.password : "", a ? a.password_hash : DUMMY_HASH);
    if (!a || !ok) throw new HttpError(401, "Email or password is incorrect.");
    if (a.status !== "ACTIVE") throw new HttpError(403, "This admin account is disabled.");
    await startAdminSession(req, res, a);
    await audit(a, "LOGIN", a.email);
    return send(200, { admin: adminView(a), permissions: await permissionsFor(a.role) });
  }
  if (path === "/auth/forgot" && method === "POST") {
    const body = await readJson(req);
    const email = cleanEmail(body.email);
    rateLimit(`mforgot:${email}`, 5, 15 * 60_000);
    const a = await sql("SELECT * FROM admin_users WHERE email = ? AND status = 'ACTIVE'").get(email);
    if (a) await issuePasswordReset(a);
    return send(200, { ok: true, delivery: "server-log" });
  }
  if (path === "/auth/reset" && method === "POST") {
    const body = await readJson(req);
    const password = cleanPassword(body.password);
    const adminId = await consumePasswordReset(body.token);
    const hash = await hashPassword(password);
    await tx(async () => {
      await sql("UPDATE admin_users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(hash, adminId);
      await sql("DELETE FROM admin_sessions WHERE admin_id = ?").run(adminId);
    });
    await audit(await sql("SELECT * FROM admin_users WHERE id = ?").get(adminId), "PASSWORD_RESET");
    return send(200, { ok: true });
  }

  /* ----- signed in ----- */
  const admin = await requireMgmt(req);
  const need = (p) => requirePermission(admin, p);

  if (path === "/auth/me" && method === "GET") {
    return send(200, { admin: adminView(admin), permissions: admin.permissions, roles: ROLES, permissionCatalogue: PERMISSIONS, cities: CITIES, vehicleCategories: (await pricing.listCategories()).map((c) => ({ key: c.key, label: c.label, enabled: c.enabled })) });
  }
  if (path === "/auth/logout" && method === "POST") {
    await audit(admin, "LOGOUT");
    await endAdminSession(req, res);
    return send(200, { ok: true });
  }
  if (path === "/auth/change-password" && method === "POST") {
    const body = await readJson(req);
    if (!(await verifyPassword(String(body.current || ""), admin.password_hash))) throw new HttpError(400, "Your current password is incorrect.");
    const hash = await hashPassword(cleanPassword(body.password));
    await sql("UPDATE admin_users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(hash, admin.id);
    await audit(admin, "PASSWORD_CHANGED");
    return send(200, { ok: true });
  }
  if (path === "/auth/profile" && method === "PATCH") {
    const body = await readJson(req);
    await sql("UPDATE admin_users SET name = ? WHERE id = ?").run(cleanText(body.name, "Name", 60), admin.id);
    return send(200, { admin: adminView(await sql("SELECT * FROM admin_users WHERE id = ?").get(admin.id)) });
  }

  /* ----- dashboard & live ----- */
  if (path === "/dashboard" && method === "GET") { need("dashboard.view"); return send(200, await dashboard(admin, url)); }
  if (path === "/live" && method === "GET") { need("live.view"); return send(200, await live(admin)); }

  /* ----- rides & dispatch ----- */
  if (path === "/rides" && method === "GET") {
    need("rides.view");
    const where = [];
    const args = [];
    const status = url.searchParams.get("status");
    if (status === "ACTIVE") where.push(`status IN (${inList(ACTIVE)})`);
    else if (status) { where.push("status = ?"); args.push(status); }
    const vehicle = url.searchParams.get("vehicle");
    if (vehicle) { where.push("vehicle = ?"); args.push(vehicle); }
    if (url.searchParams.get("range")) { const r = parseRange(url); where.push("created_at >= ? AND created_at < ?"); args.push(r.from, r.to); }
    const q = (url.searchParams.get("q") || "").trim();
    if (q) { where.push("(code ILIKE ? OR pickup_address ILIKE ? OR drop_address ILIKE ?)"); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const rows = (await sql(`SELECT * FROM bookings ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT 300`).all(...args))
      .filter((b) => inRegion(admin, { lat: b.pickup_lat, lng: b.pickup_lng }));
    return send(200, { rides: (await Promise.all(rows.map(async (b) => await bookingRow(admin, b)))) });
  }
  if (path === "/dispatch" && method === "GET") {
    need("rides.view");
    const searching = (await Promise.all((await sql("SELECT * FROM bookings WHERE status = 'REQUEST_RECEIVED' ORDER BY created_at").all())
      .filter((b) => inRegion(admin, { lat: b.pickup_lat, lng: b.pickup_lng }))
      .map(async (b) => {
        const o = await sql("SELECT COUNT(*) AS sent, COUNT(*) FILTER (WHERE status = 'REJECTED') AS rejected, COUNT(*) FILTER (WHERE status = 'EXPIRED') AS expired, COUNT(*) FILTER (WHERE status = 'OFFERED') AS pending FROM ride_offers WHERE booking_id = ?").get(b.id);
        return { ...await bookingRow(admin, b), searchingSec: Math.round((now() - b.search_started_at) / 1000), offers: { sent: o.sent, rejected: o.rejected || 0, expired: o.expired || 0, pending: o.pending || 0 } };
      })));
    const statusFilter = url.searchParams.get("offerStatus");
    const recent = (await sql(`SELECT o.*, b.code, b.vehicle, c.name AS captain_name FROM ride_offers o JOIN bookings b ON b.id = o.booking_id JOIN captains c ON c.id = o.captain_id
                        ${statusFilter ? "WHERE o.status = ?" : ""} ORDER BY o.offered_at DESC LIMIT 150`).all(...(statusFilter ? [statusFilter] : [])))
      .map((o) => ({ bookingId: o.booking_id, code: o.code, vehicle: o.vehicle, captainId: o.captain_id, captain: o.captain_name, status: o.status, distanceKm: o.distance_km, etaMin: o.eta_min, offeredAt: o.offered_at, respondedAt: o.responded_at, reason: o.reason }));
    const since = now() - DAY;
    const stats = await sql("SELECT status, COUNT(*) AS n FROM ride_offers WHERE offered_at >= ? GROUP BY status").all(since);
    return send(200, { searching, recentOffers: recent, last24h: Object.fromEntries(stats.map((s) => [s.status, s.n])), settings: currentSettings() });
  }
  if ((m = path.match(/^\/rides\/([0-9a-f-]{36})(?:\/(cancel|offer))?$/))) {
    const b = await rides.getBooking(m[1]);
    if (!b) throw new HttpError(404, "Booking not found.");
    if (!m[2] && method === "GET") { need("rides.view"); return send(200, { ride: await bookingDetail(admin, b) }); }
    if (m[2] === "cancel" && method === "POST") {
      need("rides.manage");
      const body = await readJson(req);
      const after = await rides.adminCancelBooking(b.id, body.reason, admin.name);
      await audit(admin, "RIDE_CANCELLED", b.code, { reason: body.reason, status: b.status });
      return send(200, { ride: await bookingDetail(admin, after) });
    }
    if (m[2] === "offer" && method === "POST") {
      need("rides.manage");
      const body = await readJson(req);
      const after = await rides.adminOfferToCaptain(b.id, String(body.captainId || ""));
      await audit(admin, "MANUAL_OFFER", b.code, { captainId: body.captainId });
      return send(200, { ride: await bookingDetail(admin, after) });
    }
  }

  /* ----- captains ----- */
  if (path === "/captains" && method === "GET") {
    need("captains.view");
    const where = [];
    const args = [];
    const status = url.searchParams.get("status");
    if (status) { where.push("c.status = ?"); args.push(status); }
    const vehicle = url.searchParams.get("vehicle");
    if (vehicle) { where.push("v.category = ?"); args.push(vehicle); }
    const q = (url.searchParams.get("q") || "").trim();
    if (q) { where.push("(c.name ILIKE ? OR c.mobile ILIKE ? OR c.email ILIKE ? OR v.reg_number ILIKE ?)"); args.push(`%${q}%`, `%${q.replace(/\D/g, "") || q}%`, `%${q}%`, `%${q.toUpperCase()}%`); }
    const region = regionOf(admin);
    if (region) { where.push("c.city = ?"); args.push(region); }
    let rows = (await Promise.all((await sql(`SELECT c.* FROM captains c LEFT JOIN captain_vehicles v ON v.captain_id = c.id ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY COALESCE(c.submitted_at, c.created_at) DESC LIMIT 500`).all(...args)).map(captainSummary)));
    const online = url.searchParams.get("online");
    if (online === "1") rows = rows.filter((c) => c.online);
    if (online === "0") rows = rows.filter((c) => !c.online);
    const counts = Object.fromEntries((await sql("SELECT status, COUNT(*) AS n FROM captains GROUP BY status").all()).map((r) => [r.status, r.n]));
    return send(200, { captains: rows, counts });
  }
  if ((m = path.match(/^\/captains\/([0-9a-f-]{36})(?:\/(status|documents\/([A-Z_]+)(\/file|\/review)?))?$/))) {
    const c = await sql("SELECT * FROM captains WHERE id = ?").get(m[1]);
    if (!c) throw new HttpError(404, "Captain not found.");
    if (regionOf(admin) && c.city !== regionOf(admin)) throw new HttpError(403, "This captain is outside your region.");
    const [, , action, docType, docAction] = m;

    if (!action && method === "GET") {
      need("captains.view");
      const view = await captainView(c);
      const p = await sql("SELECT * FROM captain_presence WHERE captain_id = ?").get(c.id);
      const recent = (await Promise.all((await sql("SELECT * FROM bookings WHERE captain_id = ? ORDER BY created_at DESC LIMIT 30").all(c.id)).map(async (b) => await bookingRow(admin, b))));
      return send(200, {
        captain: {
          ...view, documents: await mgmtDocuments(admin, c.id), photoUrl: (await captainSummary(c)).photoUrl,
          presence: { online: Boolean(p?.online), location: can(admin, "live.view") && p?.lat != null ? { lat: p.lat, lng: p.lng, at: p.loc_at } : null },
        },
        stats: await sql("SELECT COUNT(*) AS rides, COALESCE(SUM(captain_earning),0) AS earned, COALESCE(SUM(final_fare),0) AS gross FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED'").get(c.id),
        cancelled: (await sql("SELECT COUNT(*) AS n FROM booking_events e JOIN bookings b ON b.id = e.booking_id WHERE e.status = 'CAPTAIN_CANCELLED' AND e.actor = 'captain' AND EXISTS (SELECT 1 FROM ride_offers o WHERE o.booking_id = b.id AND o.captain_id = ? AND o.status = 'CANCELLED_BY_CAPTAIN')").get(c.id)).n,
        wallet: can(admin, "finance.view") || can(admin, "captains.manage") ? await walletState(c.id) : null,
        rides: recent,
        feedback: await sql("SELECT code, rating, feedback, rated_at FROM bookings WHERE captain_id = ? AND rating IS NOT NULL ORDER BY rated_at DESC LIMIT 20").all(c.id),
        cases: await sql("SELECT s.id, s.code, s.category, s.status, s.priority, s.subject, s.role, s.created_at FROM support_tickets s LEFT JOIN bookings b ON b.id = s.booking_id WHERE (s.role = 'captain' AND s.actor_id = ?) OR b.captain_id = ? ORDER BY s.id DESC LIMIT 20").all(c.id, c.id),
        availability: await sql("SELECT online_at, offline_at, offline_reason FROM captain_availability_log WHERE captain_id = ? ORDER BY online_at DESC LIMIT 20").all(c.id),
      });
    }
    if (!action && method === "PATCH") {
      need("captains.manage");
      const body = await readJson(req);
      const before = { city: c.city, language: c.language, address: c.address };
      const city = body.city !== undefined ? cleanText(body.city, "City", 60) : c.city;
      const language = body.language !== undefined ? cleanText(body.language, "Language", 30) : c.language;
      const address = body.address !== undefined ? cleanText(body.address, "Address", 300) : c.address;
      await sql("UPDATE captains SET city = ?, language = ?, address = ?, updated_at = ? WHERE id = ?").run(city, language, address, now(), c.id);
      if (body.vehicleModel || body.vehicleColour) {
        const v = await sql("SELECT * FROM captain_vehicles WHERE captain_id = ?").get(c.id);
        if (v) await sql("UPDATE captain_vehicles SET model = ?, colour = ?, updated_at = ? WHERE captain_id = ?").run(body.vehicleModel ? cleanText(body.vehicleModel, "Model", 60) : v.model, body.vehicleColour ? cleanText(body.vehicleColour, "Colour", 30) : v.colour, now(), c.id);
      }
      await audit(admin, "CAPTAIN_UPDATED", c.id, { before, after: { city, language, address }, vehicleModel: body.vehicleModel, vehicleColour: body.vehicleColour });
      return send(200, { captain: await captainView(await sql("SELECT * FROM captains WHERE id = ?").get(c.id)) });
    }
    if (action === "status" && method === "POST") {
      const body = await readJson(req);
      const next = body.status;
      if (!["APPROVED", "REJECTED", "SUSPENDED", "PENDING_VERIFICATION"].includes(next)) throw new HttpError(400, "Unknown status.");
      need(next === "SUSPENDED" || (next === "APPROVED" && c.status === "SUSPENDED") ? "captains.manage" : "captains.verify");
      const reason = cleanText(body.reason, "Reason", 300, { required: next === "REJECTED" || next === "SUSPENDED" });
      if (next === "APPROVED") {
        if (!c.submitted_at) throw new HttpError(400, "This captain hasn't submitted an application yet.");
        const view = await captainView(c);
        if (view.missing.length || !view.vehicle) throw new HttpError(400, "This captain still has missing documents or vehicle details.");
      }
      if (next === "SUSPENDED" && await rides.activeBookingForCaptain(c.id)) throw new HttpError(409, "This captain is on a ride. Suspend after it ends.");
      await tx(async () => {
        await sql("UPDATE captains SET status = ?, status_reason = ?, approved_at = CASE WHEN ? = 'APPROVED' THEN COALESCE(approved_at, ?) ELSE approved_at END, updated_at = ? WHERE id = ?")
          .run(next, reason || null, next, now(), now(), c.id);
        if (next === "APPROVED") await sql("UPDATE captain_documents SET status = 'APPROVED', reviewed_by = COALESCE(reviewed_by, ?) WHERE captain_id = ? AND status = 'PENDING'").run(admin.name, c.id);
        if (next !== "APPROVED") {
          await sql("UPDATE captain_presence SET online = 0, updated_at = ? WHERE captain_id = ?").run(now(), c.id);
          await sql("UPDATE captain_availability_log SET offline_at = ?, offline_reason = 'ACCOUNT_STATUS' WHERE captain_id = ? AND offline_at IS NULL").run(now(), c.id);
        }
      });
      const msg = {
        APPROVED: [c.status === "SUSPENDED" ? "Account reactivated" : "You're approved!", c.status === "SUSPENDED" ? "Your captain account is active again." : "Your TULNAD Captain account is verified. Go online to start receiving rides."],
        REJECTED: ["Application not approved", "Your application needs changes. Check the reason, update your documents and resubmit."],
        SUSPENDED: ["Account suspended", "Your captain account is suspended. Contact TULNAD support for help."],
        PENDING_VERIFICATION: ["Back under review", "Your account has been returned to verification."],
      }[next];
      await notify("captain", c.id, { type: "VERIFICATION_UPDATE", title: msg[0], body: reason ? `${msg[1]} Reason: ${reason}` : msg[1], data: { status: next }, dedupeKey: `status:${c.id}:${next}:${now()}` });
      emit("captain", c.id, "account.updated", await captainView(await sql("SELECT * FROM captains WHERE id = ?").get(c.id)));
      await audit(admin, `CAPTAIN_${next}`, c.id, { from: c.status, reason });
      return send(200, { captain: await captainSummary(await sql("SELECT * FROM captains WHERE id = ?").get(c.id)) });
    }
    if (docType) {
      if (!DOCUMENTS[docType]) throw new HttpError(404, "Unknown document type.");
      const doc = await sql("SELECT * FROM captain_documents WHERE captain_id = ? AND type = ?").get(c.id, docType);
      if (!doc) throw new HttpError(404, "Not uploaded.");
      if (docAction === "/file" && method === "GET") {
        if (docType !== "PROFILE_PHOTO") need("documents.view"); // sensitive documents
        else need("captains.view");
        if (docType !== "PROFILE_PHOTO") await audit(admin, "DOCUMENT_VIEWED", c.id, { type: docType });
        sendFile(res, doc.file, { cacheable: docType === "PROFILE_PHOTO" });
        return true;
      }
      if (docAction === "/review" && method === "POST") {
        need("captains.verify");
        const body = await readJson(req);
        const status = ["APPROVED", "REJECTED", "EXPIRED"].includes(body.status) ? body.status : null;
        if (!status) throw new HttpError(400, "Document status must be APPROVED, REJECTED or EXPIRED.");
        const note = cleanText(body.note, "Reason", 200, { required: status !== "APPROVED" });
        let expiresOn = body.expiresOn ? String(body.expiresOn) : null;
        if (expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) throw new HttpError(400, "Expiry date must be YYYY-MM-DD.");
        if (status === "EXPIRED" && !expiresOn) expiresOn = today();
        // Expired / rejected documents need a fresh upload from the captain (resubmission workflow).
        await sql("UPDATE captain_documents SET status = ?, note = ?, expires_on = COALESCE(?, expires_on), reviewed_by = ? WHERE id = ?")
          .run(status === "EXPIRED" ? "REJECTED" : status, note || null, expiresOn, admin.name, doc.id);
        if (status !== "APPROVED") {
          await notify("captain", c.id, { type: "VERIFICATION_UPDATE", title: `${DOCUMENTS[docType].label} ${status === "EXPIRED" ? "has expired" : "needs attention"}`, body: `${note} Please upload a new copy from Profile → Documents.`, data: { document: docType }, dedupeKey: `doc:${doc.id}:${doc.version}:${status}` });
        }
        await audit(admin, `DOCUMENT_${status}`, c.id, { type: docType, note, expiresOn });
        return send(200, { documents: await mgmtDocuments(admin, c.id) });
      }
    }
  }

  /* ----- customers ----- */
  if (path === "/customers" && method === "GET") {
    need("customers.view");
    const q = (url.searchParams.get("q") || "").trim();
    const status = url.searchParams.get("status");
    const where = [];
    const args = [];
    if (status) { where.push("status = ?"); args.push(status); }
    if (q) { where.push("(name ILIKE ? OR email ILIKE ? OR mobile ILIKE ?)"); args.push(`%${q}%`, `%${q}%`, `%${q.replace(/\D/g, "") || q}%`); }
    const rows = (await Promise.all((await sql(`SELECT * FROM users ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT 500`).all(...args)).map(async (u) => {
      const s = await sql("SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'RIDE_COMPLETED') AS done, COUNT(*) FILTER (WHERE status = 'CANCELLED') AS cancelled, COALESCE(SUM(CASE WHEN status='RIDE_COMPLETED' THEN final_payable END),0) AS spent FROM bookings WHERE customer_id = ?").get(u.id);
      return { id: u.id, name: u.name, ...contact(admin, u.mobile, u.email), status: u.status, createdAt: u.created_at, totalRides: s.total, completedRides: s.done || 0, cancelledRides: s.cancelled || 0, spent: s.spent };
    })));
    return send(200, { customers: rows, walletSupported: false });
  }
  if ((m = path.match(/^\/customers\/([0-9a-f-]{36})(?:\/(status))?$/))) {
    const u = await sql("SELECT * FROM users WHERE id = ?").get(m[1]);
    if (!u) throw new HttpError(404, "Customer not found.");
    if (!m[2] && method === "GET") {
      need("customers.view");
      const bookings = await sql("SELECT * FROM bookings WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50").all(u.id);
      await audit(admin, "CUSTOMER_VIEWED", u.id, { pii: can(admin, "customers.pii") });
      return send(200, {
        customer: { id: u.id, name: u.name, ...contact(admin, u.mobile, u.email), status: u.status, statusReason: u.status_reason, createdAt: u.created_at, savedPlaces: (await sql("SELECT COUNT(*) AS n FROM places WHERE user_id = ?").get(u.id)).n },
        rides: (await Promise.all(bookings.map(async (b) => await bookingRow(admin, b)))),
        payments: bookings.filter((b) => b.status === "RIDE_COMPLETED" || b.cancel_fee).map((b) => ({ code: b.code, at: b.completed_at || b.cancelled_at, method: b.payment_method, status: b.payment_status, fare: b.final_fare, discount: b.discount, payable: b.final_payable ?? b.cancel_fee, kind: b.status === "RIDE_COMPLETED" ? "RIDE" : "CANCELLATION_FEE" })),
        cases: await sql("SELECT id, code, category, status, priority, subject, created_at FROM support_tickets WHERE role = 'customer' AND actor_id = ? ORDER BY id DESC").all(u.id),
        promotions: await sql("SELECT p.code, r.discount, r.status, r.at FROM promo_redemptions r JOIN promotions p ON p.id = r.promo_id WHERE r.customer_id = ? ORDER BY r.at DESC").all(u.id),
        activity: { lastBookingAt: bookings[0]?.created_at || null, activeSessions: (await sql("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?").get(u.id, now())).n },
        walletSupported: false,
      });
    }
    if (m[2] === "status" && method === "POST") {
      need("customers.manage");
      const body = await readJson(req);
      const next = body.status === "SUSPENDED" ? "SUSPENDED" : body.status === "ACTIVE" ? "ACTIVE" : null;
      if (!next) throw new HttpError(400, "Status must be SUSPENDED or ACTIVE.");
      const reason = cleanText(body.reason, "Reason", 300, { required: next === "SUSPENDED" });
      const open = await rides.openBookingForCustomer(u.id);
      if (next === "SUSPENDED" && open && ACTIVE.includes(open.status) && open.status === "RIDE_STARTED") throw new HttpError(409, "This customer is on a ride. Suspend after it ends.");
      if (next === "SUSPENDED" && open) await rides.adminCancelBooking(open.id, "Account suspended by Tulnad", admin.name);
      await tx(async () => {
        await sql("UPDATE users SET status = ?, status_reason = ? WHERE id = ?").run(next, reason || null, u.id);
        if (next === "SUSPENDED") await sql("DELETE FROM sessions WHERE user_id = ?").run(u.id);
      });
      await audit(admin, `CUSTOMER_${next}`, u.id, { reason });
      return send(200, { ok: true, status: next });
    }
  }

  /* ----- vehicle categories & pricing ----- */
  if (path === "/pricing" && method === "GET") {
    need("pricing.view");
    return send(200, {
      categories: await pricing.listCategories(),
      commissionRate: config.ride.commissionRate,
      platformFee: config.ride.platformFee,
      serviceAreas: config.serviceAreas,
      history: (await sql("SELECT * FROM pricing_history ORDER BY id DESC LIMIT 100").all()).map((h) => ({ id: h.id, admin: h.admin_name, entity: h.entity, before: h.old_json ? JSON.parse(h.old_json) : null, after: h.new_json ? JSON.parse(h.new_json) : null, at: h.at })),
    });
  }
  if (path === "/pricing/preview" && method === "POST") {
    need("pricing.view");
    const body = await readJson(req);
    return send(200, { trips: await pricing.previewFares(body.key || null, body.rules || {}) });
  }
  if (path === "/pricing/categories" && method === "POST") {
    need("pricing.edit");
    const body = await readJson(req);
    const key = cleanText(body.key, "Category key", 30);
    if (!/^Tulnad [A-Za-z0-9 ]{2,20}$/.test(key)) throw new HttpError(400, 'Category keys look like "Tulnad Premium".');
    if (await pricing.getCategoryRow(key)) throw new HttpError(409, "That category already exists.");
    const v = pricing.validateCategory(body);
    await sql(`INSERT INTO vehicle_categories (key, label, description, enabled, sort_order, capacity, base_fare, per_km, per_min, min_fare, waiting_per_min, free_waiting_min, cancel_fee,
         night_multiplier, night_start, night_end, surge_multiplier, peak_windows_json, match_radius_km, requires_permit, stop_fee, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(key, v.label, v.description, v.enabled, v.sort_order, v.capacity, v.base_fare, v.per_km, v.per_min, v.min_fare, v.waiting_per_min, v.free_waiting_min, v.cancel_fee,
        v.night_multiplier, v.night_start, v.night_end, v.surge_multiplier, v.peak_windows_json, v.match_radius_km, v.requires_permit, v.stop_fee, now());
    const after = pricing.categoryView(await pricing.getCategoryRow(key));
    await sql("INSERT INTO pricing_history (admin_id, admin_name, entity, old_json, new_json, at) VALUES (?, ?, ?, NULL, ?, ?)").run(admin.id, admin.name, key, JSON.stringify(after), now());
    await audit(admin, "CATEGORY_CREATED", key, after);
    return send(201, { category: after });
  }
  if ((m = path.match(/^\/pricing\/categories\/(.+)$/)) && method === "PUT") {
    need("pricing.edit");
    const key = decodeURIComponent(m[1]);
    const row = await pricing.getCategoryRow(key);
    if (!row) throw new HttpError(404, "Category not found.");
    const v = pricing.validateCategory(await readJson(req), row);
    const before = pricing.categoryView(row);
    await sql(`UPDATE vehicle_categories SET label = ?, description = ?, enabled = ?, sort_order = ?, capacity = ?, base_fare = ?, per_km = ?, per_min = ?, min_fare = ?, waiting_per_min = ?,
         free_waiting_min = ?, cancel_fee = ?, night_multiplier = ?, night_start = ?, night_end = ?, surge_multiplier = ?, peak_windows_json = ?, match_radius_km = ?, requires_permit = ?, stop_fee = ?, updated_at = ? WHERE key = ?`)
      .run(v.label, v.description, v.enabled, v.sort_order, v.capacity, v.base_fare, v.per_km, v.per_min, v.min_fare, v.waiting_per_min, v.free_waiting_min, v.cancel_fee,
        v.night_multiplier, v.night_start, v.night_end, v.surge_multiplier, v.peak_windows_json, v.match_radius_km, v.requires_permit, v.stop_fee, now(), key);
    const after = pricing.categoryView(await pricing.getCategoryRow(key));
    const changed = Object.keys(after).filter((k) => k !== "updatedAt" && JSON.stringify(after[k]) !== JSON.stringify(before[k]));
    if (changed.length) {
      const pick = (o) => Object.fromEntries(changed.map((k) => [k, o[k]]));
      await sql("INSERT INTO pricing_history (admin_id, admin_name, entity, old_json, new_json, at) VALUES (?, ?, ?, ?, ?, ?)").run(admin.id, admin.name, key, JSON.stringify(pick(before)), JSON.stringify(pick(after)), now());
      await audit(admin, "CATEGORY_UPDATED", key, { changed });
    }
    rides.announceRequests(key);
    return send(200, { category: after, changed });
  }

  /* ----- finance ----- */
  if (path === "/finance" && method === "GET") { need("finance.view"); return send(200, await finance(admin, url)); }
  if (path === "/finance/rides" && method === "GET") { need("finance.view"); return send(200, { rides: await financeRides(parseRange(url)) }); }
  if (path === "/finance/export.csv" && method === "GET") {
    need("finance.view");
    const range = parseRange(url);
    const type = url.searchParams.get("type") === "payouts" ? "payouts" : "rides";
    const body = type === "rides"
      ? csv(await financeRides(range), [["Completed (IST)", (r) => istTime(r.completedAt)], ["Booking", "code"], ["Vehicle", "vehicle"], ["Captain", "captain"], ["Payment", "payment"], ["Distance km", "distanceKm"], ["Gross fare", "gross"], ["Promo", "promo"], ["Discount", "discount"], ["Customer paid", "payable"], ["Commission", "commission"], ["Platform fee", "platformFee"], ["Captain net", "captainNet"]])
      : csv((await finance(admin, url)).payouts, [["Created (IST)", (r) => istTime(r.createdAt)], ["Captain", "captain"], ["Amount", "amount"], ["Status", "status"], ["Reference", "reference"], ["UTR", "utr"], ["Confirmed (IST)", (r) => istTime(r.confirmedAt)], ["Created by", "createdBy"]]);
    await audit(admin, "FINANCE_EXPORT", type, { range: range.key });
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="tulnad-${type}-${new Date(range.from + IST).toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" });
    res.end(body);
    return true;
  }
  if (path === "/pricing/platform-fee" && method === "PUT") {
    need("pricing.edit");
    const body = await readJson(req);
    const { before, after } = await saveSetting("ride", { platformFee: body.platformFee }, admin.name);
    await sql("INSERT INTO pricing_history (admin_id, admin_name, entity, old_json, new_json, at) VALUES (?, ?, 'platformFee', ?, ?, ?)").run(admin.id, admin.name, JSON.stringify({ platformFee: before.platformFee }), JSON.stringify({ platformFee: after.platformFee }), now());
    await audit(admin, "PLATFORM_FEE_CHANGED", null, { from: before.platformFee, to: after.platformFee });
    return send(200, { platformFee: after.platformFee });
  }
  if (path === "/finance/commission" && method === "PUT") {
    need("finance.manage");
    const body = await readJson(req);
    const { before, after } = await saveSetting("ride", { commissionRate: body.rate }, admin.name);
    await sql("INSERT INTO pricing_history (admin_id, admin_name, entity, old_json, new_json, at) VALUES (?, ?, 'commission', ?, ?, ?)").run(admin.id, admin.name, JSON.stringify({ commissionRate: before.commissionRate }), JSON.stringify({ commissionRate: after.commissionRate }), now());
    await audit(admin, "COMMISSION_CHANGED", null, { from: before.commissionRate, to: after.commissionRate });
    return send(200, { commissionRate: after.commissionRate });
  }
  if (path === "/finance/payouts" && method === "POST") {
    need("finance.manage");
    const body = await readJson(req);
    const c = await sql("SELECT id, name FROM captains WHERE id = ?").get(String(body.captainId || ""));
    if (!c) throw new HttpError(404, "Captain not found.");
    // Check + insert in one transaction; a partial unique index also allows only one PENDING payout per captain.
    const id = newId();
    const pending = await tx(async () => {
      if (await sql("SELECT 1 FROM captain_payouts WHERE captain_id = ? AND status = 'PENDING'").get(c.id)) throw new HttpError(409, "This captain already has a payout awaiting confirmation.");
      const amount = (await walletState(c.id)).pending;
      if (amount <= 0) throw new HttpError(400, "This captain has no pending balance.");
      await sql("INSERT INTO captain_payouts (id, captain_id, amount, method, reference, status, created_by, created_at) VALUES (?, ?, ?, 'Bank transfer', ?, 'PENDING', ?, ?)")
        .run(id, c.id, amount, `PO-${Date.now().toString().slice(-8)}`, admin.name, now());
      return amount;
    });
    await audit(admin, "PAYOUT_INITIATED", c.id, { amount: pending, payoutId: id });
    return send(201, { payout: { id, amount: pending, status: "PENDING" } });
  }
  if ((m = path.match(/^\/finance\/payouts\/([0-9a-f-]{36})\/(confirm|fail)$/)) && method === "POST") {
    need("finance.manage");
    const p = await sql("SELECT * FROM captain_payouts WHERE id = ?").get(m[1]);
    if (!p) throw new HttpError(404, "Payout not found.");
    if (p.status !== "PENDING") throw new HttpError(409, "This payout is no longer pending.");
    const body = await readJson(req);
    if (m[2] === "confirm") {
      // Only confirmed with the bank / payout-provider reference: this is when the captain's wallet is debited.
      const utr = cleanText(body.utr, "Bank / provider reference (UTR)", 40);
      await tx(async () => {
        const done = await sql("UPDATE captain_payouts SET status = 'CONFIRMED', utr = ?, confirmed_at = ? WHERE id = ? AND status = 'PENDING'").run(utr, now(), p.id);
        if (done.changes !== 1) throw new HttpError(409, "This payout is no longer pending.");
        await sql("INSERT INTO captain_ledger (captain_id, payout_id, type, amount, description, dedupe_key, created_at) VALUES (?, ?, 'PAYOUT', ?, ?, ?, ?)")
          .run(p.captain_id, p.id, -p.amount, `Payout confirmed · UTR ${utr}`, `payout:${p.id}`, now());
      });
      await notify("captain", p.captain_id, { type: "EARNINGS_UPDATED", title: `₹${p.amount} paid out`, body: `Your payout was confirmed by the bank (UTR ${utr}).`, dedupeKey: `payout:${p.id}` });
      await audit(admin, "PAYOUT_CONFIRMED", p.captain_id, { payoutId: p.id, amount: p.amount, utr });
    } else {
      const reason = cleanText(body.reason, "Reason", 200);
      const done = await sql("UPDATE captain_payouts SET status = 'FAILED', utr = ? WHERE id = ? AND status = 'PENDING'").run(reason, p.id);
      if (done.changes !== 1) throw new HttpError(409, "This payout is no longer pending.");
      await audit(admin, "PAYOUT_FAILED", p.captain_id, { payoutId: p.id, reason });
    }
    return send(200, { ok: true });
  }
  if ((m = path.match(/^\/finance\/refunds\/([0-9a-f-]{36})\/(approve|reject|complete)$/)) && method === "POST") {
    need("finance.manage");
    const r = await sql("SELECT * FROM refunds WHERE id = ?").get(m[1]);
    if (!r) throw new HttpError(404, "Refund not found.");
    const body = await readJson(req);
    const next = { approve: ["REQUESTED", "APPROVED_PENDING_PROVIDER"], reject: ["REQUESTED", "REJECTED"], complete: ["APPROVED_PENDING_PROVIDER", "COMPLETED"] }[m[2]];
    if (r.status !== next[0]) throw new HttpError(409, `This refund is ${r.status}.`);
    const ref = m[2] === "complete" ? cleanText(body.providerRef, "Provider reference", 60) : null;
    const moved = await sql("UPDATE refunds SET status = ?, provider_ref = COALESCE(?, provider_ref), decided_by = ?, updated_at = ? WHERE id = ? AND status = ?").run(next[1], ref, admin.name, now(), r.id, next[0]);
    if (moved.changes !== 1) throw new HttpError(409, "This refund was updated by someone else. Refresh and try again.");
    if (r.case_id) await addCaseEvent(r.case_id, "NOTE", `Refund of ₹${r.amount} ${next[1].replace(/_/g, " ").toLowerCase()} by ${admin.name}${ref ? ` (ref ${ref})` : ""}`, admin.name);
    if (r.customer_id && next[1] !== "APPROVED_PENDING_PROVIDER") await notify("customer", r.customer_id, { type: "REFUND", title: next[1] === "COMPLETED" ? `Refund of ₹${r.amount} sent` : "Refund request declined", body: next[1] === "COMPLETED" ? `Reference ${ref}.` : cleanText(body.note, "Note", 200, { required: false }) || "Contact support for details.", dedupeKey: `refund:${r.id}:${next[1]}` });
    await audit(admin, `REFUND_${next[1]}`, r.id, { amount: r.amount, ref });
    return send(200, { ok: true, status: next[1] });
  }

  /* ----- promotions ----- */
  if (path === "/promotions" && method === "GET") { need("promotions.manage"); return send(200, { promotions: (await Promise.all((await sql("SELECT * FROM promotions ORDER BY created_at DESC").all()).map(promos.promoView))) }); }
  if (path === "/promotions" && method === "POST") {
    need("promotions.manage");
    const p = await promos.createPromo(await readJson(req), admin.name);
    await audit(admin, "PROMO_CREATED", p.code, await promos.promoView(p));
    return send(201, { promotion: await promos.promoView(p) });
  }
  if ((m = path.match(/^\/promotions\/([0-9a-f-]{36})$/))) {
    need("promotions.manage");
    if (method === "GET") {
      const p = await sql("SELECT * FROM promotions WHERE id = ?").get(m[1]);
      if (!p) throw new HttpError(404, "Promotion not found.");
      const uses = (await sql("SELECT r.*, b.code, u.name FROM promo_redemptions r JOIN bookings b ON b.id = r.booking_id JOIN users u ON u.id = r.customer_id WHERE r.promo_id = ? ORDER BY r.at DESC LIMIT 200").all(p.id))
        .map((r) => ({ bookingCode: r.code, customer: r.name, discount: r.discount, status: r.status, at: r.at }));
      return send(200, { promotion: await promos.promoView(p), redemptions: uses });
    }
    if (method === "PUT") {
      const { before, after } = await promos.updatePromo(m[1], await readJson(req));
      await audit(admin, "PROMO_UPDATED", after.code, { before: await promos.promoView(before), after: await promos.promoView(after) });
      return send(200, { promotion: await promos.promoView(after) });
    }
  }

  /* ----- support ----- */
  if (path === "/support/cases" && method === "GET") {
    need("support.view");
    const where = [];
    const args = [];
    for (const [k, col] of [["status", "status"], ["category", "category"], ["priority", "priority"]]) {
      const v = url.searchParams.get(k);
      if (v === "OPEN_ANY") where.push("status IN ('OPEN','IN_PROGRESS','ESCALATED')");
      else if (v) { where.push(`${col} = ?`); args.push(v); }
    }
    const assigned = url.searchParams.get("assigned");
    if (assigned === "me") { where.push("assigned_admin_id = ?"); args.push(admin.id); }
    if (assigned === "unassigned") where.push("assigned_admin_id IS NULL");
    const rows = await sql(`SELECT * FROM support_tickets ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY CASE priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END, id DESC LIMIT 300`).all(...args);
    const counts = Object.fromEntries((await sql("SELECT status, COUNT(*) AS n FROM support_tickets GROUP BY status").all()).map((r) => [r.status, r.n]));
    return send(200, {
      cases: (await Promise.all(rows.map(async (c) => ({
        id: c.id, code: c.code, category: c.category, priority: c.priority, status: c.status, subject: c.subject, role: c.role, createdAt: c.created_at, updatedAt: c.updated_at,
        requester: (await (c.role === "customer" ? sql("SELECT name FROM users WHERE id = ?") : sql("SELECT name FROM captains WHERE id = ?")).get(c.actor_id))?.name || "Unknown",
        assignedTo: c.assigned_admin_id ? (await sql("SELECT name FROM admin_users WHERE id = ?").get(c.assigned_admin_id))?.name : null,
        bookingCode: c.booking_id ? (await sql("SELECT code FROM bookings WHERE id = ?").get(c.booking_id))?.code : null,
      })))),
      counts, categories: CASE_CATEGORIES, statuses: CASE_STATUSES, priorities: PRIORITIES,
    });
  }
  if ((m = path.match(/^\/support\/cases\/(\d+)(?:\/(update|refund))?$/))) {
    need("support.view");
    const c = await sql("SELECT * FROM support_tickets WHERE id = ?").get(Number(m[1]));
    if (!c) throw new HttpError(404, "Case not found.");
    if (!m[2] && method === "GET") {
      const requester = c.role === "customer" ? await sql("SELECT id, name, mobile, email, status FROM users WHERE id = ?").get(c.actor_id) : await sql("SELECT id, name, mobile, email, status FROM captains WHERE id = ?").get(c.actor_id);
      const b = c.booking_id ? await rides.getBooking(c.booking_id) : null;
      const sos = await sql("SELECT * FROM sos_events WHERE case_id = ?").get(c.id);
      return send(200, {
        case: { id: c.id, code: c.code, category: c.category, priority: c.priority, status: c.status, subject: c.subject, message: c.message, resolution: c.resolution, role: c.role, createdAt: c.created_at, updatedAt: c.updated_at, assignedAdminId: c.assigned_admin_id },
        requester: requester ? { id: requester.id, role: c.role, name: requester.name, status: requester.status, ...(c.role === "customer" ? contact(admin, requester.mobile, requester.email) : { phone: formatMobile(requester.mobile), email: requester.email }) } : null,
        booking: b ? await bookingRow(admin, b) : null,
        sos: sos ? { lat: sos.lat, lng: sos.lng, note: sos.note, status: sos.status, at: sos.created_at } : null,
        events: await sql("SELECT kind, body, actor, at FROM case_events WHERE case_id = ? ORDER BY id").all(c.id),
        refunds: await sql("SELECT id, amount, reason, status, provider_ref, created_at FROM refunds WHERE case_id = ?").all(c.id),
        assignable: await (async () => { const out = []; for (const a of await sql("SELECT id, name, role FROM admin_users WHERE status = 'ACTIVE' ORDER BY name").all()) if ((await permissionsFor(a.role)).includes("support.manage")) out.push(a); return out; })(),
      });
    }
    if (m[2] === "update" && method === "POST") {
      need("support.manage");
      const body = await readJson(req);
      const changes = [];
      await tx(async () => {
        if (body.status && body.status !== c.status) {
          if (!CASE_STATUSES.includes(body.status)) throw new HttpError(400, "Unknown status.");
          if ((body.status === "RESOLVED" || body.status === "CLOSED") && !(body.resolution || c.resolution)) throw new HttpError(400, "Add resolution details before resolving or closing.");
          await sql("UPDATE support_tickets SET status = ? WHERE id = ?").run(body.status, c.id);
          await addCaseEvent(c.id, "STATUS", `${c.status} → ${body.status}`, admin.name);
          changes.push("status");
          if (c.category === "SOS" && (body.status === "RESOLVED" || body.status === "CLOSED")) await sql("UPDATE sos_events SET status = 'RESOLVED' WHERE case_id = ?").run(c.id);
        }
        if (body.priority && body.priority !== c.priority) {
          if (!PRIORITIES.includes(body.priority)) throw new HttpError(400, "Unknown priority.");
          await sql("UPDATE support_tickets SET priority = ? WHERE id = ?").run(body.priority, c.id);
          await addCaseEvent(c.id, "PRIORITY", `${c.priority} → ${body.priority}`, admin.name);
          changes.push("priority");
        }
        if (body.assignedAdminId !== undefined && body.assignedAdminId !== c.assigned_admin_id) {
          const to = body.assignedAdminId ? await sql("SELECT id, name FROM admin_users WHERE id = ? AND status = 'ACTIVE'").get(body.assignedAdminId) : null;
          if (body.assignedAdminId && !to) throw new HttpError(400, "Choose an active admin.");
          await sql("UPDATE support_tickets SET assigned_admin_id = ? WHERE id = ?").run(to?.id || null, c.id);
          await addCaseEvent(c.id, "ASSIGNED", to ? `Assigned to ${to.name}` : "Unassigned", admin.name);
          changes.push("assignee");
        }
        if (body.resolution) {
          await sql("UPDATE support_tickets SET resolution = ? WHERE id = ?").run(cleanText(body.resolution, "Resolution", 1000), c.id);
          changes.push("resolution");
        }
        if (body.note) { await addCaseEvent(c.id, "NOTE", cleanText(body.note, "Note", 2000), admin.name); changes.push("note"); }
        if (body.reply) { await addCaseEvent(c.id, "REPLY", cleanText(body.reply, "Reply", 2000), admin.name); changes.push("reply"); }
      });
      if (body.reply || changes.includes("status")) {
        const fresh = await sql("SELECT * FROM support_tickets WHERE id = ?").get(c.id);
        await notify(c.role, c.actor_id, { type: "SUPPORT_UPDATE", title: `Update on ${c.code}`, body: body.reply ? String(body.reply).slice(0, 200) : `Your case is now ${fresh.status.replace(/_/g, " ").toLowerCase()}.`, data: { caseId: c.id }, dedupeKey: `case:${c.id}:${now()}` });
      }
      await audit(admin, "CASE_UPDATED", c.code, { changes });
      return send(200, { ok: true, changes });
    }
    if (m[2] === "refund" && method === "POST") {
      if (!can(admin, "support.manage") && !can(admin, "finance.manage")) requirePermission(admin, "support.manage");
      const body = await readJson(req);
      const b = c.booking_id ? await rides.getBooking(c.booking_id) : null;
      if (!b || b.status !== "RIDE_COMPLETED") throw new HttpError(400, "Refunds need a completed ride on the case.");
      const amount = Math.round(Number(body.amount));
      const reason = cleanText(body.reason, "Reason", 200);
      const id = newId();
      // The over-refund check and the insert run in one transaction so two requests can't both pass the check.
      await tx(async () => {
        const already = (await sql("SELECT COALESCE(SUM(amount), 0) AS n FROM refunds WHERE booking_id = ? AND status != 'REJECTED'").get(b.id)).n;
        if (!Number.isFinite(amount) || amount < 1 || amount + already > (b.final_payable ?? b.final_fare)) throw new HttpError(400, `Refund must be between ₹1 and ₹${(b.final_payable ?? b.final_fare) - already}.`);
        await sql("INSERT INTO refunds (id, booking_id, case_id, customer_id, amount, reason, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'REQUESTED', ?, ?)")
          .run(id, b.id, c.id, b.customer_id, amount, reason, now(), now());
      });
      await addCaseEvent(c.id, "NOTE", `Refund of ₹${amount} requested for finance approval`, admin.name);
      await audit(admin, "REFUND_REQUESTED", b.code, { amount, caseId: c.id });
      return send(201, { refund: { id, amount, status: "REQUESTED" } });
    }
  }

  /* ----- notifications ----- */
  if (path === "/notifications/send" && method === "POST") {
    need("notifications.send");
    const body = await readJson(req);
    const title = cleanText(body.title, "Title", 80);
    const text = cleanText(body.body, "Message", 500);
    const requested = Array.isArray(body.channels) && body.channels.length ? body.channels : ["IN_APP"];
    const recipients = await audienceRecipients(body.audience);
    if (!recipients.length) throw new HttpError(400, "No recipients match this audience.");
    const id = newId();
    for (const [role, rid] of recipients) await notify(role, rid, { type: "ANNOUNCEMENT", title, body: text, data: { campaignId: id }, dedupeKey: `campaign:${id}` });
    // Email / SMS have no provider integration yet, so they are always reported as skipped (never claimed as sent).
    const configured = DELIVERY_CHANNELS;
    const delivered = requested.filter((c) => configured[c]);
    const skipped = requested.filter((c) => !configured[c]);
    await sql("INSERT INTO notification_campaigns (id, title, body, audience_json, channels_json, recipients, sent_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, title, text, JSON.stringify(body.audience), JSON.stringify({ delivered, skipped }), recipients.length, admin.name, now());
    await audit(admin, "NOTIFICATION_SENT", id, { audience: body.audience, recipients: recipients.length, delivered, skipped });
    return send(201, { campaignId: id, recipients: recipients.length, delivered, skipped });
  }
  if (path === "/notifications/campaigns" && method === "GET") {
    need("notifications.send");
    return send(200, {
      campaigns: (await sql("SELECT * FROM notification_campaigns ORDER BY created_at DESC LIMIT 100").all()).map((c) => ({ id: c.id, title: c.title, body: c.body, audience: JSON.parse(c.audience_json), channels: JSON.parse(c.channels_json), recipients: c.recipients, sentBy: c.sent_by, createdAt: c.created_at })),
      channels: DELIVERY_CHANNELS,
    });
  }
  if (path === "/lookup" && method === "GET") {
    // Small searches used by pickers (notifications audience, assignment).
    const role = url.searchParams.get("role");
    const q = `%${(url.searchParams.get("q") || "").trim()}%`;
    if (role === "captain") { need("captains.view"); return send(200, { results: await sql("SELECT id, name, city FROM captains WHERE name ILIKE ? ORDER BY name LIMIT 20").all(q) }); }
    need("customers.view");
    return send(200, { results: await sql("SELECT id, name FROM users WHERE name ILIKE ? ORDER BY name LIMIT 20").all(q) });
  }

  /* ----- admins, roles, settings, audit ----- */
  if (path === "/admins" && method === "GET") { need("admins.manage"); return send(200, { admins: (await sql("SELECT * FROM admin_users ORDER BY created_at").all()).map(adminView) }); }
  if (path === "/admins" && method === "POST") {
    need("admins.manage");
    const body = await readJson(req);
    const temp = crypto.randomBytes(9).toString("base64url");
    const region = body.role === "REGIONAL_MANAGER" ? cleanText(body.region, "Region", 40) : null;
    if (region && !REGION_CENTERS[region]) throw new HttpError(400, "Choose a region from the list.");
    const a = await createAdmin({ name: cleanText(body.name, "Name", 60), email: cleanEmail(body.email), password: temp, role: body.role, region, mustChange: true });
    await audit(admin, "ADMIN_CREATED", a.email, { role: a.role, region });
    return send(201, { admin: adminView(a), temporaryPassword: temp });
  }
  if ((m = path.match(/^\/admins\/([0-9a-f-]{36})(?:\/(reset-password))?$/))) {
    need("admins.manage");
    const a = await sql("SELECT * FROM admin_users WHERE id = ?").get(m[1]);
    if (!a) throw new HttpError(404, "Admin not found.");
    if (m[2] === "reset-password" && method === "POST") {
      const temp = crypto.randomBytes(9).toString("base64url");
      await sql("UPDATE admin_users SET password_hash = ?, must_change_password = 1 WHERE id = ?").run(await hashPassword(temp), a.id);
      await sql("DELETE FROM admin_sessions WHERE admin_id = ?").run(a.id);
      await audit(admin, "ADMIN_PASSWORD_RESET", a.email);
      return send(200, { temporaryPassword: temp });
    }
    if (!m[2] && method === "PATCH") {
      const body = await readJson(req);
      if (a.id === admin.id && (body.status === "DISABLED" || (body.role && body.role !== a.role))) throw new HttpError(400, "You can't disable yourself or change your own role.");
      const role = body.role ?? a.role;
      if (!ROLES[role]) throw new HttpError(400, "Unknown role.");
      const status = body.status ?? a.status;
      if (!["ACTIVE", "DISABLED"].includes(status)) throw new HttpError(400, "Status must be ACTIVE or DISABLED.");
      const region = role === "REGIONAL_MANAGER" ? cleanText(body.region ?? a.region, "Region", 40) : null;
      if (role === "REGIONAL_MANAGER" && !REGION_CENTERS[region]) throw new HttpError(400, "Choose a region from the list.");
      if (a.role === "SUPER_ADMIN" && (role !== "SUPER_ADMIN" || status !== "ACTIVE") && (await sql("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE'").get()).n <= 1) {
        throw new HttpError(400, "Keep at least one active Super Admin.");
      }
      await sql("UPDATE admin_users SET role = ?, status = ?, region = ? WHERE id = ?").run(role, status, region, a.id);
      if (status === "DISABLED") await sql("DELETE FROM admin_sessions WHERE admin_id = ?").run(a.id);
      await audit(admin, "ADMIN_UPDATED", a.email, { role, status, region });
      return send(200, { admin: adminView(await sql("SELECT * FROM admin_users WHERE id = ?").get(a.id)) });
    }
  }
  if (path === "/roles" && method === "GET") {
    need("admins.manage");
    return send(200, { roles: (await Promise.all(Object.entries(ROLES).map(async ([key, label]) => ({ key, label, permissions: await permissionsFor(key), editable: key !== "SUPER_ADMIN" })))), permissions: PERMISSIONS, regions: Object.keys(REGION_CENTERS) });
  }
  if ((m = path.match(/^\/roles\/([A-Z_]+)$/)) && method === "PUT") {
    need("admins.manage");
    const body = await readJson(req);
    const before = await permissionsFor(m[1]);
    const after = await setRolePermissions(m[1], Array.isArray(body.permissions) ? body.permissions : []);
    await audit(admin, "ROLE_PERMISSIONS_CHANGED", m[1], { added: after.filter((p) => !before.includes(p)), removed: before.filter((p) => !after.includes(p)) });
    return send(200, { permissions: after });
  }
  if (path === "/settings" && method === "GET") { need("dispatch.configure"); return send(200, { settings: currentSettings(), categories: await pricing.listCategories() }); }
  if ((m = path.match(/^\/settings\/(dispatch|ride|visibility|serviceAreas|autoDispatchEnabled)$/)) && method === "PUT") {
    need(m[1] === "ride" ? "finance.manage" : "dispatch.configure");
    const body = await readJson(req);
    const { before, after } = await saveSetting(m[1], m[1] === "autoDispatchEnabled" ? body.enabled : body, admin.name);
    if (m[1] === "serviceAreas") await sql("INSERT INTO pricing_history (admin_id, admin_name, entity, old_json, new_json, at) VALUES (?, ?, 'serviceAreas', ?, ?, ?)").run(admin.id, admin.name, JSON.stringify(before), JSON.stringify(after), now());
    await audit(admin, "SETTINGS_CHANGED", m[1], { before, after });
    for (const c of await pricing.listCategories()) rides.announceRequests(c.key);
    return send(200, { settings: currentSettings() });
  }
  if (path === "/audit" && method === "GET") {
    need("audit.view");
    const q = url.searchParams.get("action");
    const rows = q ? await sql("SELECT * FROM admin_audit WHERE action ILIKE ? ORDER BY id DESC LIMIT 300").all(`%${q}%`) : await sql("SELECT * FROM admin_audit ORDER BY id DESC LIMIT 300").all();
    return send(200, { entries: rows.map((r) => ({ id: r.id, admin: r.admin_name, action: r.action, target: r.target, details: JSON.parse(r.details_json), at: r.at })) });
  }

  throw new HttpError(404, "Not found.");
}
