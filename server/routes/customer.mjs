// Customer website API: accounts, saved places, bookings.
import { config } from "../lib/config.mjs";
import { sql, tx } from "../lib/db.mjs";
import {
  HttpError, now, readJson, sendJson, cleanText, cleanEmail, cleanMobile, cleanPassword, cleanCoords, rateLimit, formatMobile,
} from "../lib/http.mjs";
import {
  hashPassword, verifyPassword, DUMMY_HASH, issueOtp, consumeOtp, startSession, endSession, requireCustomer, newId,
} from "../lib/auth.mjs";
import { readUpload, storeFile, removeFile, sendFile } from "../lib/files.mjs";
import { listNotifications, markRead } from "../lib/notifications.mjs";
import * as rides from "../lib/rides.mjs";
import { listCategories } from "../lib/pricing.mjs";
import { activePromotions } from "../lib/promotions.mjs";
import { createCase, listCasesFor, CASE_CATEGORIES } from "../lib/support.mjs";
import { walletView } from "../lib/wallet.mjs";
import { STOP_FEE } from "../../shared/fare.js";

const CATEGORIES = ["Home", "Office", "Favourite", "Other"];

const publicUser = (u) => ({ id: u.id, name: u.name, mobile: formatMobile(u.mobile), email: u.email, memberSince: new Date(u.created_at).getFullYear() });
const preferencesOf = (u) => {
  try { return { emergencyContacts: [], ...JSON.parse(u.preferences_json || "{}") }; } catch { return { emergencyContacts: [] }; }
};
const publicPlace = (p) => ({
  id: p.id, name: p.name, address: p.address, category: p.category, lat: p.lat, lng: p.lng,
  photoUrl: p.photo_file ? `/api/places/${p.id}/photo?v=${p.photo_version}` : null,
  createdAt: p.created_at, updatedAt: p.updated_at,
});
function placeFields(body) {
  const name = cleanText(body.name, "Place name", 60);
  const address = cleanText(body.address, "Address", 300);
  const category = CATEGORIES.includes(body.category) ? body.category : null;
  if (!category) throw new HttpError(400, `Category must be one of: ${CATEGORIES.join(", ")}.`);
  const { lat, lng } = cleanCoords(body.lat, body.lng);
  return { name, address, category, lat, lng };
}
async function ownBooking(user, id) {
  const b = await rides.getBooking(id);
  if (!b || b.customer_id !== user.id) throw new HttpError(404, "Booking not found.");
  return b;
}

