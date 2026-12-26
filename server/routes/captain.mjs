// Captain website API (/api/captain/*). Every endpoint except registration/login requires a captain session.
import { config } from "../lib/config.mjs";
import { sql, tx } from "../lib/db.mjs";
import {
  HttpError, now, readJson, sendJson, cleanText, cleanEmail, cleanMobile, cleanPassword, rateLimit, formatMobile,
} from "../lib/http.mjs";
import {
  hashPassword, verifyPassword, DUMMY_HASH, issueOtp, consumeOtp, startSession, endSession, requireCaptain, newId,
} from "../lib/auth.mjs";
import { readUpload, storeFile, removeFile, sendFile } from "../lib/files.mjs";
import { notify, listNotifications, markRead } from "../lib/notifications.mjs";
import * as rides from "../lib/rides.mjs";
import { enabledCategoryKeys, getCategoryRow, listCategories, requireEnabledCategory } from "../lib/pricing.mjs";
import { createCase, listCasesFor, CASE_CATEGORIES } from "../lib/support.mjs";

export const LANGUAGES = ["Tulu", "Kannada", "Konkani", "Beary", "Malayalam", "Hindi", "English"];
export const CITIES = ["Mangaluru", "Udupi", "Manipal", "Surathkal", "Kasaragod", "Puttur", "Moodabidri", "Karkala"];
export const ID_TYPES = ["Aadhaar", "Voter ID", "Passport"];

/**
 * Document catalogue. `need`: ALL (every category), NONE (optional), PERMIT (categories that
 * management marked "requires commercial permit", e.g. Auto and Car).
 */
export const DOCUMENTS = {
  PROFILE_PHOTO: { label: "Profile photograph", image: true, need: "ALL" },
  VEHICLE_PHOTO: { label: "Vehicle photograph", image: true, need: "ALL" },
  DRIVING_LICENCE: { label: "Driving licence", need: "ALL" },
  ID_PROOF: { label: "Aadhaar / identity document", need: "ALL" },
  PAN: { label: "PAN card (if applicable)", need: "NONE" },
  VEHICLE_RC: { label: "Vehicle registration certificate (RC)", need: "ALL" },
  INSURANCE: { label: "Vehicle insurance", need: "ALL" },
  PERMIT: { label: "Commercial permit", need: "PERMIT" },
  FITNESS: { label: "Fitness certificate", need: "PERMIT" },
};
const requiredForCategory = async (meta, category) =>
  meta.need === "ALL" || (meta.need === "PERMIT" && Boolean(category && (await getCategoryRow(category))?.requires_permit));
const requiredForList = async (meta) => (await listCategories()).filter((c) => meta.need === "ALL" || (meta.need === "PERMIT" && c.requiresPermit)).map((c) => c.key);
const EDITABLE_STATUSES = ["DRAFT", "PENDING_VERIFICATION", "REJECTED"];
const round1 = (n) => Math.round(n * 10) / 10;

/* ---------------- views ---------------- */

