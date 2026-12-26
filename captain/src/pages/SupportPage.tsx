import { useEffect, useState } from "react";
import { ChevronDown, LifeBuoy, Loader2, Phone, Send, Siren } from "lucide-react";
import { api, errorText } from "../services/api";
import { useCaptain } from "../context/CaptainContext";
import { Modal } from "../components/RidePanels";

const FAQ = [
  ["How are ride requests matched?", "When you're online with fresh GPS, Tulnad offers each booking to the nearest available captain of the same vehicle category within the dispatch radius. If you don't respond before the timer ends, it goes to the next captain."],
  ["How is my earning calculated?", "Final fare is calculated by Tulnad from the GPS distance you actually drove and the trip time. Tulnad keeps a commission and a ₹5 platform fee; the rest is yours. Every ride shows the full breakdown."],
  ["What if the customer isn't at the pickup?", "Use chat to reach them. If you still can't find them, cancel with the reason \"Customer not at pickup\". The ride goes back to dispatch."],
  ["Why was I set offline?", "If Tulnad stops receiving your GPS for 10 minutes (no network, tab closed, permission revoked), you're set offline automatically so customers aren't matched with an unreachable captain."],
  ["When are payouts made?", "Online fares collect in your Tulnad wallet and are settled to your bank by the Tulnad team. Commission on cash rides is deducted from your next payout."],
];

export function SupportPage() {
  const { toast, activeRide, meta } = useCaptain();
  const [open, setOpen] = useState<number | null>(0);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState("OTHER");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [tickets, setTickets] = useState<Awaited<ReturnType<typeof api.supportTickets>>["tickets"]>([]);
  const [sos, setSos] = useState<"closed" | "confirm" | "sent">("closed");
  const [sosMsg, setSosMsg] = useState("");
  useEffect(() => { api.supportTickets().then((r) => setTickets(r.tickets)).catch(() => undefined); }, []);
  return (
    <div className="page">
      <header className="page-head"><div><span className="eyebrow">ಸಹಾಯ · HELP, SUPPORT & SAFETY</span><h1>Help & Support</h1></div></header>
      <section className="sos-card">
        <div><b><Siren size={18} /> Emergency SOS</b><p>Logs an alert for the Tulnad safety team with your live GPS location{activeRide ? ` and ride ${activeRide.code}` : ""}. For immediate danger, call 112.</p></div>
        <div className="sos-actions">
          <a className="cbtn cbtn-ghost light" href="tel:112"><Phone size={16} /> Call 112</a>
          <button className="cbtn cbtn-danger" onClick={() => setSos("confirm")}><Siren size={16} /> Send SOS</button>
        </div>
      </section>
      <div className="earn-grid two">
        <section className="card">
          <h2><LifeBuoy size={16} /> Common questions</h2>
          {FAQ.map(([q, a], i) => (
            <div key={q} className={`faq ${open === i ? "open" : ""}`}>
              <button onClick={() => setOpen(open === i ? null : i)}><b>{q}</b><ChevronDown size={16} /></button>
              {open === i && <p>{a}</p>}
            </div>
          ))}
        </section>
        <section className="card">
          <h2><Send size={16} /> Contact support</h2>
          <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { const r = await api.createTicket(subject, message, category); setSubject(""); setMessage(""); toast(`Case ${r.ticket.code} created. Our team will reply here and in your notifications.`, "success"); setTickets((await api.supportTickets()).tickets); } catch (err) { toast(errorText(err), "error"); } finally { setBusy(false); } }}>
            <label className="field"><span>Category</span><select value={category} onChange={(e) => setCategory(e.target.value)}>{(meta?.supportCategories || ["OTHER"]).map((c) => <option key={c} value={c}>{c.replace(/_/g, " ").toLowerCase().replace(/^./, (x) => x.toUpperCase())}</option>)}</select></label>
            <label className="field"><span>Subject</span><input required maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Change my vehicle" /></label>
            <label className="field"><span>Message</span><textarea required rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
            <button className="cbtn cbtn-primary" disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : <Send size={16} />} Send</button>
          </form>
          {tickets.length > 0 && <ul className="tickets">{tickets.map((t) => <li key={t.id} onClick={() => setExpanded(expanded === t.id ? null : t.id)} style={{ cursor: "pointer" }}><b>{t.code} · {t.subject}</b><small>{t.status.replace(/_/g, " ").toLowerCase()} · {new Date(t.createdAt).toLocaleDateString("en-IN")}</small>{expanded === t.id && <div className="ticket-thread"><p>{t.message}</p>{t.updates.filter((u) => u.body && u.kind !== "CREATED").map((u, i) => <p key={i}><b>{u.kind === "REPLY" ? "Tulnad support" : "Update"}:</b> {u.body}</p>)}{t.resolution && <p><b>Resolution:</b> {t.resolution}</p>}</div>}</li>)}</ul>}
        </section>
      </div>
      {sos === "confirm" && (
        <Modal title="Send an SOS alert?" onClose={() => setSos("closed")}>
          <p>Tulnad's safety team will see your live location{activeRide ? " and current ride" : ""}. If you're in immediate danger, call 112 first.</p>
          <div className="modal-row">
            <button className="cbtn cbtn-ghost" onClick={() => setSos("closed")}>Cancel</button>
            <button className="cbtn cbtn-danger" onClick={async () => { try { const r = await api.sos(""); setSosMsg(r.message); setSos("sent"); } catch (e) { toast(errorText(e), "error"); setSos("closed"); } }}><Siren size={16} /> Send SOS</button>
          </div>
        </Modal>
      )}
      {sos === "sent" && (
        <Modal title="SOS logged" onClose={() => setSos("closed")}>
          <p>{sosMsg}</p>
          <a className="cbtn cbtn-danger" href="tel:112"><Phone size={16} /> Call 112</a>
        </Modal>
      )}
    </div>
  );
}