/** Returns true if the request was handled. */
export async function customerRoutes(req, res, url) {
  const { pathname } = url;
  const method = req.method;

  /* ---------------- auth ---------------- */
  if (pathname === "/api/auth/me" && method === "GET") return sendJson(res, 200, { user: publicUser(await requireCustomer(req)) }), true;

  if (pathname === "/api/auth/register" && method === "POST") {
    const body = await readJson(req);
    const name = cleanText(body.name, "Full name", 60);
    const mobile = cleanMobile(body.mobile);
    const email = cleanEmail(body.email);
    const password = cleanPassword(body.password);
    if (await sql("SELECT 1 FROM users WHERE email = ?").get(email)) throw new HttpError(409, "An account with this email already exists. Please log in.");
    if (await sql("SELECT 1 FROM users WHERE mobile = ?").get(mobile)) throw new HttpError(409, "An account with this mobile number already exists. Please log in.");
    const id = newId();
    await sql("INSERT INTO users (id, name, mobile, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, name, mobile, email, await hashPassword(password), now());
    await startSession(req, res, "customer", id);
    return sendJson(res, 201, { user: publicUser(await sql("SELECT * FROM users WHERE id = ?").get(id)) }), true;
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    const body = await readJson(req);
    const email = cleanEmail(body.email);
    rateLimit(`login:${req.socket.remoteAddress}:${email}`, 10, 15 * 60_000);
    const user = await sql("SELECT * FROM users WHERE email = ?").get(email);
    const ok = await verifyPassword(typeof body.password === "string" ? body.password : "", user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, "Email or password is incorrect.");
    if (user.status === "SUSPENDED") throw new HttpError(403, "Your Tulnad account is suspended. Please contact support.", { code: "ACCOUNT_SUSPENDED" });
    await startSession(req, res, "customer", user.id);
    return sendJson(res, 200, { user: publicUser(user) }), true;
  }

  if (pathname === "/api/auth/otp/request" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    rateLimit(`otp:${mobile}`, 5, 15 * 60_000);
    if (!await sql("SELECT 1 FROM users WHERE mobile = ?").get(mobile)) throw new HttpError(404, "No Tulnad account uses this mobile number. Please register first.");
    return sendJson(res, 200, { sent: true, demoCode: await issueOtp(mobile) }), true;
  }

  if (pathname === "/api/auth/otp/verify" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    await consumeOtp(mobile, body.code);
    const user = await sql("SELECT * FROM users WHERE mobile = ?").get(mobile);
    if (!user) throw new HttpError(404, "Account not found.");
    if (user.status === "SUSPENDED") throw new HttpError(403, "Your Tulnad account is suspended. Please contact support.", { code: "ACCOUNT_SUSPENDED" });
    await startSession(req, res, "customer", user.id);
    return sendJson(res, 200, { user: publicUser(user) }), true;
  }

  // Forgot password: a one-time code to the account's mobile (shown on screen until an SMS provider is connected).
  if (pathname === "/api/auth/password/forgot" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    rateLimit(`reset:${mobile}`, 5, 15 * 60_000);
    if (!await sql("SELECT 1 FROM users WHERE mobile = ?").get(mobile)) throw new HttpError(404, "No Tulnad account uses this mobile number.");
    return sendJson(res, 200, { sent: true, demoCode: await issueOtp(`reset:${mobile}`) }), true;
  }
  if (pathname === "/api/auth/password/reset" && method === "POST") {
    const body = await readJson(req);
    const mobile = cleanMobile(body.mobile);
    const password = cleanPassword(body.password);
    await consumeOtp(`reset:${mobile}`, body.code);
    const user = await sql("SELECT id FROM users WHERE mobile = ?").get(mobile);
    if (!user) throw new HttpError(404, "Account not found.");
    const hash = await hashPassword(password);
    await tx(async () => {
      await sql("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
      await sql("DELETE FROM sessions WHERE user_id = ?").run(user.id); // sign out everywhere
    });
    return sendJson(res, 200, { ok: true }), true;
  }
  if (pathname === "/api/me/password" && method === "POST") {
    const user = await requireCustomer(req);
    const body = await readJson(req);
    rateLimit(`pwchange:${user.id}`, 10, 15 * 60_000);
    if (!(await verifyPassword(typeof body.current === "string" ? body.current : "", user.password_hash))) throw new HttpError(400, "Your current password is incorrect.");
    const password = cleanPassword(body.password);
    if (body.current === password) throw new HttpError(400, "Choose a new password that's different from the current one.");
    const hash = await hashPassword(password);
    await tx(async () => {
      await sql("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
      await sql("DELETE FROM sessions WHERE user_id = ?").run(user.id); // other devices are signed out
    });
    await startSession(req, res, "customer", user.id); // this device stays signed in
    return sendJson(res, 200, { ok: true }), true;
  }
  if (pathname === "/api/me/preferences" && method === "GET") {
    const user = await requireCustomer(req);
    return sendJson(res, 200, { preferences: preferencesOf(user) }), true;
  }
  if (pathname === "/api/me/preferences" && method === "PUT") {
    const user = await requireCustomer(req);
    const body = await readJson(req);
    const list = Array.isArray(body.emergencyContacts) ? body.emergencyContacts : [];
    if (list.length > 3) throw new HttpError(400, "You can save up to 3 emergency contacts.");
    const emergencyContacts = list.map((c, i) => ({ name: cleanText(c?.name, `Contact ${i + 1} name`, 60), mobile: formatMobile(cleanMobile(c?.mobile)) }));
    const prefs = { ...preferencesOf(user), emergencyContacts };
    await sql("UPDATE users SET preferences_json = ? WHERE id = ?").run(JSON.stringify(prefs), user.id);
    return sendJson(res, 200, { preferences: prefs }), true;
  }

  if (pathname === "/api/auth/logout" && method === "POST") {
    await endSession(req, res, "customer");
    return sendJson(res, 200, { ok: true }), true;
  }

  if (pathname === "/api/me" && method === "PATCH") {
    const user = await requireCustomer(req);
    const body = await readJson(req);
    const name = cleanText(body.name, "Full name", 60);
    const mobile = cleanMobile(body.mobile);
    const email = cleanEmail(body.email);
    const emailOwner = await sql("SELECT id FROM users WHERE email = ?").get(email);
    if (emailOwner && emailOwner.id !== user.id) throw new HttpError(409, "Another account already uses this email.");
    const mobileOwner = await sql("SELECT id FROM users WHERE mobile = ?").get(mobile);
    if (mobileOwner && mobileOwner.id !== user.id) throw new HttpError(409, "Another account already uses this mobile number.");
    await sql("UPDATE users SET name = ?, mobile = ?, email = ? WHERE id = ?").run(name, mobile, email, user.id);
    return sendJson(res, 200, { user: publicUser(await sql("SELECT * FROM users WHERE id = ?").get(user.id)) }), true;
  }

  /* ---------------- saved places ---------------- */
  if (pathname === "/api/places" && method === "GET") {
    const user = await requireCustomer(req);
    return sendJson(res, 200, { places: (await sql("SELECT * FROM places WHERE user_id = ? ORDER BY created_at DESC").all(user.id)).map(publicPlace) }), true;
  }
  if (pathname === "/api/places" && method === "POST") {
    const user = await requireCustomer(req);
    if ((await sql("SELECT COUNT(*) AS n FROM places WHERE user_id = ?").get(user.id)).n >= config.limits.placesPerUser) throw new HttpError(400, `You can save up to ${config.limits.placesPerUser} places.`);
    const f = placeFields(await readJson(req));
    const id = newId();
    const t = now();
    await sql("INSERT INTO places (id, user_id, name, address, category, lat, lng, photo_file, photo_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)")
      .run(id, user.id, f.name, f.address, f.category, f.lat, f.lng, t, t);
    return sendJson(res, 201, { place: publicPlace(await sql("SELECT * FROM places WHERE id = ?").get(id)) }), true;
  }
  const placeMatch = pathname.match(/^\/api\/places\/([0-9a-f-]{36})(\/photo)?$/);
  if (placeMatch) {
    const user = await requireCustomer(req);
    const [, id, photo] = placeMatch;
    const place = await sql("SELECT * FROM places WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!place) throw new HttpError(404, "Saved place not found."); // another customer's place looks like a missing one
    const reload = async () => publicPlace(await sql("SELECT * FROM places WHERE id = ?").get(id));
    if (!photo && method === "PATCH") {
      const f = placeFields({ ...publicPlace(place), ...(await readJson(req)) });
      await sql("UPDATE places SET name = ?, address = ?, category = ?, lat = ?, lng = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(f.name, f.address, f.category, f.lat, f.lng, now(), id, user.id);
      return sendJson(res, 200, { place: await reload() }), true;
    }
    if (!photo && method === "DELETE") {
      await sql("DELETE FROM places WHERE id = ? AND user_id = ?").run(id, user.id);
      removeFile(place.photo_file);
      return sendJson(res, 200, { ok: true }), true;
    }
    if (photo && method === "GET") {
      if (!place.photo_file) throw new HttpError(404, "This place has no photo.");
      sendFile(res, place.photo_file);
      return true;
    }
    if (photo && method === "PUT") {
      const upload = await readUpload(req, { maxBytes: config.limits.photoBytes });
      const relative = storeFile(user.id, id, upload);
      await sql("UPDATE places SET photo_file = ?, photo_version = photo_version + 1, updated_at = ? WHERE id = ?").run(relative, now(), id);
      removeFile(place.photo_file);
      return sendJson(res, 200, { place: await reload() }), true;
    }
    if (photo && method === "DELETE") {
      await sql("UPDATE places SET photo_file = NULL, photo_version = photo_version + 1, updated_at = ? WHERE id = ?").run(now(), id);
      removeFile(place.photo_file);
      return sendJson(res, 200, { place: await reload() }), true;
    }
  }

  /* ---------------- pricing, quotes, promotions (admin-managed) ---------------- */
  if (pathname === "/api/pricing" && method === "GET") {
    // Public: enabled vehicle categories and their fare rules, for on-screen estimates only.
    return sendJson(res, 200, {
      categories: (await listCategories({ enabledOnly: true })).map(({ key, label, description, capacity, baseFare, perKm, perMin, minFare, waitingPerMin, freeWaitingMin, cancelFee, surgeMultiplier, stopFee }) =>
        ({ key, label, description, capacity, baseFare, perKm, perMin, minFare, waitingPerMin, freeWaitingMin, cancelFee, surgeMultiplier, stopFee })),
      platformFee: config.ride.platformFee,
      stopFee: STOP_FEE,
    }), true;
  }
  if (pathname === "/api/bookings/quote" && method === "POST") {
    const user = await requireCustomer(req);
    return sendJson(res, 200, { quote: await rides.quoteBooking(user, await readJson(req)) }), true;
  }
  if (pathname === "/api/promotions/active" && method === "GET") {
    await requireCustomer(req);
    return sendJson(res, 200, { promotions: (await activePromotions()).map(({ code, description, discountType, value, minFare, maxDiscount, endsAt, vehicles, eligibility }) => ({ code, description, discountType, value, minFare, maxDiscount, endsAt, vehicles, eligibility })) }), true;
  }

  /* ---------------- support & SOS ---------------- */
  if (pathname === "/api/support/cases" && method === "GET") {
    const user = await requireCustomer(req);
    return sendJson(res, 200, { cases: await listCasesFor("customer", user.id), categories: CASE_CATEGORIES.filter((c) => c !== "SOS") }), true;
  }
  if (pathname === "/api/support/cases" && method === "POST") {
    const user = await requireCustomer(req);
    const body = await readJson(req);
    const c = await createCase({ role: "customer", actorId: user.id, bookingId: body.bookingId || null, category: body.category === "SOS" ? "SAFETY" : body.category, subject: body.subject, message: body.message });
    return sendJson(res, 201, { case: { id: c.id, code: c.code, status: c.status } }), true;
  }
  if (pathname === "/api/sos" && method === "POST") {
    const user = await requireCustomer(req);
    const body = await readJson(req);
    const open = await rides.openBookingForCustomer(user.id);
    const p = open?.captain_id ? await sql("SELECT lat, lng FROM captain_presence WHERE captain_id = ?").get(open.captain_id) : null;
    const note = cleanText(body.note, "Note", 300, { required: false });
    // Location: the customer's browser GPS if shared, else the assigned captain's live position.
    const lat = Number.isFinite(Number(body.lat)) ? Number(body.lat) : p?.lat ?? null;
    const lng = Number.isFinite(Number(body.lng)) ? Number(body.lng) : p?.lng ?? null;
    const sos = await sql("INSERT INTO sos_events (role, actor_id, booking_id, lat, lng, note, created_at) VALUES ('customer', ?, ?, ?, ?, ?, ?) RETURNING id").run(user.id, open?.id || null, lat, lng, note, now());
    // The safety team sees the customer's saved emergency contacts with the case (TULNAD doesn't message them automatically).
    const contacts = preferencesOf(user).emergencyContacts;
    const contactText = contacts.length ? `\nEmergency contacts: ${contacts.map((x) => `${x.name} ${x.mobile}`).join("; ")}` : "";
    const c = await createCase({ role: "customer", actorId: user.id, bookingId: open?.id || null, category: "SOS", subject: "SOS alert from customer", message: `${note || "Customer pressed SOS."}${contactText}`.slice(0, 2000) });
    await sql("UPDATE sos_events SET case_id = ? WHERE id = ?").run(c.id, Number(sos.lastInsertRowid));
    return sendJson(res, 201, { recorded: true, caseCode: c.code, emergencyNumber: "112", message: "Your SOS has been sent to the Tulnad safety team with your ride details. If you are in danger, call 112 now." }), true;
  }

  /* ---------------- bookings ---------------- */
  if (pathname === "/api/bookings" && method === "POST") {
    const user = await requireCustomer(req);
    rateLimit(`book:${user.id}`, 20, 10 * 60_000);
    const { booking, duplicate } = await rides.createBooking(user, await readJson(req));
    return sendJson(res, duplicate ? 200 : 201, { booking: await rides.bookingForCustomer(booking), duplicate }), true;
  }
  if (pathname === "/api/bookings" && method === "GET") {
    const user = await requireCustomer(req);
    const rows = await sql("SELECT * FROM bookings WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100").all(user.id);
    return sendJson(res, 200, { bookings: (await Promise.all(rows.map(rides.bookingForCustomer))) }), true;
  }
  if (pathname === "/api/captains/eta" && method === "GET") {
    await requireCustomer(req);
    const { lat, lng } = cleanCoords(url.searchParams.get("lat"), url.searchParams.get("lng"), { required: true, label: "Pickup" });
    return sendJson(res, 200, { etas: await rides.pickupEtas({ lat, lng }), estimate: true }), true;
  }
  if (pathname === "/api/wallet" && method === "GET") {
    const user = await requireCustomer(req);
    return sendJson(res, 200, { wallet: await walletView(user.id) }), true;
  }
  if (pathname === "/api/bookings/active" && method === "GET") {
    const user = await requireCustomer(req);
    const b = await rides.openBookingForCustomer(user.id);
    return sendJson(res, 200, { booking: b ? await rides.bookingForCustomer(b) : null }), true;
  }
  const bookingMatch = pathname.match(/^\/api\/bookings\/([0-9a-f-]{36})(?:\/([a-z-]+))?$/);
  if (bookingMatch) {
    const user = await requireCustomer(req);
    const [, id, action] = bookingMatch;
    if (!action && method === "GET") return sendJson(res, 200, { booking: await rides.bookingForCustomer(await ownBooking(user, id)) }), true;
    if (action === "cancel" && method === "POST") {
      const body = await readJson(req);
      return sendJson(res, 200, { booking: await rides.bookingForCustomer(await rides.cancelByCustomer(user, id, body.reason)) }), true;
    }
    if (action === "rate" && method === "POST") {
      return sendJson(res, 200, { booking: await rides.bookingForCustomer(await rides.rateRide(user, id, await readJson(req))) }), true;
    }
    if (action === "messages" && method === "GET") {
      await ownBooking(user, id);
      return sendJson(res, 200, { messages: await rides.listMessages(id) }), true;
    }
    if (action === "messages" && method === "POST") {
      const b = await ownBooking(user, id);
      return sendJson(res, 201, { message: await rides.postMessage(b, "customer", (await readJson(req)).body) }), true;
    }
    if (action === "captain-photo" && method === "GET") {
      const b = await ownBooking(user, id);
      if (!b.captain_id) throw new HttpError(404, "No captain assigned.");
      const doc = await sql("SELECT file FROM captain_documents WHERE captain_id = ? AND type = 'PROFILE_PHOTO'").get(b.captain_id);
      if (!doc) throw new HttpError(404, "No photo.");
      sendFile(res, doc.file);
      return true;
    }
  }

  /* ---------------- notifications ---------------- */
  if (pathname === "/api/notifications" && method === "GET") {
    const user = await requireCustomer(req);
    return sendJson(res, 200, await listNotifications("customer", user.id)), true;
  }
  if (pathname === "/api/notifications/read" && method === "POST") {
    const user = await requireCustomer(req);
    const body = await readJson(req);
    await markRead("customer", user.id, body.all ? "all" : Array.isArray(body.ids) ? body.ids : []);
    return sendJson(res, 200, { ok: true }), true;
  }

  return false;
}
