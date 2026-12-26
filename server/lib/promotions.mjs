// Promotional codes, applied server-side to real bookings.
// The discount is reserved at booking, recalculated on the final fare at completion, and released on
// cancellation. Tulnad funds discounts: captains earn on the full (gross) fare.
import { sql } from "./db.mjs";
import { HttpError, now, cleanText } from "./http.mjs";
import { newId } from "./auth.mjs";

const n = (v, label, min, max) => {
  const x = Number(v);
  if (!Number.isFinite(x) || x < min || x > max) throw new HttpError(400, `${label} must be between ${min} and ${max}.`);
  return x;
};
const optTime = (v, label) => {
  if (v === null || v === undefined || v === "") return null;
  const t = typeof v === "number" ? v : Date.parse(v);
  if (!Number.isFinite(t)) throw new HttpError(400, `${label} is not a valid date.`);
  return t;
};

export function validatePromo(input, existing = null) {
  const g = (k, f) => (input[k] !== undefined ? input[k] : f);
  const type = g("discountType", existing?.discount_type || "FLAT");
  if (!["PERCENT", "FLAT"].includes(type)) throw new HttpError(400, "Discount type must be PERCENT or FLAT.");
  const eligibility = g("eligibility", existing?.eligibility || "ALL");
  if (!["ALL", "NEW_CUSTOMERS"].includes(eligibility)) throw new HttpError(400, "Eligibility must be ALL or NEW_CUSTOMERS.");
  const startsAt = optTime(g("startsAt", existing?.starts_at), "Start date");
  const endsAt = optTime(g("endsAt", existing?.ends_at), "Expiry date");
  if (startsAt && endsAt && endsAt <= startsAt) throw new HttpError(400, "Expiry must be after the start date.");
  const vehicles = g("vehicles", existing ? JSON.parse(existing.vehicles_json) : []);
  if (!Array.isArray(vehicles)) throw new HttpError(400, "Vehicles must be a list.");
  const maxDiscount = g("maxDiscount", existing?.max_discount ?? null);
  const usageLimit = g("usageLimit", existing?.usage_limit ?? null);
  return {
    code: cleanText(g("code", existing?.code), "Code", 20).toUpperCase().replace(/\s/g, ""),
    description: cleanText(g("description", existing?.description || ""), "Description", 160, { required: false }),
    discount_type: type,
    value: type === "PERCENT" ? n(g("value", existing?.value), "Percent", 1, 100) : n(g("value", existing?.value), "Flat discount", 1, 5000),
    min_fare: n(g("minFare", existing?.min_fare ?? 0), "Minimum ride value", 0, 10000),
    max_discount: maxDiscount === null || maxDiscount === "" ? null : n(maxDiscount, "Maximum discount", 1, 5000),
    starts_at: startsAt,
    ends_at: endsAt,
    usage_limit: usageLimit === null || usageLimit === "" ? null : Math.round(n(usageLimit, "Usage limit", 1, 1_000_000)),
    per_customer_limit: Math.round(n(g("perCustomerLimit", existing?.per_customer_limit ?? 1), "Per-customer limit", 1, 100)),
    eligibility,
    vehicles_json: JSON.stringify(vehicles.map(String)),
    enabled: g("enabled", existing ? Boolean(existing.enabled) : true) ? 1 : 0,
  };
}

export const promoView = async (p) => {
  const used = await sql("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'REDEEMED' THEN discount END), 0) AS given FROM promo_redemptions WHERE promo_id = ? AND status != 'RELEASED'").get(p.id);
  const redeemed = (await sql("SELECT COUNT(*) AS n FROM promo_redemptions WHERE promo_id = ? AND status = 'REDEEMED'").get(p.id)).n;
  const t = now();
  return {
    id: p.id, code: p.code, description: p.description, discountType: p.discount_type, value: p.value, minFare: p.min_fare,
    maxDiscount: p.max_discount, startsAt: p.starts_at, endsAt: p.ends_at, usageLimit: p.usage_limit, perCustomerLimit: p.per_customer_limit,
    eligibility: p.eligibility, vehicles: JSON.parse(p.vehicles_json), enabled: Boolean(p.enabled), createdAt: p.created_at,
    uses: used.n, redeemed, discountGiven: used.given,
    live: Boolean(p.enabled) && (!p.starts_at || p.starts_at <= t) && (!p.ends_at || p.ends_at > t) && (!p.usage_limit || used.n < p.usage_limit),
  };
};

