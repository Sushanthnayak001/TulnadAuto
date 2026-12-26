// Legacy automation API (/api/admin/*), protected by the ADMIN_KEY (header X-Admin-Key).
// People use the Management website (/api/mgmt, admin accounts + roles). This key API remains for scripts
// and tests: overview, captain review and status changes only (payouts and announcements moved to /api/mgmt).
import { config } from "../lib/config.mjs";
import { sql, tx } from "../lib/db.mjs";
import { HttpError, now, readJson, sendJson, cleanText } from "../lib/http.mjs";
import { requireAdmin, newId } from "../lib/auth.mjs";
import { sendFile } from "../lib/files.mjs";
import { notify } from "../lib/notifications.mjs";
import { emit } from "../lib/realtime.mjs";
import * as rides from "../lib/rides.mjs";
import { captainView, documentsView, walletState, DOCUMENTS } from "./captain.mjs";

const STATUS_MESSAGES = {
  APPROVED: { title: "You're approved!", body: "Your TULNAD Captain account is verified. Go online to start receiving rides." },
  REJECTED: { title: "Application not approved", body: "Your application needs changes. Check the reason, update your documents and resubmit." },
  SUSPENDED: { title: "Account suspended", body: "Your captain account is suspended. Contact TULNAD support for help." },
  PENDING_VERIFICATION: { title: "Back under review", body: "Your account has been returned to verification." },
};

