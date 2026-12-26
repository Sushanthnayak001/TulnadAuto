// Unified support cases for customers and captains (complaints, disputes, lost & found, payments,
// refunds, safety reports and SOS). Stored in support_tickets + case_events (activity history).
import { sql } from "./db.mjs";
import { HttpError, now, cleanText } from "./http.mjs";
import { broadcast } from "./realtime.mjs";

export const CASE_CATEGORIES = ["COMPLAINT", "RIDE_DISPUTE", "LOST_AND_FOUND", "PAYMENT", "REFUND", "SAFETY", "SOS", "ACCOUNT", "GENERAL"];
export const CASE_STATUSES = ["OPEN", "IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"];
export const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];

export async function addCaseEvent(caseId, kind, body, actor) {
  await sql("INSERT INTO case_events (case_id, kind, body, actor, at) VALUES (?, ?, ?, ?, ?)").run(caseId, kind, body ?? null, actor, now());
  await sql("UPDATE support_tickets SET updated_at = ? WHERE id = ?").run(now(), caseId);
}

/** Creates a case. role: customer | captain. Returns the case row. */
export async function createCase({ role, actorId, bookingId = null, category = "GENERAL", subject, message, priority = null }) {
  const cat = CASE_CATEGORIES.includes(category) ? category : "GENERAL";
  if (bookingId) {
    const b = await sql("SELECT customer_id, captain_id FROM bookings WHERE id = ?").get(bookingId);
    const owns = b && (role === "customer" ? b.customer_id === actorId : b.captain_id === actorId);
    if (!owns) throw new HttpError(404, "Booking not found.");
  }
  const prio = PRIORITIES.includes(priority) ? priority : cat === "SOS" ? "URGENT" : cat === "SAFETY" ? "HIGH" : "NORMAL";
  const t = now();
  const r = await sql("INSERT INTO support_tickets (role, actor_id, booking_id, subject, message, status, category, priority, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?) RETURNING id")
    .run(role, actorId, bookingId, cleanText(subject, "Subject", 120), cleanText(message, "Message", 2000), cat, prio, t, t);
  const id = Number(r.lastInsertRowid);
  await sql("UPDATE support_tickets SET code = ? WHERE id = ?").run(`CS-${String(id).padStart(5, "0")}`, id);
  await addCaseEvent(id, "CREATED", null, role);
  broadcast("admin", "ops.case", { id, category: cat, priority: prio });
  return await sql("SELECT * FROM support_tickets WHERE id = ?").get(id);
}

/** What the customer/captain who raised it can see (no internal notes). */
export async function caseForRequester(c) {
  const replies = await sql("SELECT kind, body, at FROM case_events WHERE case_id = ? AND kind IN ('CREATED', 'REPLY', 'STATUS') ORDER BY id").all(c.id);
  return { id: c.id, code: c.code, category: c.category, subject: c.subject, message: c.message, status: c.status, bookingId: c.booking_id, resolution: c.resolution, createdAt: c.created_at, updatedAt: c.updated_at, updates: replies };
}
export const listCasesFor = async (role, actorId) => (await Promise.all((await sql("SELECT * FROM support_tickets WHERE role = ? AND actor_id = ? ORDER BY id DESC LIMIT 50").all(role, actorId)).map(caseForRequester)));
