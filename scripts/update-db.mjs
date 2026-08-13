// Daily updater: fetch AMFI's NAVAll.txt, parse it, upsert into the DB.
// Usage:  npm run update
// Deployed as a GitHub Actions cron (see .github/workflows/update-nav.yml).
// Env: DATABASE_URL (optional; default = local SQLite)
import { initDb, query, transaction, dbMode } from "../lib/db.js";
import { parseNavAll } from "../lib/navParse.js";

const SOURCES = [
  "https://portal.amfiindia.com/spages/NAVAll.txt",
  "https://www.amfiindia.com/spages/NAVAll.txt", // legacy fallback
];

const nowIso = new Date().toISOString();

async function fetchText() {
  let lastErr = null;
  for (const url of SOURCES) {
    try {
      const res = await fetch(url, {
        headers: { "user-agent": "mf-tracker/0.1 (+https://github.com)" },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.text();
    } catch (e) {
      lastErr = e;
      console.warn(`  fetch failed: ${url} -> ${e.message}`);
    }
  }
  throw new Error(`All AMFI sources failed. Last error: ${lastErr?.message}`);
}

async function main() {
  console.log(`DB mode: ${dbMode()}`);
  console.log("Fetching NAVAll.txt ...");
  const text = await fetchText();
  console.log(`  got ${(text.length / 1e6).toFixed(2)} MB`);

  const { schemes, navs, fileDate } = parseNavAll(text);
  console.log(`Parsed: ${schemes.length} schemes, ${navs.length} NAV rows, date=${fileDate}`);

  // Idempotent schema for Postgres (SQLite auto-applies at boot).
  await initDb();

  const stmts = [];
  for (const s of schemes) {
    stmts.push({
      sql: `INSERT INTO schemes (code, name, isin_growth, isin_div_reinvestment, category, amc, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (code) DO UPDATE SET
              name = excluded.name,
              isin_growth = excluded.isin_growth,
              isin_div_reinvestment = excluded.isin_div_reinvestment,
              category = excluded.category,
              amc = excluded.amc,
              updated_at = excluded.updated_at`,
      params: [s.code, s.name, s.isin_growth, s.isin_div_reinvestment, s.category, s.amc, nowIso],
    });
  }
  for (const n of navs) {
    stmts.push({
      sql: `INSERT INTO nav_daily (code, nav_date, nav) VALUES (?, ?, ?)
            ON CONFLICT (code, nav_date) DO UPDATE SET nav = excluded.nav`,
      params: [n.code, n.nav_date, n.nav],
    });
  }

  // Commit in chunks: a single 28k-statement transaction is fine for SQLite but
  // heavy on Postgres/Cockroach (long-lived txn + intent buildup). 500 is a good size.
  const CHUNK = 500;
  for (let i = 0; i < stmts.length; i += CHUNK) {
    await transaction(stmts.slice(i, i + CHUNK));
    if ((i / CHUNK) % 10 === 0) {
      console.log(`  ${Math.min(i + CHUNK, stmts.length)}/${stmts.length} statements committed`);
    }
  }
  console.log(`Upserted: ${schemes.length} schemes, ${navs.length} NAV rows (date ${fileDate}). Done.`);
}

main().catch((e) => {
  console.error("Update failed:", e.message);
  process.exit(1);
});