export async function adminRoutes(req, res, url) {
  const { pathname } = url;
  if (!pathname.startsWith("/api/admin/")) return false;
  requireAdmin(req);
  const path = pathname.slice("/api/admin".length);
  const method = req.method;
  const send = (status, body) => (sendJson(res, status, body), true);

  if (path === "/overview" && method === "GET") {
    const counts = Object.fromEntries((await sql("SELECT status, COUNT(*) AS n FROM captains GROUP BY status").all()).map((r) => [r.status, r.n]));
    const fresh = now() - config.dispatch.locationFreshSec * 1000;
    return send(200, {
      captainsByStatus: counts,
      onlineCaptains: (await sql("SELECT COUNT(*) AS n FROM captain_presence WHERE online = 1 AND loc_at >= ?").get(fresh)).n,
      searchingBookings: (await sql("SELECT COUNT(*) AS n FROM bookings WHERE status = 'REQUEST_RECEIVED'").get()).n,
      activeRides: (await sql(`SELECT COUNT(*) AS n FROM bookings WHERE status IN (${rides.ACTIVE_STATUSES.map((s) => `'${s}'`).join(",")})`).get()).n,
      completedToday: (await sql("SELECT COUNT(*) AS n FROM bookings WHERE status = 'RIDE_COMPLETED' AND completed_at >= ?").get(rides.startOfDay())).n,
      openSos: await sql(`SELECT id, role, actor_id AS "actorId", booking_id AS "bookingId", lat, lng, note, created_at AS "createdAt" FROM sos_events WHERE status = 'OPEN' ORDER BY id DESC LIMIT 20`).all(),
      dispatch: config.dispatch,
    });
  }

  if (path === "/captains" && method === "GET") {
    const status = url.searchParams.get("status");
    const rows = status
      ? await sql("SELECT * FROM captains WHERE status = ? ORDER BY COALESCE(submitted_at, created_at) DESC LIMIT 200").all(status)
      : await sql("SELECT * FROM captains ORDER BY COALESCE(submitted_at, created_at) DESC LIMIT 200").all();
    return send(200, {
      captains: (await Promise.all(rows.map(async (c) => {
        const v = await sql("SELECT category, reg_number FROM captain_vehicles WHERE captain_id = ?").get(c.id);
        return { id: c.id, name: c.name, city: c.city, status: c.status, submittedAt: c.submitted_at, createdAt: c.created_at, vehicle: v ? `${v.category} · ${v.reg_number}` : null, wallet: await walletState(c.id) };
      }))),
    });
  }

  const m = path.match(/^\/captains\/([0-9a-f-]{36})(?:\/(status|payout|documents\/([A-Z_]+)(\/file|\/review)?))?$/);
  if (m) {
    const [, id, action, docType, docAction] = m;
    const c = await sql("SELECT * FROM captains WHERE id = ?").get(id);
    if (!c) throw new HttpError(404, "Captain not found.");

    if (!action && method === "GET") {
      const view = await captainView(c);
      return send(200, {
        captain: { ...view, documents: await documentsView(c.id, `/api/admin/captains/${c.id}/documents`), mobile: view.mobile },
        wallet: await walletState(c.id),
        stats: await sql("SELECT COUNT(*) AS rides, COALESCE(SUM(captain_earning),0) AS earned FROM bookings WHERE captain_id = ? AND status = 'RIDE_COMPLETED'").get(c.id),
      });
    }

    if (action === "status" && method === "POST") {
      const body = await readJson(req);
      const next = ["APPROVED", "REJECTED", "SUSPENDED", "PENDING_VERIFICATION"].includes(body.status) ? body.status : null;
      if (!next) throw new HttpError(400, "Status must be APPROVED, REJECTED, SUSPENDED or PENDING_VERIFICATION.");
      const reason = cleanText(body.reason, "Reason", 300, { required: next === "REJECTED" || next === "SUSPENDED" });
      if (next === "APPROVED") {
        if (!c.submitted_at) throw new HttpError(400, "This captain hasn't submitted an application yet.");
        const view = await captainView(c);
        if (view.missing.length || !view.vehicle) throw new HttpError(400, "This captain still has missing documents or vehicle details.");
      }
      if (next === "SUSPENDED" && await rides.activeBookingForCaptain(c.id)) throw new HttpError(409, "This captain is on a ride. Suspend after it ends.");
      await tx(async () => {
        await sql("UPDATE captains SET status = ?, status_reason = ?, approved_at = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_at END, updated_at = ? WHERE id = ?")
          .run(next, reason || null, next, now(), now(), c.id);
        if (next === "APPROVED") await sql("UPDATE captain_documents SET status = 'APPROVED' WHERE captain_id = ? AND status = 'PENDING'").run(c.id);
        if (next !== "APPROVED") {
          await sql("UPDATE captain_presence SET online = 0, updated_at = ? WHERE captain_id = ?").run(now(), c.id);
          await sql("UPDATE captain_availability_log SET offline_at = ?, offline_reason = 'ACCOUNT_STATUS' WHERE captain_id = ? AND offline_at IS NULL").run(now(), c.id);
        }
      });
      const msg = STATUS_MESSAGES[next];
      await notify("captain", c.id, { type: "VERIFICATION_UPDATE", title: msg.title, body: reason ? `${msg.body} Reason: ${reason}` : msg.body, data: { status: next }, dedupeKey: `status:${c.id}:${next}:${now()}` });
      emit("captain", c.id, "account.updated", await captainView(await sql("SELECT * FROM captains WHERE id = ?").get(c.id)));
      return send(200, { captain: await captainView(await sql("SELECT * FROM captains WHERE id = ?").get(c.id)) });
    }

    if (docType) {
      if (!DOCUMENTS[docType]) throw new HttpError(404, "Unknown document type.");
      const doc = await sql("SELECT * FROM captain_documents WHERE captain_id = ? AND type = ?").get(c.id, docType);
      if (!doc) throw new HttpError(404, "Not uploaded.");
      if (docAction === "/file" && method === "GET") {
        sendFile(res, doc.file, { cacheable: false });
        return true;
      }
      if (docAction === "/review" && method === "POST") {
        const body = await readJson(req);
        const status = ["APPROVED", "REJECTED"].includes(body.status) ? body.status : null;
        if (!status) throw new HttpError(400, "Document status must be APPROVED or REJECTED.");
        const note = cleanText(body.note, "Note", 200, { required: status === "REJECTED" });
        await sql("UPDATE captain_documents SET status = ?, note = ? WHERE id = ?").run(status, note || null, doc.id);
        if (status === "REJECTED") {
          await notify("captain", c.id, { type: "VERIFICATION_UPDATE", title: `${DOCUMENTS[docType].label} needs attention`, body: note, data: { document: docType }, dedupeKey: `doc:${doc.id}:${doc.version}` });
        }
        return send(200, { ok: true });
      }
    }

  }

  throw new HttpError(404, "Not found.");
}