export function vehicleView(v) {
  return v ? { category: v.category, regNumber: v.reg_number, model: v.model, colour: v.colour, updatedAt: v.updated_at } : null;
}
export async function documentsView(captainId, base = "/api/captain/documents") {
  const vehicle = await sql("SELECT category FROM captain_vehicles WHERE captain_id = ?").get(captainId);
  const rows = new Map((await sql("SELECT * FROM captain_documents WHERE captain_id = ?").all(captainId)).map((d) => [d.type, d]));
  return (await Promise.all(Object.entries(DOCUMENTS).map(async ([type, meta]) => {
    const d = rows.get(type);
    return {
      type,
      label: meta.label,
      imageOnly: Boolean(meta.image),
      required: vehicle ? await requiredForCategory(meta, vehicle.category) : meta.need === "ALL",
      status: d ? d.status : "MISSING",
      note: d?.note || null,
      mime: d?.mime || null,
      uploadedAt: d?.uploaded_at || null,
      url: d ? `${base}/${type}/file?v=${d.version}` : null,
    };
  })));
}
export async function captainView(c) {
  const docs = await documentsView(c.id);
  return {
    id: c.id,
    name: c.name,
    mobile: formatMobile(c.mobile),
    email: c.email,
    address: c.address,
    city: c.city,
    language: c.language,
    status: c.status,
    statusReason: c.status_reason,
    mobileVerified: Boolean(c.mobile_verified_at),
    licenceNumber: c.licence_number,
    idType: c.id_type,
    idLast4: c.id_last4,
    panLast4: c.pan_last4,
    rating: c.rating_count ? round1(c.rating_sum / c.rating_count) : null,
    ratingCount: c.rating_count,
    createdAt: c.created_at,
    submittedAt: c.submitted_at,
    approvedAt: c.approved_at,
    vehicle: vehicleView(await sql("SELECT * FROM captain_vehicles WHERE captain_id = ?").get(c.id)),
    photoUrl: docs.find((d) => d.type === "PROFILE_PHOTO")?.url || null,
    documents: docs,
    missing: docs.filter((d) => d.required && d.status === "MISSING").map((d) => d.type),
    canWork: rides.ELIGIBLE_CAPTAIN_STATUSES.includes(c.status),
    presence: await rides.presenceView(c.id),
  };
}
const reloadCaptain = async (id) => await sql("SELECT * FROM captains WHERE id = ?").get(id);

/* ---------------- stats ---------------- */

async function onlineMs(captainId, from, to = now()) {
  const rows = await sql("SELECT online_at, offline_at FROM captain_availability_log WHERE captain_id = ? AND (offline_at IS NULL OR offline_at > ?) AND online_at < ?").all(captainId, from, to);
  return rows.reduce((sum, r) => sum + Math.max(0, Math.min(r.offline_at ?? to, to) - Math.max(r.online_at, from)), 0);
}
async function rideTotals(captainId, from, to = now()) {
  const r = await sql(`SELECT COUNT(*) AS rides, COALESCE(SUM(final_fare), 0) AS gross, COALESCE(SUM(commission), 0) AS commission, COALESCE(SUM(COALESCE(platform_fee, 5)), 0) AS fees,
                 COALESCE(SUM(captain_earning), 0) AS net, COALESCE(SUM(final_distance_km), 0) AS km
                 FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED' AND completed_at >= ? AND completed_at < ?`).get(captainId, from, to);
  const extras = await sql(`SELECT type, COALESCE(SUM(amount), 0) AS total FROM captain_ledger
                      WHERE captain_id = ? AND type IN ('INCENTIVE', 'CANCELLATION_COMPENSATION') AND created_at >= ? AND created_at < ? GROUP BY type`).all(captainId, from, to);
  const incentives = extras.find((e) => e.type === "INCENTIVE")?.total || 0;
  const compensation = extras.find((e) => e.type === "CANCELLATION_COMPENSATION")?.total || 0;
  return {
    rides: r.rides,
    gross: r.gross,
    commission: r.commission,
    platformFees: r.fees,
    net: r.net,
    incentives,
    compensation,
    total: r.net + incentives + compensation,
    distanceKm: round1(r.km),
  };
}
async function walletState(captainId) {
  const balance = (await sql("SELECT COALESCE(SUM(amount), 0) AS b FROM captain_ledger WHERE captain_id = ?").get(captainId)).b;
  const settled = -(await sql("SELECT COALESCE(SUM(amount), 0) AS s FROM captain_ledger WHERE captain_id = ? AND type = 'PAYOUT'").get(captainId)).s;
  return { balance, pending: Math.max(0, balance), owedToTulnad: Math.max(0, -balance), settled };
}
export { walletState };

