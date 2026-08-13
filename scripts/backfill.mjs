// Backfill: pull FULL NAV history for schemes from mfapi.in (free, no key) and insert into the DB.
// AMFI's NAVAll.txt only has TODAY, so this is how the DB gets historical data.
//
// Usage:
//   npm run backfill -- 119551 120716          # specific codes
//   npm run backfill -- --file=codes.txt       # codes from a file (# = comment)
//   npm run backfill -- --all                  # ALL schemes not yet backfilled (resumable)
//
// --all is a one-time crawl of ~14k schemes (3-5 hours). It is RESUMPTIBLE: schemes
// that succeeded get backfilled_at set; re-running --all picks up where it left off.
// Pacing is deliberate (~2 req/s) - mfapi.in is an unofficial hobby API. Do not
// parallelize this. BACKFILL_LIMIT=N env var limits how many schemes a run processes
// (handy for testing).
import { readFileSync } from "node:fs";
import { initDb, query, run, transaction } from "../lib/db.js";

const MFAPI = "https://api.mfapi.in/mf/";
const PACING_MS = 550; // ~1.8 req/s
const JITTER_MS = 150;
const BATCH = 500; // nav rows per transaction
const MAX_TRIES = 3;
const RETRY_DELAYS = [1500, 5000, 15000];
const MAX_CONSECUTIVE_FAILURES = 25; // abort if it looks like we're blocked

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isoFromMfapiDate(str) {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(str).trim());
  if (!m) return null;
  const [, d, mo, y] = m;
  return `${y}-${mo}-${d}`;
}

function parseArgs(argv) {
  const codes = [];
  let all = false;
  for (const a of argv) {
    if (a === "--all") all = true;
    else if (a.startsWith("--file=")) {
      const text = readFileSync(a.slice(7), "utf8");
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (t && !t.startsWith("#")) codes.push(t);
      }
    } else {
      codes.push(a);
    }
  }
  return { codes: [...new Set(codes)], all };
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
  const { codes: explicit, all } = parseArgs(process.argv.slice(2));
  await initDb();

  let codes = explicit;
  if (all) {
    const rows = await query(
      `SELECT code FROM schemes WHERE backfilled_at IS NULL ORDER BY code`
    );
    codes = rows.map((r) => r.code);
    console.log(`--all: ${codes.length} schemes still need backfill`);
  }
  if (codes.length === 0) {
    console.log("Nothing to do. (Tip: npm run backfill -- <code> or -- --all)");
    return;
  }
  const limit = Number(process.env.BACKFILL_LIMIT || 0);
  if (limit > 0) codes = codes.slice(0, limit);

  const nowIso = new Date().toISOString();
  let totalNavs = 0;
  let failed = 0;
  let consecutive = 0;
  const startTime = Date.now();

  for (const [i, code] of codes.entries()) {
    let json = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      try {
        json = await fetchHistory(code);
        break;
      } catch (e) {
        lastErr = e;
        if (attempt < MAX_TRIES) await sleep(RETRY_DELAYS[attempt - 1]);
      }
    }
    if (!json) {
      failed++;
      consecutive++;
      console.error(`  FAIL ${code}: ${lastErr?.message}`);
      if (consecutive >= MAX_CONSECUTIVE_FAILURES) {
        console.error(`Aborting: ${consecutive} consecutive failures (blocked?). Re-run resumes where this left off.`);
        break;
      }
      await sleep(PACING_MS);
      continue;
    }
    consecutive = 0;

    const name = json?.meta?.scheme_name;
    const data = Array.isArray(json.data) ? json.data : [];
    if (!name || data.length === 0) {
      // Scheme not on mfapi yet (brand new) - mark done so we don't retry forever.
      await run(`UPDATE schemes SET backfilled_at = ? WHERE code = ?`, [nowIso, code]);
      console.warn(`  EMPTY ${code}: no history on mfapi - marked done`);
      await sleep(PACING_MS);
      continue;
    }

    await run(
      `INSERT INTO schemes (code, name, updated_at, backfilled_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (code) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at, backfilled_at = excluded.backfilled_at`,
      [code, name, nowIso, nowIso]
    );

    const rows = data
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

    if ((i + 1) % 50 === 0 || i === codes.length - 1) {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = (i + 1) / elapsed;
      const etaMin = Math.round(((codes.length - i - 1) / rate) / 60);
      console.log(`  [${i + 1}/${codes.length}] ${Math.round(((i + 1) / codes.length) * 100)}% | ${(totalNavs / 1e6).toFixed(1)}M rows | ${rate.toFixed(2)}/s | ETA ${etaMin}m`);
    }

    await sleep(PACING_MS + Math.random() * JITTER_MS);
  }

  console.log(`Done. processed=${codes.length - failed} ok, ${failed} failed, ${totalNavs.toLocaleString()} NAV rows.`);
}

main().catch((e) => {
  console.error("Backfill failed:", e.message);
  process.exit(1);
});