export async function createPromo(input, adminName) {
  const v = validatePromo(input);
  if (await sql("SELECT 1 FROM promotions WHERE code = ?").get(v.code)) throw new HttpError(409, "A promotion with this code already exists.");
  const id = newId();
  await sql(`INSERT INTO promotions (id, code, description, discount_type, value, min_fare, max_discount, starts_at, ends_at, usage_limit, per_customer_limit, eligibility, vehicles_json, enabled, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, v.code, v.description, v.discount_type, v.value, v.min_fare, v.max_discount, v.starts_at, v.ends_at, v.usage_limit, v.per_customer_limit, v.eligibility, v.vehicles_json, v.enabled, adminName, now());
  return await sql("SELECT * FROM promotions WHERE id = ?").get(id);
}
export async function updatePromo(id, input) {
  const existing = await sql("SELECT * FROM promotions WHERE id = ?").get(id);
  if (!existing) throw new HttpError(404, "Promotion not found.");
  const v = validatePromo(input, existing);
  const clash = await sql("SELECT id FROM promotions WHERE code = ?").get(v.code);
  if (clash && clash.id !== id) throw new HttpError(409, "Another promotion uses this code.");
  await sql(`UPDATE promotions SET code = ?, description = ?, discount_type = ?, value = ?, min_fare = ?, max_discount = ?, starts_at = ?, ends_at = ?, usage_limit = ?,
       per_customer_limit = ?, eligibility = ?, vehicles_json = ?, enabled = ? WHERE id = ?`)
    .run(v.code, v.description, v.discount_type, v.value, v.min_fare, v.max_discount, v.starts_at, v.ends_at, v.usage_limit, v.per_customer_limit, v.eligibility, v.vehicles_json, v.enabled, id);
  return { before: existing, after: await sql("SELECT * FROM promotions WHERE id = ?").get(id) };
}

export function discountFor(promo, fare) {
  let d = promo.discount_type === "PERCENT" ? Math.round((fare * promo.value) / 100) : Math.round(promo.value);
  if (promo.max_discount) d = Math.min(d, Math.round(promo.max_discount));
  return Math.max(0, Math.min(d, fare));
}

/**
 * Checks a code for a customer, vehicle and fare. Returns { promo, discount } or throws a friendly error.
 * excludeBookingId: ignore that booking's own reservation (used when recalculating at completion).
 */
export async function evaluatePromo(codeInput, customerId, vehicle, fare, { excludeBookingId = null } = {}) {
  const code = String(codeInput || "").trim().toUpperCase();
  const promo = await sql("SELECT * FROM promotions WHERE code = ?").get(code);
  const t = now();
  if (!promo || !promo.enabled) throw new HttpError(400, "That promo code isn't valid.");
  if (promo.starts_at && promo.starts_at > t) throw new HttpError(400, "That promo code isn't active yet.");
  if (promo.ends_at && promo.ends_at <= t) throw new HttpError(400, "That promo code has expired.");
  const vehicles = JSON.parse(promo.vehicles_json);
  if (vehicles.length && !vehicles.includes(vehicle)) throw new HttpError(400, `That code works only for ${vehicles.join(", ")}.`);
  if (fare < promo.min_fare) throw new HttpError(400, `That code needs a ride of at least ₹${promo.min_fare}.`);
  const used = (await sql("SELECT COUNT(*) AS n FROM promo_redemptions WHERE promo_id = ? AND status != 'RELEASED' AND booking_id IS DISTINCT FROM ?::text").get(promo.id, excludeBookingId)).n;
  if (promo.usage_limit && used >= promo.usage_limit) throw new HttpError(400, "That promo code has reached its usage limit.");
  const mine = (await sql("SELECT COUNT(*) AS n FROM promo_redemptions WHERE promo_id = ? AND customer_id = ? AND status != 'RELEASED' AND booking_id IS DISTINCT FROM ?::text").get(promo.id, customerId, excludeBookingId)).n;
  if (mine >= promo.per_customer_limit) throw new HttpError(400, "You've already used this promo code.");
  if (promo.eligibility === "NEW_CUSTOMERS") {
    const rides = (await sql("SELECT COUNT(*) AS n FROM bookings WHERE customer_id = ? AND status = 'RIDE_COMPLETED'").get(customerId)).n;
    if (rides > 0) throw new HttpError(400, "That code is for first rides only.");
  }
  return { promo, discount: discountFor(promo, fare) };
}

export async function reserve(promo, bookingId, customerId, discount) {
  await sql("INSERT INTO promo_redemptions (promo_id, booking_id, customer_id, discount, status, at) VALUES (?, ?, ?, ?, 'RESERVED', ?)").run(promo.id, bookingId, customerId, discount, now());
}
export async function release(bookingId) {
  await sql("UPDATE promo_redemptions SET status = 'RELEASED' WHERE booking_id = ? AND status = 'RESERVED'").run(bookingId);
}
/** Recalculates the discount on the final fare (still honouring min fare / caps). Returns the discount. */
export async function redeem(bookingId, finalFare) {
  const r = await sql("SELECT r.*, p.* , r.id AS rid FROM promo_redemptions r JOIN promotions p ON p.id = r.promo_id WHERE r.booking_id = ? AND r.status = 'RESERVED'").get(bookingId);
  if (!r) return 0;
  const discount = finalFare >= r.min_fare ? discountFor(r, finalFare) : 0;
  await sql("UPDATE promo_redemptions SET status = 'REDEEMED', discount = ? WHERE id = ?").run(discount, r.rid);
  return discount;
}
export const activePromotions = async () => (await Promise.all((await sql("SELECT * FROM promotions WHERE enabled = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) ORDER BY created_at DESC").all(now(), now())).map(promoView))).filter((p) => p.live);