async function dashboard(c) {
  const total = (await sql("SELECT COUNT(*) AS n FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED'").get(c.id)).n;
  const today = await rideTotals(c.id, rides.startOfDay());
  const week = await rideTotals(c.id, rides.startOfWeek());
  return {
    todayEarnings: today.total,
    todayRides: today.rides,
    totalRides: total,
    rating: c.rating_count ? round1(c.rating_sum / c.rating_count) : null,
    ratingCount: c.rating_count,
    onlineMinutesToday: Math.round(await onlineMs(c.id, rides.startOfDay()) / 60_000),
    weeklyEarnings: week.total,
    wallet: await walletState(c.id),
    incentives: (await rides.incentiveProgress(c.id)).map(({ key, ...rest }) => rest),
  };
}

async function earnings(c) {
  const periods = { today: rides.startOfDay(), week: rides.startOfWeek(), month: rides.startOfMonth() };
  const summary = Object.fromEntries((await Promise.all(Object.entries(periods).map(async ([k, from]) => [k, await rideTotals(c.id, from)]))));
  const daily = [];
  for (let i = 6; i >= 0; i--) {
    const from = rides.startOfDay() - i * 86400_000;
    const t = await rideTotals(c.id, from, from + 86400_000);
    daily.push({ day: from, net: t.total, rides: t.rides });
  }
  const recentRides = (await sql(`SELECT code, completed_at, vehicle, payment_method, final_distance_km, final_duration_min, final_fare, commission, captain_earning, platform_fee
                           FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED' ORDER BY completed_at DESC LIMIT 50`).all(c.id))
    .map((r) => ({
      code: r.code, completedAt: r.completed_at, vehicle: r.vehicle, payment: r.payment_method.startsWith("Cash") ? "Cash" : "Online",
      distanceKm: r.final_distance_km, durationMin: r.final_duration_min, gross: r.final_fare, commission: r.commission, platformFee: rides.feeOf(r), net: r.captain_earning,
    }));
  const transactions = (await sql("SELECT l.*, b.code FROM captain_ledger l LEFT JOIN bookings b ON b.id = l.booking_id WHERE l.captain_id = ? ORDER BY l.id DESC LIMIT 100").all(c.id))
    .map((l) => ({ id: l.id, type: l.type, amount: l.amount, description: l.description, bookingCode: l.code, createdAt: l.created_at }));
  const payouts = (await sql("SELECT * FROM captain_payouts WHERE captain_id = ? ORDER BY created_at DESC").all(c.id))
    .map((p) => ({ id: p.id, amount: p.amount, method: p.method, reference: p.reference, status: p.status, createdAt: p.created_at }));
  return {
    summary,
    daily,
    rides: recentRides,
    transactions,
    payouts,
    wallet: await walletState(c.id),
    incentives: (await rides.incentiveProgress(c.id)).map(({ key, ...rest }) => rest),
    commissionRate: config.ride.commissionRate,
    platformFee: config.ride.platformFee,
  };
}

