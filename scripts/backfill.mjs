// Backfill: pull FULL NAV history for specific schemes from mfapi.in (free, no key)
// and insert it into the DB. AMFI's NAVAll.txt only has TODAY, so this is how you
// get historical data for analysis.
//
// Usage:
//   npm run backfill -- 119551 120716          # explicit codes
//   npm run backfill -- --file=codes.txt       # one code per line (# = comment)
//
// mfapi.in is an unofficial hobby API - be polite: one request per code with a
// small delay, retry once on failure. Do NOT backfill all ~14k schemes.
import { readFileSync } from "node:fs";
import { initDb, run, transaction } from "../lib/db.js";

const MFAPI = "https://api.mfapi.in/mf/";
const DELAY_MS = 300;
const BATCH = 500; // nav rows per transaction

function isoFromMfapiDate(str) {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(str).trim());
  if (!m) return null;
  const [, d, mo, y] = m;
  return `${y}-${mo}-${d}`;
}

function parseArgs(argv) {
  const codes = [];
  for (const a of argv) {
    if (a.startsWith("--file=")) {
      const text = readFileSync(a.slice(7), "utf8");
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (t && !t.startsWith("#")) codes.push(t);
      }
    } else {
      codes.push(a);
    }
  }
  return [...new Set(codes)];
}

async function fetchHistory(code) {
  const res = await fetch(MFAPI + code, {
    headers: { "user-agent": "mf-tracker/0.1 (+https://github.com)" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const codes = parseArgs(process.argv.slice(2));
  if (codes.length === 0) {
    console.error("Usage: npm run backfill -- <code> [more codes...] | -- --file=codes.txt");
    process.exit(1);
  }
  await initDb();
  const nowIso = new Date().toISOString();
  let totalNavs = 0;

  for (const [i, code] of codes.entries()) {
    let json;
    try {
      json = await fetchHistory(code);
    } catch (e) {
      console.error(`  ${code}: FAILED (${e.message}) - skipping`);
      continue;
    }
    const name = json?.meta?.scheme_name;
    if (!name || !Array.isArray(json.data) || json.data.length === 0) {
      console.error(`  ${code}: no data - skipping`);
      continue;
    }

    await run(
      `INSERT INTO schemes (code, name, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (code) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
      [code, name, nowIso]
    );

    // Upsert NAV history in batches.
    const rows = json.data
      .map((d) => ({ iso: isoFromMfapiDate(d.date), nav: Number(d.nav) }))
      .filter((r) => r.iso && Number.isFinite(r.nav) && r.nav > 0)
      .sort((a, b) => (a.iso < b.iso ? -1 : 1));

    for (let k = 0; k < rows.length; k += BATCH) {
      const chunk = rows.slice(k, k + BATCH).map((r) => ({
        sql: `INSERT INTO nav_daily (code, nav_date, nav) VALUES (?, ?, ?)
              ON CONFLICT (code, nav_date) DO UPDATE SET nav = excluded.nav`,
        params: [code, r.iso, r.nav],
      }));
      await transaction(chunk);
    }
    totalNavs += rows.length;
    console.log(`  ${code}: ${name.slice(0, 55)} - ${rows.length} NAV rows (${rows[0]?.iso} -> ${rows.at(-1)?.iso})`);

    if (i < codes.length - 1) await new Promise((r) => setTimeout(r, DELAY_MS));
  }
  console.log(`Done. ${codes.length} schemes, ${totalNavs} NAV rows inserted.`);
}

main().catch((e) => {
  console.error("Backfill failed:", e.message);
  process.exit(1);
});
