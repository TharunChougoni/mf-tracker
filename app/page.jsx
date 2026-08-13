// Placeholder landing page. The real UI (Next.js + Tailwind) is the frontend crew's job.
const ENDPOINTS = [
  ["GET /api/schemes?q=hdfc", "search schemes by name"],
  ["GET /api/schemes/119551", "scheme metadata + latest NAV"],
  ["GET /api/nav/119551?from=2025-01-01&limit=500", "full NAV history"],
  ["GET /api/latest?codes=119551,120716", "latest NAV for many schemes"],
  ["GET /api/returns/119551?period=1y", "returns: 1m 6m 1y 3y 5y all"],
];

export default function Home() {
  return (
    <main>
      <h1>MF Tracker API</h1>
      <p>Indian mutual fund NAV data. Updated daily (see .github/workflows/update-nav.yml).</p>
      <h2>Endpoints</h2>
      <ul>
        {ENDPOINTS.map(([ep, desc]) => (
          <li key={ep} style={{ marginBottom: "0.5rem" }}>
            <code>{ep}</code> — {desc}
          </li>
        ))}
      </ul>
      <p>
        Docs for AI agents: read <code>AGENTS.md</code> in the repo root.
      </p>
    </main>
  );
}