async function statementCsv(c, from, to) {
  const rows = await sql(`SELECT l.created_at, l.type, l.amount, l.description, b.code, b.final_fare, b.commission, b.platform_fee
                    FROM captain_ledger l LEFT JOIN bookings b ON b.id = l.booking_id
                    WHERE l.captain_id = ? AND l.created_at >= ? AND l.created_at < ? ORDER BY l.id`).all(c.id, from, to);
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const fmt = (t) => new Date(t + 5.5 * 3600_000).toISOString().replace("T", " ").slice(0, 16);
  const lines = [["Date (IST)", "Type", "Booking", "Description", "Gross fare", "Commission", "Platform fee", "Amount"].join(",")];
  for (const r of rows) {
    const isRide = r.type === "EARNING";
    lines.push([fmt(r.created_at), r.type, r.code || "", r.description, isRide ? r.final_fare : "", isRide ? r.commission : "", isRide ? rides.feeOf(r) : "", r.amount].map(esc).join(","));
  }
  const total = rows.reduce((s, r) => s + r.amount, 0);
  lines.push(["", "", "", "Net change in period", "", "", "", total].map(esc).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

async function myRide(captain, id) {
  const b = await rides.getBooking(id);
  if (!b || b.captain_id !== captain.id) throw new HttpError(404, "Ride not found.");
  return b;
}

/* ---------------- routes ---------------- */

export async function captainRoutes(req, res, url) {
  const { pathname } = url;
  if (!pathname.startsWith("/api/captain/")) return false;
  const path = pathname.slice("/api/captain".length);
  const method = req.method;
  const send = (status, body) => (sendJson(res, status, body), true);

  /* ----- public: registration, login, recovery ----- */
  if (path === "/meta" && method === "GET") {
    return send(200, {
      languages: LANGUAGES, cities: CITIES, idTypes: ID_TYPES, vehicleTypes: await enabledCategoryKeys(),
      vehicleCategories: (await listCategories({ enabledOnly: true })).map((c) => ({ key: c.key, label: c.label, description: c.description, capacity: c.capacity, requiresPermit: c.requiresPermit })),
      supportCategories: CASE_CATEGORIES.filter((c) => c !== "SOS"),
      documents: (await Promise.all(Object.entries(DOCUMENTS).map(async ([type, d]) => ({ type, label: d.label, imageOnly: Boolean(d.image), requiredFor: await requiredForList(d) })))),
      offerTimeoutSec: config.dispatch.offerTimeoutSec, commissionRate: config.ride.commissionRate,
    });
  }

  if (path === "/otp/request" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    const purpose = ["register", "login", "reset"].includes(body.purpose) ? body.purpose : null;
    if (!purpose) throw new HttpError(400, "Unknown OTP purpose.");
    rateLimit(`cotp:${mobile}`, 6, 15 * 60_000);
    const exists = await sql("SELECT 1 FROM captains WHERE mobile = ?").get(mobile);
    if (purpose === "register" && exists) throw new HttpError(409, "A captain account already uses this mobile number. Please log in.");
    if (purpose !== "register" && !exists) throw new HttpError(404, "No captain account uses this mobile number. Please register first.");
    return send(200, { sent: true, demoCode: await issueOtp(`captain:${purpose}:${mobile}`) });
  }

  if (path === "/register" && method === "POST") {
    const body = await readJson(req);
    const name = cleanText(body.name, "Full name", 60);
    const mobile = cleanMobile(body.mobile);
    const email = cleanEmail(body.email);
    const password = cleanPassword(body.password);
    const address = cleanText(body.address, "Residential address", 300);
    const city = cleanText(body.city, "City", 60);
    const language = LANGUAGES.includes(body.language) ? body.language : null;
    if (!language) throw new HttpError(400, "Choose your preferred language.");
    if (await sql("SELECT 1 FROM captains WHERE email = ?").get(email)) throw new HttpError(409, "A captain account already uses this email.");
    if (await sql("SELECT 1 FROM captains WHERE mobile = ?").get(mobile)) throw new HttpError(409, "A captain account already uses this mobile number.");
    await consumeOtp(`captain:register:${mobile}`, body.otp); // mobile must be verified to register
    const id = newId();
    const t = now();
    await sql(`INSERT INTO captains (id, name, mobile, email, password_hash, address, city, language, status, mobile_verified_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?)`).run(id, name, mobile, email, await hashPassword(password), address, city, language, t, t, t);
    await startSession(req, res, "captain", id);
    return send(201, { captain: await captainView(await reloadCaptain(id)) });
  }

  if (path === "/login" && method === "POST") {
    const body = await readJson(req);
    const email = cleanEmail(body.email);
    rateLimit(`clogin:${req.socket.remoteAddress}:${email}`, 10, 15 * 60_000);
    const c = await sql("SELECT * FROM captains WHERE email = ?").get(email);
    const ok = await verifyPassword(typeof body.password === "string" ? body.password : "", c ? c.password_hash : DUMMY_HASH);
    if (!c || !ok) throw new HttpError(401, "Email or password is incorrect.");
    await startSession(req, res, "captain", c.id, { remember: body.remember !== false });
    return send(200, { captain: await captainView(c) });
  }

  if (path === "/otp/verify" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    await consumeOtp(`captain:login:${mobile}`, body.code);
    const c = await sql("SELECT * FROM captains WHERE mobile = ?").get(mobile);
    if (!c) throw new HttpError(404, "Account not found.");
    await startSession(req, res, "captain", c.id, { remember: body.remember !== false });
    return send(200, { captain: await captainView(c) });
  }

  if (path === "/password/reset" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    const password = cleanPassword(body.password);
    await consumeOtp(`captain:reset:${mobile}`, body.code);
    const c = await sql("SELECT id FROM captains WHERE mobile = ?").get(mobile);
    if (!c) throw new HttpError(404, "Account not found.");
    const hash = await hashPassword(password);
    await tx(async () => {
      await sql("UPDATE captains SET password_hash = ?, updated_at = ? WHERE id = ?").run(hash, now(), c.id);
      await sql("DELETE FROM captain_sessions WHERE captain_id = ?").run(c.id); // sign out everywhere
    });
    return send(200, { ok: true });
  }

  if (path === "/logout" && method === "POST") {
    await endSession(req, res, "captain");
    return send(200, { ok: true });
  }

  /* ----- everything below requires a captain session ----- */
  const captain = await requireCaptain(req);

  if (path === "/me" && method === "GET") return send(200, { captain: await captainView(captain) });

  if (path === "/me" && method === "PATCH") {
    const body = await readJson(req);
    const address = cleanText(body.address ?? captain.address, "Residential address", 300);
    const city = cleanText(body.city ?? captain.city, "City", 60);
    const language = LANGUAGES.includes(body.language ?? captain.language) ? body.language ?? captain.language : captain.language;
    await sql("UPDATE captains SET address = ?, city = ?, language = ?, updated_at = ? WHERE id = ?").run(address, city, language, now(), captain.id);
    return send(200, { captain: await captainView(await reloadCaptain(captain.id)) });
  }

  if (path === "/vehicle" && method === "PUT") {
    if (!EDITABLE_STATUSES.includes(captain.status)) throw new HttpError(409, "Your vehicle is verified. Contact support to change vehicles.");
    const body = await readJson(req);
    const category = (await requireEnabledCategory(body.category)).key; // categories are managed by Tulnad
    const regNumber = cleanText(body.regNumber, "Registration number", 15).toUpperCase().replace(/[\s-]/g, "");
    if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(regNumber)) throw new HttpError(400, "Enter a valid registration number, e.g. KA19AB1234.");
    const model = cleanText(body.model, "Vehicle model", 60);
    const colour = cleanText(body.colour, "Vehicle colour", 30);
    const taken = await sql("SELECT captain_id FROM captain_vehicles WHERE reg_number = ?").get(regNumber);
    if (taken && taken.captain_id !== captain.id) throw new HttpError(409, "This vehicle is already registered with another captain.");
    const t = now();
    await sql(`INSERT INTO captain_vehicles (id, captain_id, category, reg_number, model, colour, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(captain_id) DO UPDATE SET category = excluded.category, reg_number = excluded.reg_number, model = excluded.model, colour = excluded.colour, updated_at = excluded.updated_at`)
      .run(newId(), captain.id, category, regNumber, model, colour, t, t);
    return send(200, { captain: await captainView(await reloadCaptain(captain.id)) });
  }

  if (path === "/verification" && method === "PATCH") {
    if (!EDITABLE_STATUSES.includes(captain.status)) throw new HttpError(409, "Your identity details are verified. Contact support to change them.");
    const body = await readJson(req);
    const licenceNumber = cleanText(body.licenceNumber, "Driving licence number", 20).toUpperCase().replace(/[\s-]/g, "");
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{9,13}$/.test(licenceNumber)) throw new HttpError(400, "Enter a valid driving licence number, e.g. KA1920190012345.");
    const idType = ID_TYPES.includes(body.idType) ? body.idType : null;
    if (!idType) throw new HttpError(400, "Choose an identity document type.");
    const idDigits = String(body.idNumber ?? "").replace(/\s/g, "");
    if (idType === "Aadhaar" && !/^\d{12}$/.test(idDigits)) throw new HttpError(400, "Aadhaar number must be 12 digits.");
    if (idType !== "Aadhaar" && !/^[A-Z0-9]{6,12}$/i.test(idDigits)) throw new HttpError(400, "Enter a valid identity document number.");
    const pan = String(body.panNumber ?? "").toUpperCase().replace(/\s/g, "");
    if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) throw new HttpError(400, "Enter a valid PAN, e.g. ABCDE1234F, or leave it empty.");
    // Privacy: only the last 4 characters of identity numbers are stored.
    await sql("UPDATE captains SET licence_number = ?, id_type = ?, id_last4 = ?, pan_last4 = ?, updated_at = ? WHERE id = ?")
      .run(licenceNumber, idType, idDigits.slice(-4), pan ? pan.slice(-4) : null, now(), captain.id);
    return send(200, { captain: await captainView(await reloadCaptain(captain.id)) });
  }

  const docMatch = path.match(/^\/documents\/([A-Z_]+)(\/file)?$/);
  if (docMatch) {
    const [, type, file] = docMatch;
    const meta = DOCUMENTS[type];
    if (!meta) throw new HttpError(404, "Unknown document type.");
    const existing = await sql("SELECT * FROM captain_documents WHERE captain_id = ? AND type = ?").get(captain.id, type);
    if (file && method === "GET") {
      if (!existing) throw new HttpError(404, "Not uploaded yet.");
      sendFile(res, existing.file);
      return true;
    }
    if (!file && method === "PUT") {
      const lockedTypes = ["PROFILE_PHOTO"];
      if (!EDITABLE_STATUSES.includes(captain.status) && !lockedTypes.includes(type) && existing?.status === "APPROVED") {
        throw new HttpError(409, "This document is verified. Upload a renewal through Document Management only when it expires; contact support.");
      }
      const upload = await readUpload(req, { allowPdf: !meta.image, maxBytes: meta.image ? config.limits.photoBytes : config.limits.documentBytes });
      const relative = storeFile(`captains/${captain.id}`, type.toLowerCase(), upload);
      await sql(`INSERT INTO captain_documents (id, captain_id, type, file, mime, status, version, uploaded_at) VALUES (?, ?, ?, ?, ?, 'PENDING', 1, ?)
           ON CONFLICT(captain_id, type) DO UPDATE SET file = excluded.file, mime = excluded.mime, status = 'PENDING', note = NULL, version = captain_documents.version + 1, uploaded_at = excluded.uploaded_at`)
        .run(newId(), captain.id, type, relative, upload.mime, now());
      if (existing) removeFile(existing.file);
      return send(200, { captain: await captainView(await reloadCaptain(captain.id)) });
    }
  }

  if (path === "/application/submit" && method === "POST") {
    if (!["DRAFT", "REJECTED"].includes(captain.status)) throw new HttpError(409, "Your application has already been submitted.");
    const view = await captainView(captain);
    if (!view.vehicle) throw new HttpError(400, "Add your vehicle details.");
    if (!captain.licence_number || !captain.id_type) throw new HttpError(400, "Add your driving licence and identity details.");
    if (view.missing.length) {
      const labels = view.documents.filter((d) => view.missing.includes(d.type)).map((d) => d.label);
      throw new HttpError(400, `Please upload: ${labels.join(", ")}.`, { missing: view.missing });
    }
    await sql("UPDATE captains SET status = 'PENDING_VERIFICATION', status_reason = NULL, submitted_at = ?, updated_at = ? WHERE id = ?").run(now(), now(), captain.id);
    await notify("captain", captain.id, {
      type: "VERIFICATION_UPDATE",
      title: "Application submitted",
      body: "Welcome to TULNAD Captain! Your application is submitted for verification.",
      dedupeKey: `submitted:${captain.id}:${now()}`,
    });
    return send(200, { captain: await captainView(await reloadCaptain(captain.id)) });
  }

  if (path === "/dashboard" && method === "GET") return send(200, await dashboard(captain));

  /* ----- availability & GPS ----- */
  if (path === "/availability" && method === "POST") {
    const body = await readJson(req);
    return send(200, { presence: await rides.setAvailability(captain, Boolean(body.online), body.location) });
  }
  if (path === "/location" && method === "POST") return send(200, await rides.updateLocation(captain, await readJson(req)));
  if (path === "/availability/history" && method === "GET") {
    const rows = await sql("SELECT * FROM captain_availability_log WHERE captain_id = ? ORDER BY online_at DESC LIMIT 60").all(captain.id);
    return send(200, {
      sessions: rows.map((r) => ({ onlineAt: r.online_at, offlineAt: r.offline_at, reason: r.offline_reason, minutes: Math.round(((r.offline_at ?? now()) - r.online_at) / 60_000) })),
      todayMinutes: Math.round(await onlineMs(captain.id, rides.startOfDay()) / 60_000),
      weekMinutes: Math.round(await onlineMs(captain.id, rides.startOfWeek()) / 60_000),
    });
  }

  /* ----- offers ----- */
  if (path === "/offers" && method === "GET") return send(200, { offers: await rides.currentOffers(captain.id) });
  const offerMatch = path.match(/^\/offers\/([0-9a-f-]{36})\/(accept|reject)$/);
  if (offerMatch && method === "POST") {
    const [, id, action] = offerMatch;
    if (action === "accept") {
      const b = await rides.acceptOffer(captain, id);
      return send(200, { ride: await rides.bookingForCaptain(b, captain.id) });
    }
    const body = await readJson(req).catch(() => ({}));
    await rides.rejectOffer(captain, id, body.reason);
    return send(200, { ok: true });
  }

  /* ----- open requests board (any distance; radius only governs automatic notifications) ----- */
  if (path === "/requests/open" && method === "GET") return send(200, { requests: await rides.openRequestsFor(captain), radiusKm: config.dispatch.radiusKm });
  const claimMatch = path.match(/^\/requests\/([0-9a-f-]{36})\/accept$/);
  if (claimMatch && method === "POST") {
    const b = await rides.claimRequest(captain, claimMatch[1]);
    return send(200, { ride: await rides.bookingForCaptain(b, captain.id) });
  }

  /* ----- rides ----- */
  if (path === "/rides/active" && method === "GET") {
    const b = await rides.activeBookingForCaptain(captain.id);
    return send(200, { ride: b ? await rides.bookingForCaptain(b, captain.id) : null });
  }
  if (path === "/rides" && method === "GET") {
    const status = url.searchParams.get("status");
    const filter = status === "completed" ? "AND status = 'RIDE_COMPLETED'" : status === "cancelled" ? "AND status = 'CANCELLED'" : "";
    const rows = await sql(`SELECT * FROM bookings WHERE captain_id = ? ${filter} ORDER BY created_at DESC LIMIT 100`).all(captain.id);
    return send(200, { rides: (await Promise.all(rows.map(async (b) => await rides.bookingForCaptain(b, captain.id)))) });
  }
  const rideMatch = path.match(/^\/rides\/([0-9a-f-]{36})(?:\/([a-z-]+))?$/);
  if (rideMatch) {
    const [, id, action] = rideMatch;
    const view = async (b) => send(200, { ride: await rides.bookingForCaptain(b, captain.id) });
    if (!action && method === "GET") return await view(await myRide(captain, id));
    if (method === "POST") {
      if (action === "arrived") return await view(await rides.markArrived(captain, id));
      if (action === "verify-otp") return await view(await rides.verifyTripOtp(captain, id, (await readJson(req)).otp));
      if (action === "start") return await view(await rides.startRide(captain, id));
      if (action === "complete") return await view(await rides.completeRide(captain, id));
      if (action === "cancel") return await view(await rides.cancelByCaptain(captain, id, (await readJson(req)).reason));
      if (action === "messages") return send(201, { message: await rides.postMessage(await myRide(captain, id), "captain", (await readJson(req)).body) });
    }
    if (action === "messages" && method === "GET") {
      await myRide(captain, id);
      return send(200, { messages: await rides.listMessages(id) });
    }
  }

  /* ----- money ----- */
  if (path === "/earnings" && method === "GET") return send(200, await earnings(captain));
  if (path === "/earnings/statement.csv" && method === "GET") {
    const from = Number(url.searchParams.get("from")) || rides.startOfMonth();
    const to = Number(url.searchParams.get("to")) || now() + 1;
    const csv = await statementCsv(captain, from, to);
    const day = new Date(from + 5.5 * 3600_000).toISOString().slice(0, 10);
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="tulnad-earnings-${day}.csv"`,
      "Cache-Control": "no-store",
    });
    res.end(csv);
    return true;
  }

  /* ----- ratings ----- */
  if (path === "/ratings" && method === "GET") {
    const dist = (await Promise.all([5, 4, 3, 2, 1].map(async (stars) => ({ stars, count: (await sql("SELECT COUNT(*) AS n FROM bookings WHERE captain_id = ? AND rating = ?").get(captain.id, stars)).n }))));
    const feedback = (await sql("SELECT b.code, b.rating, b.feedback, b.rated_at, u.name FROM bookings b JOIN users u ON u.id = b.customer_id WHERE b.captain_id = ? AND b.rating IS NOT NULL ORDER BY b.rated_at DESC LIMIT 50").all(captain.id))
      .map((r) => ({ code: r.code, rating: r.rating, feedback: r.feedback, ratedAt: r.rated_at, customer: r.name.split(" ")[0] }));
    return send(200, { rating: captain.rating_count ? round1(captain.rating_sum / captain.rating_count) : null, count: captain.rating_count, distribution: dist, feedback });
  }

  /* ----- notifications ----- */
  if (path === "/notifications" && method === "GET") return send(200, await listNotifications("captain", captain.id));
  if (path === "/notifications/read" && method === "POST") {
    const body = await readJson(req);
    await markRead("captain", captain.id, body.all ? "all" : Array.isArray(body.ids) ? body.ids : []);
    return send(200, { ok: true });
  }

  /* ----- safety & support ----- */
  if (path === "/sos" && method === "POST") {
    const body = await readJson(req);
    const active = await rides.activeBookingForCaptain(captain.id);
    const p = await rides.presenceView(captain.id);
    const note = cleanText(body.note, "Note", 300, { required: false });
    const sos = await sql("INSERT INTO sos_events (role, actor_id, booking_id, lat, lng, note, created_at) VALUES ('captain', ?, ?, ?, ?, ?, ?) RETURNING id")
      .run(captain.id, active?.id || null, p.location?.lat ?? null, p.location?.lng ?? null, note, now());
    // Every SOS opens an urgent support case for the safety team (Management → Support).
    const c = await createCase({ role: "captain", actorId: captain.id, bookingId: active?.id || null, category: "SOS", subject: "SOS alert from captain", message: note || "Captain pressed SOS." });
    await sql("UPDATE sos_events SET case_id = ? WHERE id = ?").run(c.id, Number(sos.lastInsertRowid));
    return send(201, { recorded: true, emergencyNumber: "112", message: "Your SOS has been logged for the TULNAD safety team with your last GPS location. If you are in danger, call 112 now." });
  }
  if (path === "/support" && method === "POST") {
    const body = await readJson(req);
    const c = await createCase({ role: "captain", actorId: captain.id, bookingId: body.bookingId || null, category: body.category === "SOS" ? "SAFETY" : body.category, subject: body.subject, message: body.message });
    return send(201, { ticket: { id: c.id, code: c.code, subject: c.subject, status: c.status, createdAt: c.created_at } });
  }
  if (path === "/support" && method === "GET") return send(200, { tickets: await listCasesFor("captain", captain.id) });

  throw new HttpError(404, "Not found.");
}
