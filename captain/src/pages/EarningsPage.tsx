import { useEffect, useState } from "react";
import { Download, Gift, IndianRupee, Landmark, Loader2, Receipt, Trophy, Wallet } from "lucide-react";
import { api, errorText } from "../services/api";
import { useCaptain } from "../context/CaptainContext";
import type { Earnings, PeriodTotals } from "../types";

const TYPE_LABEL: Record<string, string> = { EARNING: "Ride earnings", CASH_COLLECTED: "Cash collected", INCENTIVE: "Incentive", CANCELLATION_COMPENSATION: "Cancellation compensation", PAYOUT: "Payout" };

export function EarningsPage() {
  const { statsVersion } = useCaptain();
  const [data, setData] = useState<Earnings | null>(null);
  const [period, setPeriod] = useState<"today" | "week" | "month">("week");
  const [tab, setTab] = useState<"rides" | "transactions" | "payouts">("rides");
  const [error, setError] = useState("");
  useEffect(() => { api.earnings().then(setData).catch((e) => setError(errorText(e))); }, [statsVersion]);
  if (error) return <div className="page"><p className="cerror">{error}</p></div>;
  if (!data) return <div className="page"><div className="card center"><Loader2 className="spin" /></div></div>;
  const p: PeriodTotals = data.summary[period];
  const max = Math.max(1, ...data.daily.map((d) => d.net));
  return (
    <div className="page">
      <header className="page-head">
        <div><span className="eyebrow">ಸಂಪಾದನೆ · EARNINGS & WALLET</span><h1>Earnings</h1></div>
        <a className="cbtn cbtn-soft" href="/api/captain/earnings/statement.csv" download><Download size={16} /> Download statement (CSV)</a>
      </header>
      <div className="tabs inline-tabs">{(["today", "week", "month"] as const).map((x) => <button key={x} className={period === x ? "active" : ""} onClick={() => setPeriod(x)}>{x === "today" ? "Today" : x === "week" ? "This week" : "This month"}</button>)}</div>

      <div className="earn-grid">
        <section className="card earn-total">
          <small>Total earned · {period === "today" ? "today" : period === "week" ? "this week" : "this month"}</small>
          <strong>₹{p.total}</strong>
          <span>{p.rides} completed ride{p.rides === 1 ? "" : "s"} · {p.distanceKm} km</span>
          <div className="earn-break">
            <div><span>Gross fares</span><b>₹{p.gross}</b></div>
            <div><span>Tulnad commission ({Math.round(data.commissionRate * 100)}%)</span><b>− ₹{p.commission}</b></div>
            <div><span>Platform fees (₹{data.platformFee}/ride)</span><b>− ₹{p.platformFees}</b></div>
            <div className="sub"><span>Net ride earnings</span><b>₹{p.net}</b></div>
            <div><span>Incentives & bonuses</span><b>+ ₹{p.incentives}</b></div>
            <div><span>Cancellation compensation</span><b>+ ₹{p.compensation}</b></div>
            <div className="sub total"><span>Total</span><b>₹{p.total}</b></div>
          </div>
        </section>
        <section className="card">
          <h2><Receipt size={16} /> Last 7 days</h2>
          <div className="chart" role="img" aria-label="Net earnings for the last 7 days">
            {data.daily.map((d) => (
              <div key={d.day} className="chart-col" title={`₹${d.net} · ${d.rides} rides`}>
                <span className="chart-val">{d.net ? `₹${d.net}` : ""}</span>
                <i style={{ height: `${(d.net / max) * 100}%` }} />
                <small>{new Date(d.day + 5.5 * 3600_000).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="card wallet-card">
          <h2><Wallet size={16} /> Wallet</h2>
          <div className="wallet-bal"><small>{data.wallet.balance < 0 ? "You owe Tulnad (commission on cash rides)" : "Balance Tulnad owes you"}</small><strong className={data.wallet.balance < 0 ? "neg" : ""}>{data.wallet.balance < 0 ? "−" : ""}₹{Math.abs(data.wallet.balance)}</strong></div>
          <div className="earn-break">
            <div><span>Pending payout (online rides)</span><b>₹{data.wallet.pending}</b></div>
            <div><span>Commission due on cash rides</span><b>₹{data.wallet.owedToTulnad}</b></div>
            <div><span>Settled to your bank</span><b>₹{data.wallet.settled}</b></div>
          </div>
          <p className="muted small">Online fares are credited here and settled to your bank by Tulnad. For cash rides you keep the cash, so the commission is deducted from your next payout.</p>
        </section>
        <section className="card">
          <h2><Trophy size={16} /> Incentives & bonuses</h2>
          {data.incentives.map((i) => (
            <div key={i.id} className={`incentive ${i.achieved ? "won" : ""}`}>
              <div><b><Gift size={13} /> {i.title} · ₹{i.bonus}</b><small>{i.description}</small></div>
              <div className="bar"><i style={{ width: `${Math.min(100, (i.count / i.target) * 100)}%` }} /></div>
              <small>{i.achieved ? (i.paid ? "Paid to your wallet" : "Unlocked") : `${i.count} / ${i.target}`}</small>
            </div>
          ))}
        </section>
      </div>

      <section className="card">
        <div className="tabs inline-tabs">
          <button className={tab === "rides" ? "active" : ""} onClick={() => setTab("rides")}>Ride-wise breakdown</button>
          <button className={tab === "transactions" ? "active" : ""} onClick={() => setTab("transactions")}>Transactions</button>
          <button className={tab === "payouts" ? "active" : ""} onClick={() => setTab("payouts")}>Payout history</button>
        </div>
        <div className="table-wrap">
          {tab === "rides" && (data.rides.length ? (
            <table><thead><tr><th>Ride</th><th>Date</th><th>Payment</th><th>Trip</th><th>Gross</th><th>Commission</th><th>Fee</th><th>Net</th></tr></thead>
              <tbody>{data.rides.map((r) => <tr key={r.code}><td>{r.code}</td><td>{new Date(r.completedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</td><td>{r.payment}</td><td>{r.distanceKm} km · {r.durationMin} min</td><td>₹{r.gross}</td><td>₹{r.commission}</td><td>₹{r.platformFee}</td><td><b>₹{r.net}</b></td></tr>)}</tbody></table>
          ) : <p className="empty">No completed rides yet.</p>)}
          {tab === "transactions" && (data.transactions.length ? (
            <table><thead><tr><th>Date</th><th>Type</th><th>Details</th><th>Amount</th></tr></thead>
              <tbody>{data.transactions.map((t) => <tr key={t.id}><td>{new Date(t.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</td><td>{TYPE_LABEL[t.type] || t.type}</td><td>{t.description}</td><td className={t.amount < 0 ? "neg" : "pos"}>{t.amount < 0 ? "−" : "+"} ₹{Math.abs(t.amount)}</td></tr>)}</tbody></table>
          ) : <p className="empty">No transactions yet.</p>)}
          {tab === "payouts" && (data.payouts.length ? (
            <table><thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Reference</th><th>Status</th></tr></thead>
              <tbody>{data.payouts.map((p2) => <tr key={p2.id}><td>{new Date(p2.createdAt).toLocaleDateString("en-IN")}</td><td><IndianRupee size={12} />{p2.amount}</td><td><Landmark size={12} /> {p2.method}</td><td>{p2.reference}</td><td>{p2.status}</td></tr>)}</tbody></table>
          ) : <p className="empty">No payouts yet. Tulnad settles pending online earnings to your bank account.</p>)}
        </div>
      </section>
    </div>
  );
}
