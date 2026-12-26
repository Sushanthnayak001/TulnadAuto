// Lightweight SVG charts (no chart library): line/area, grouped bars, donut.
import { useState } from "react";
import { inr, num } from "../services/format";

type Series = { key: string; label: string; color: string; money?: boolean };
const dayLabel = (t: number) => new Date(t + 5.5 * 3600_000).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function LineChart({ data, series, height = 220 }: { data: Record<string, number>[]; series: Series[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!data.length) return <div className="chart-empty">No data for this period</div>;
  const W = 640, H = height, P = { l: 44, r: 12, t: 12, b: 26 };
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key] || 0)));
  const x = (i: number) => P.l + (data.length === 1 ? (W - P.l - P.r) / 2 : (i * (W - P.l - P.r)) / (data.length - 1));
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const fmt = (v: number, s?: Series) => (s?.money ? inr(v) : num(v));
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const step = Math.max(1, Math.ceil(data.length / 7));
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} className="grid" /><text x={P.l - 6} y={y(t) + 4} textAnchor="end" className="axis">{series[0]?.money ? `₹${num(t)}` : num(t)}</text></g>)}
        {data.map((d, i) => i % step === 0 && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="axis">{dayLabel(d.day)}</text>)}
        {series.map((s) => {
          const pts = data.map((d, i) => `${x(i)},${y(d[s.key] || 0)}`).join(" ");
          return (
            <g key={s.key}>
              <polygon points={`${x(0)},${y(0)} ${pts} ${x(data.length - 1)},${y(0)}`} fill={s.color} opacity=".08" />
              <polyline points={pts} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              {data.map((d, i) => <circle key={i} cx={x(i)} cy={y(d[s.key] || 0)} r={hover === i ? 4.5 : 2.5} fill={s.color} />)}
            </g>
          );
        })}
        {data.map((_, i) => <rect key={i} x={x(i) - (W / data.length) / 2} y={0} width={W / data.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} className="hover-line" />}
      </svg>
      <div className="legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}{hover !== null && <b>{fmt(data[hover][s.key] || 0, s)}</b>}</span>)}
        {hover !== null && <em>{dayLabel(data[hover].day)}</em>}
      </div>
    </div>
  );
}

export function BarChart({ data, series, height = 220 }: { data: Record<string, number>[]; series: Series[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!data.length) return <div className="chart-empty">No data for this period</div>;
  const W = 640, H = height, P = { l: 48, r: 8, t: 12, b: 26 };
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key] || 0)));
  const band = (W - P.l - P.r) / data.length;
  const bw = Math.max(3, Math.min(22, (band * 0.75) / series.length));
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);
  const step = Math.max(1, Math.ceil(data.length / 7));
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={P.l} x2={W - P.r} y1={y(max * f)} y2={y(max * f)} className="grid" /><text x={P.l - 6} y={y(max * f) + 4} textAnchor="end" className="axis">{series[0]?.money ? `₹${num(Math.round(max * f))}` : num(Math.round(max * f))}</text></g>)}
        {data.map((d, i) => (
          <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={P.l + i * band} y={0} width={band} height={H} fill="transparent" />
            {series.map((s, j) => <rect key={s.key} x={P.l + i * band + band / 2 - (bw * series.length) / 2 + j * bw} y={y(d[s.key] || 0)} width={bw - 1} height={Math.max(0, H - P.b - y(d[s.key] || 0))} rx="3" fill={s.color} opacity={hover === null || hover === i ? 1 : 0.45} />)}
            {i % step === 0 && <text x={P.l + i * band + band / 2} y={H - 8} textAnchor="middle" className="axis">{dayLabel(d.day)}</text>}
          </g>
        ))}
      </svg>
      <div className="legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}{hover !== null && <b>{s.money ? inr(data[hover][s.key] || 0) : num(data[hover][s.key] || 0)}</b>}</span>)}
        {hover !== null && <em>{dayLabel(data[hover].day)}</em>}
      </div>
    </div>
  );
}

export function Donut({ items, size = 180 }: { items: { label: string; value: number; color: string }[]; size?: number }) {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total) return <div className="chart-empty">No rides in this period</div>;
  const r = 70, c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="donut">
      <svg viewBox="0 0 180 180" width={size} height={size} role="img">
        <circle cx="90" cy="90" r={r} fill="none" stroke="#EEF3F0" strokeWidth="22" />
        {items.filter((i) => i.value).map((i) => {
          const len = (i.value / total) * c;
          const el = <circle key={i.label} cx="90" cy="90" r={r} fill="none" stroke={i.color} strokeWidth="22" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} transform="rotate(-90 90 90)" />;
          acc += len;
          return el;
        })}
        <text x="90" y="86" textAnchor="middle" className="donut-n">{num(total)}</text>
        <text x="90" y="106" textAnchor="middle" className="donut-l">rides</text>
      </svg>
      <ul>{items.map((i) => <li key={i.label}><i style={{ background: i.color }} />{i.label}<b>{num(i.value)}</b></li>)}</ul>
    </div>
  );
}
