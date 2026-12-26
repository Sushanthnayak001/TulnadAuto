import { useEffect, useState } from "react";
import { Loader2, MessageSquareQuote, Star } from "lucide-react";
import { api, errorText } from "../services/api";

export function RatingsPage() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.ratings>> | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api.ratings().then(setData).catch((e) => setError(errorText(e))); }, []);
  if (error) return <div className="page"><p className="cerror">{error}</p></div>;
  if (!data) return <div className="page"><div className="card center"><Loader2 className="spin" /></div></div>;
  const max = Math.max(1, ...data.distribution.map((d) => d.count));
  return (
    <div className="page">
      <header className="page-head"><div><span className="eyebrow">ನಂಬಿಕೆ · RATINGS & FEEDBACK</span><h1>Customer ratings</h1></div></header>
      <div className="earn-grid two">
        <section className="card rating-hero">
          <strong>{data.rating ?? "–"}</strong>
          <div className="stars">{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={20} fill={data.rating && n <= Math.round(data.rating) ? "currentColor" : "none"} />)}</div>
          <small>{data.count ? `Based on ${data.count} rating${data.count === 1 ? "" : "s"}` : "No ratings yet. Complete rides to earn your first."}</small>
        </section>
        <section className="card">
          {data.distribution.map((d) => <div key={d.stars} className="dist"><span>{d.stars} ★</span><div className="bar"><i style={{ width: `${(d.count / max) * 100}%` }} /></div><b>{d.count}</b></div>)}
        </section>
      </div>
      <section className="card">
        <h2><MessageSquareQuote size={16} /> Feedback</h2>
        {data.feedback.length === 0 && <p className="empty">Customer feedback will appear here.</p>}
        <ul className="feedback">{data.feedback.map((f) => <li key={f.code}><span className="fb-stars">{"★".repeat(f.rating)}<i>{"★".repeat(5 - f.rating)}</i></span><p>{f.feedback || "No comment"}</p><small>{f.customer} · {f.code} · {new Date(f.ratedAt).toLocaleDateString("en-IN")}</small></li>)}</ul>
      </section>
    </div>
  );
}
