"use client";
// Temporary front end: search a fund, see its NAV history and returns.
// Talks to the JSON API under /api/*. Plain React + inline SVG (no chart lib).
import { useEffect, useState } from "react";

const PERIODS = [
  ["1y", "1Y"],
  ["3y", "3Y"],
  ["5y", "5Y"],
  ["all", "All"],
];

function NavChart({ series }) {
  if (!series || series.length < 2) return <p style={{ color: "#888" }}>Not enough data to chart yet.</p>;
  const W = 680, H = 220, pad = 8;
  const navs = series.map((p) => p.nav);
  const min = Math.min(...navs), max = Math.max(...navs);
  const span = max - min || 1;
  const step = W / (series.length - 1);
  const pts = series.map((p, i) => {
    const x = i * step;
    const y = H - pad - ((p.nav - min) / span) * (H - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", background: "#111", borderRadius: 6 }}>
      <polyline points={pts.join(" ")} fill="none" stroke="#4ade80" strokeWidth="1.5" />
      <text x={4} y={14} fill="#aaa" fontSize="11">max {max.toFixed(2)}</text>
      <text x={4} y={H - 4} fill="#aaa" fontSize="11">min {min.toFixed(2)}</text>
    </svg>
  );
}

export default function Home() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [meta, setMeta] = useState(null);
  const [series, setSeries] = useState([]);
  const [ret, setRet] = useState(null);
  const [period, setPeriod] = useState("all");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function search(e) {
    e?.preventDefault();
    if (!q.trim()) return;
    setBusy(true); setErr("");
    try {
      const r = await fetch(`/api/schemes?q=${encodeURIComponent(q)}&limit=50`).then((x) => x.json());
      if (r.error) setErr(r.error);
      else setResults(r.results || []);
    } catch (e) { setErr(String(e)); }
    setBusy(false);
  }

  async function pick(code, name) {
    setMeta({ code, name, loading: true });
    setSeries([]); setRet(null); setErr("");
    try {
      const m = await fetch(`/api/schemes/${code}`).then((x) => x.json());
      const n = await fetch(`/api/nav/${code}?limit=100000`).then((x) => x.json());
      setMeta(m.error ? { code, name, error: m.error } : m);
      setSeries(n.series || []);
    } catch (e) { setErr(String(e)); setMeta({ code, name, error: String(e) }); }
    await loadReturns(code, "all");
  }

  async function loadReturns(code, p) {
    setPeriod(p);
    setRet(null);
    const r = await fetch(`/api/returns/${code}?period=${p}`).then((x) => x.json());
    setRet(r);
  }

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 720, margin: "0 auto", padding: "1rem", color: "#e5e5e5", background: "#18181b", minHeight: "100vh" }}>
      <h1 style={{ fontSize: "1.5rem" }}>MF Tracker <span style={{ color: "#4ade80", fontSize: "0.9rem" }}>temporary UI</span></h1>
      <p style={{ color: "#888", fontSize: "0.85rem" }}>Indian mutual fund NAV data. Search a fund name or AMFI code.</p>

      <form onSubmit={search} style={{ display: "flex", gap: 8, margin: "1rem 0" }}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. hdfc, nifty, or 119551"
          style={{ flex: 1, padding: "0.5rem", borderRadius: 6, border: "1px solid #333", background: "#111", color: "#eee" }}
        />
        <button type="submit" disabled={busy} style={{ padding: "0.5rem 1rem", borderRadius: 6, border: "none", background: "#4ade80", color: "#000", fontWeight: 600, cursor: "pointer" }}>
          {busy ? "…" : "Search"}
        </button>
      </form>
      {err && <p style={{ color: "#f87171" }}>{err}</p>}

      {results.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0 }}>
          {results.map((s) => (
            <li key={s.code} onClick={() => pick(s.code, s.name)}
                style={{ padding: "0.5rem", borderBottom: "1px solid #222", cursor: "pointer", borderRadius: 4 }}>
              <div style={{ fontWeight: 600 }}>{s.name}</div>
              <div style={{ color: "#888", fontSize: "0.8rem" }}>{s.code} · {s.amc} · {s.category}</div>
            </li>
          ))}
        </ul>
      )}

      {meta && meta.code && (
        <section style={{ marginTop: "1.5rem", borderTop: "1px solid #333", paddingTop: "1rem" }}>
          {meta.error ? (
            <p style={{ color: "#f87171" }}>{meta.error}</p>
          ) : (
            <>
              <h2 style={{ fontSize: "1.1rem", margin: 0 }}>{meta.name}</h2>
              <p style={{ color: "#888", fontSize: "0.8rem", margin: "0.25rem 0" }}>
                {meta.code} · {meta.amc} · {meta.category}
              </p>
              <p style={{ fontSize: "0.9rem", margin: "0.25rem 0" }}>
                {meta.latest
                  ? <>Latest NAV: <strong>{meta.latest.nav}</strong> on {meta.latest.nav_date}</>
                  : <span style={{ color: "#888" }}>No NAV loaded yet (history still importing).</span>}
                {" · "}Inception: {meta.first?.nav_date || "—"}
              </p>
            </>
          )}

          <NavChart series={series} />

          <div style={{ display: "flex", gap: 8, marginTop: "0.75rem" }}>
            {PERIODS.map(([p, label]) => (
              <button key={p} onClick={() => loadReturns(meta.code, p)}
                      style={{ padding: "0.3rem 0.7rem", borderRadius: 6, border: "1px solid #333", background: period === p ? "#4ade80" : "#111", color: period === p ? "#000" : "#ccc", cursor: "pointer", fontWeight: 600 }}>
                {label}
              </button>
            ))}
          </div>

          {ret && !ret.error && (
            <div style={{ marginTop: "0.75rem", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", fontSize: "0.9rem" }}>
              <div>Return ({ret.period}): <strong style={{ color: ret.abs_return_pct >= 0 ? "#4ade80" : "#f87171" }}>{ret.abs_return_pct}%</strong></div>
              <div>Annualized: {ret.annualized_pct === null ? "—" : `${ret.annualized_pct}%`}</div>
              <div>Period: {ret.start_date} → {ret.end_date} ({ret.days}d)</div>
              <div>Start NAV: {ret.start_nav}</div>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
