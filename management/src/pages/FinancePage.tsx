import { useCallback, useEffect, useState } from "react";
import { Download, IndianRupee, Landmark, Percent } from "lucide-react";
import { errorText, get, post, put } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { dt, inr, label, pct } from "../services/format";
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHead, RangePicker, Stat, rangeQuery, type Range } from "../components/ui";
import { BarChart } from "../components/Charts";

export function FinancePage() {
  const { can } = useAuth();
  const [range, setRange] = useState<Range>({ range: "30d" });
  const [d, setD] = useState<any>(null);
  const [rides, setRides] = useState<any[] | null>(null);
  const [tab, setTab] = useState<"balances" | "payouts" | "refunds" | "rides">("balances");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [modal, setModal] = useState<any>(null);
  const [rate, setRate] = useState("");
  const load = useCallback(() => {
    get(`/finance?${rangeQuery(range)}`).then((x) => { setD(x); setRate(String(Math.round(x.commissionRate * 1000) / 10)); setError(""); }).catch((e) => setError(errorText(e)));
    get(`/finance/rides?${rangeQuery(range)}`).then((x) => setRides(x.rides)).catch(() => undefined);
  }, [range]);
  useEffect(load, [load]);
  // One finance action at a time: a double-click can't initiate or confirm a payout twice.
  const [acting, setActing] = useState(false);
  const act = async (fn: () => Promise<any>, ok: string) => {
    if (acting) return;
    setActing(true);
    try { await fn(); setMsg(ok); setModal(null); load(); } catch (e) { setMsg(errorText(e)); } finally { setActing(false); }
  };
  if (error && !d) return <ErrorBox text={error} onRetry={load} />;
  if (!d) return <Loading />;
  const t = d.totals;
  return (
    <div className="page">
      <PageHead eyebrow="FINANCE" title="Finance, commission & payouts">
        <RangePicker value={range} onChange={setRange} />
        <a className="btn btn-ghost" href={`/api/mgmt/finance/export.csv?type=rides&${rangeQuery(range)}`}><Download size={15} /> Rides CSV</a>
        <a className="btn btn-ghost" href={`/api/mgmt/finance/export.csv?type=payouts&${rangeQuery(range)}`}><Download size={15} /> Payouts CSV</a>
      </PageHead>
      <p className="notice warn">{d.paymentsNote} Payouts are only marked paid once you confirm them with the bank / payout-provider reference.</p>
      {msg && <p className="notice">{msg}</p>}
      {acting && <p className="notice" role="status">Working…</p>}
      <div className="stats-grid">
        <Stat icon={<IndianRupee size={16} />} label="Gross ride value" value={inr(t.grossRideValue)} sub={`${t.rides} completed rides`} />
        <Stat label="Customer payments" value={inr(t.customerPayments)} sub={`Cash ${inr(t.cashCollectedByCaptains)} · online (demo) ${inr(t.onlinePayments)}`} />
        <Stat label="Discounts (promos)" value={inr(t.discounts)} sub="Funded by Tulnad" />
        <Stat label="Platform revenue" value={inr(t.platformRevenue)} sub={`Commission ${inr(t.platformCommission)} + fees ${inr(t.platformFees)} − promos`} tone="green" />
        <Stat label="Captain earnings" value={inr(t.captainEarnings)} sub={`Rides ${inr(t.captainRideEarnings)} · incentives ${inr(t.incentives)} · cancel comp ${inr(t.cancellationCompensation)}`} />
        <Stat label="Taxes (GST)" value="Not configured" sub="No tax rules are set up yet" />
        <Stat label="Refunds" value={inr(Object.values(t.refunds as Record<string, any>).reduce((s, r: any) => s + r.total, 0))} sub={Object.entries(t.refunds).map(([k, v]: any) => `${label(k)} ${v.count}`).join(" · ") || "None"} />
        <Stat icon={<Landmark size={16} />} label="Outstanding payouts" value={inr(t.outstandingPayouts)} sub={`Awaiting confirmation ${inr(t.payoutsPendingConfirmation)} · completed ${inr(t.completedPayouts)} · cash commission due ${inr(t.commissionDueFromCaptains)}`} tone="gold" />
      </div>
      <div className="grid2">
        <Card title="Revenue split"><BarChart data={d.series} series={[{ key: "gross", label: "Gross", color: "#32C6A6", money: true }, { key: "platform", label: "Platform", color: "#073B3A", money: true }, { key: "captain", label: "Captains", color: "#F4B942", money: true }]} /></Card>
        <Card title="Platform commission" icon={<Percent size={16} />}>
          <p className="muted">Applied to every ride completed after the change: commission = (fare − ₹{d.platformFee} platform fee) × rate. Captains earn the rest.</p>
          <div className="inline"><input type="number" step="0.5" min="0" max="50" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!can("finance.manage")} aria-label="Commission %" /><span>%</span>
            {can("finance.manage") && <button className="btn btn-primary" onClick={() => act(() => put("/finance/commission", { rate: Number(rate) / 100 }), `Commission set to ${rate}%.`)}>Save</button>}</div>
          <small className="muted">Current: {pct(d.commissionRate)}. Changes are recorded in pricing history and the audit log.</small>
        </Card>
      </div>
      <Card>
        <div className="seg">{(["balances", "payouts", "refunds", "rides"] as const).map((k) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{{ balances: "Captain balances", payouts: "Payouts", refunds: "Refunds", rides: "Ride-wise breakdown" }[k]}</button>)}</div>
        {tab === "balances" && (d.captainBalances.length === 0 ? <Empty text="No captain balances yet" /> : (
          <div className="table-wrap"><table><thead><tr><th>Captain</th><th>Balance</th><th>Meaning</th><th /></tr></thead>
            <tbody>{d.captainBalances.map((b: any) => <tr key={b.id}><td>{b.name}</td><td className={b.balance < 0 ? "bad-text" : "good-text"}>{inr(b.balance)}</td><td>{b.balance > 0 ? "Tulnad owes the captain (online fares)" : "Captain owes commission on cash rides"}</td>
              <td>{can("finance.manage") && b.balance > 0 && (b.pendingPayout ? <Badge value="PENDING" /> : <button className="btn btn-ghost sm" onClick={() => act(() => post("/finance/payouts", { captainId: b.id }), `Payout of ${inr(b.balance)} initiated for ${b.name}. Confirm it once the bank transfer succeeds.`)}>Initiate payout</button>)}</td></tr>)}</tbody></table></div>
        ))}
        {tab === "payouts" && (d.payouts.length === 0 ? <Empty text="No payouts yet" /> : (
          <div className="table-wrap"><table><thead><tr><th>Created</th><th>Captain</th><th>Amount</th><th>Reference</th><th>Bank UTR</th><th>Status</th><th /></tr></thead>
            <tbody>{d.payouts.map((p: any) => <tr key={p.id}><td>{dt(p.createdAt)}<small className="muted block">by {p.createdBy || "—"}</small></td><td>{p.captain}</td><td>{inr(p.amount)}</td><td>{p.reference}</td><td>{p.status === "CONFIRMED" ? p.utr : "—"}</td><td><Badge value={p.status} />{p.status === "FAILED" && <small className="muted block">{p.utr}</small>}</td>
              <td>{can("finance.manage") && p.status === "PENDING" && <><button className="btn btn-primary sm" onClick={() => setModal({ kind: "confirm", p })}>Confirm paid</button> <button className="btn btn-ghost sm" onClick={() => setModal({ kind: "fail", p })}>Failed</button></>}</td></tr>)}</tbody></table></div>
        ))}
        {tab === "refunds" && (d.refunds.length === 0 ? <Empty text="No refund requests" /> : (
          <div className="table-wrap"><table><thead><tr><th>Requested</th><th>Booking</th><th>Amount</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>{d.refunds.map((r: any) => <tr key={r.id}><td>{dt(r.createdAt)}</td><td>{r.bookingCode}</td><td>{inr(r.amount)}</td><td>{r.reason}</td><td><Badge value={r.status} />{r.providerRef && <small className="muted block">{r.providerRef}</small>}</td>
              <td>{can("finance.manage") && r.status === "REQUESTED" && <><button className="btn btn-primary sm" onClick={() => act(() => post(`/finance/refunds/${r.id}/approve`), "Refund approved. Send it through your payment provider, then mark it completed.")}>Approve</button> <button className="btn btn-ghost sm" onClick={() => act(() => post(`/finance/refunds/${r.id}/reject`, { note: "Not eligible" }), "Refund rejected.")}>Reject</button></>}
                {can("finance.manage") && r.status === "APPROVED_PENDING_PROVIDER" && <button className="btn btn-primary sm" onClick={() => setModal({ kind: "refund", r })}>Mark sent</button>}</td></tr>)}</tbody></table></div>
        ))}
        {tab === "rides" && (!rides ? <Loading /> : rides.length === 0 ? <Empty text="No completed rides in this period" /> : (
          <div className="table-wrap"><table><thead><tr><th>Completed</th><th>Booking</th><th>Captain</th><th>Payment</th><th>Gross</th><th>Promo</th><th>Customer paid</th><th>Commission</th><th>Fee</th><th>Captain net</th></tr></thead>
            <tbody>{rides.map((r) => <tr key={r.code}><td>{dt(r.completedAt)}</td><td>{r.code}</td><td>{r.captain}</td><td>{r.payment.startsWith("Cash") ? "Cash" : "Online (demo)"}</td><td>{inr(r.gross)}</td><td>{r.discount ? `${r.promo} −${inr(r.discount)}` : "—"}</td><td>{inr(r.payable)}</td><td>{inr(r.commission)}</td><td>{inr(r.platformFee)}</td><td>{inr(r.captainNet)}</td></tr>)}</tbody></table></div>
        ))}
      </Card>
      {modal?.kind === "confirm" && <RefModal title={`Confirm payout of ${inr(modal.p.amount)} to ${modal.p.captain}`} label="Bank / provider reference (UTR)" note="Only confirm after the bank or payout provider reports the transfer as successful. The captain's wallet is debited when you confirm." onClose={() => setModal(null)} onSubmit={(v) => act(() => post(`/finance/payouts/${modal.p.id}/confirm`, { utr: v }), "Payout confirmed.")} />}
      {modal?.kind === "fail" && <RefModal title="Mark payout as failed" label="Reason" note="The captain's balance stays unchanged." onClose={() => setModal(null)} onSubmit={(v) => act(() => post(`/finance/payouts/${modal.p.id}/fail`, { reason: v }), "Payout marked failed.")} />}
      {modal?.kind === "refund" && <RefModal title={`Refund ${inr(modal.r.amount)} sent?`} label="Payment provider reference" note="Enter the refund reference from your payment provider." onClose={() => setModal(null)} onSubmit={(v) => act(() => post(`/finance/refunds/${modal.r.id}/complete`, { providerRef: v }), "Refund marked completed.")} />}
    </div>
  );
}

function RefModal({ title, label: l, note, onClose, onSubmit }: { title: string; label: string; note: string; onClose: () => void; onSubmit: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <Modal title={title} onClose={onClose}>
      <p className="muted">{note}</p>
      <Field label={l}><input value={v} onChange={(e) => setV(e.target.value)} autoFocus /></Field>
      <div className="modal-row"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!v.trim()} onClick={() => onSubmit(v.trim())}>Confirm</button></div>
    </Modal>
  );
}
