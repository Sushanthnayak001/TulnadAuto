// Persistent notifications (notification centre) + real-time push.
// dedupeKey makes a notification idempotent: the same event never notifies twice.
import { sql } from "./db.mjs";
import { now } from "./http.mjs";
import { emit } from "./realtime.mjs";

export async function notify(role, recipientId, { type, title, body, data = {}, dedupeKey = null }) {
  const result = await sql(
    "INSERT INTO notifications (recipient_role, recipient_id, type, title, body, data_json, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
  ).run(role, recipientId, type, title, body, JSON.stringify(data), dedupeKey, now());
  if (!result.changes) return null; // duplicate
  const row = await sql("SELECT * FROM notifications WHERE id = ?").get(Number(result.lastInsertRowid));
  const view = notificationView(row);
  emit(role, recipientId, "notification", view);
  return view;
}

export const notificationView = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: JSON.parse(n.data_json || "{}"),
  read: Boolean(n.read_at),
  createdAt: n.created_at,
});

export async function listNotifications(role, recipientId, limit = 50) {
  const rows = await sql("SELECT * FROM notifications WHERE recipient_role = ? AND recipient_id = ? ORDER BY id DESC LIMIT ?").all(role, recipientId, limit);
  const unread = (await sql("SELECT COUNT(*) AS n FROM notifications WHERE recipient_role = ? AND recipient_id = ? AND read_at IS NULL").get(role, recipientId)).n;
  return { notifications: (await Promise.all(rows.map(notificationView))), unread };
}

export async function markRead(role, recipientId, ids) {
  if (ids === "all") {
    await sql("UPDATE notifications SET read_at = ? WHERE recipient_role = ? AND recipient_id = ? AND read_at IS NULL").run(now(), role, recipientId);
    return;
  }
  for (const id of ids.slice(0, 200)) {
    await sql("UPDATE notifications SET read_at = ? WHERE id = ? AND recipient_role = ? AND recipient_id = ? AND read_at IS NULL").run(now(), Number(id), role, recipientId);
  }
}
