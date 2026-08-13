// Upload the LOCAL SQLite DB to CockroachDB (Serverless) via the Postgres protocol.
// Resumable + idempotent: multi-row INSERT ... ON CONFLICT DO NOTHING, retries each
// statement with backoff (serverless throttles at ~30K RU/s burst), and a progress
// file (data/upload-cockroach-progress.json) records the last rowid per table so a
// restart skips finished ranges instead of re-scanning all 36.7M rows.
//
// Usage:
//   npm run upload:cockroach -- [data/mf.db]
// (DATABASE_URL must be a postgresql:// CockroachDB URL)
//
// Notes:
//   - schemes MUST go first (nav_daily has a FK REFERENCES schemes(code)).
//   - Parameter limit: 65535 params/statement. 500 rows * 7 cols = 3500, safe.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import pg from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_SQL = readFileSync(path.join(ROOT, "db", "schema.sql"), "utf8");

const srcPath = path.resolve(process.argv[2] || "data/mf.db");
const progressPath = path.join(ROOT, "data", "upload-cockroach-progress.json");
const url = process.env.DATABASE_URL;
if (!url?.startsWith("postgresql://") && !url?.startsWith("postgres://")) {
  console.error("Set DATABASE_URL to a CockroachDB postgresql:// URL");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 30000 });

const ROWS_PER_STMT = 400; // rows per INSERT statement
const CONCURRENCY = 4;     // parallel statements (serverless burst ~30K RU/s)
const MAX_TRIES = 6;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadProgress() {
  if (existsSync(progressPath)) return JSON.parse(readFileSync(progressPath, "utf8"));
  return { schemes_last_rowid: 0, nav_last_rowid: 0 };
}
function saveProgress(p) {
  writeFileSync(progressPath, JSON.stringify(p));
}

/** Run one INSERT statement with retry/backoff (throttling + network flakiness). */
async function runStmt(sql, args) {
  let lastErr = null;
  for (let t = 1; t <= MAX_TRIES; t++) {
    try {
      await pool.query(sql, args);
      return;
    } catch (e) {
      lastErr = e;
      const throttle = e.code === "53400" || /throttl|RU limit|resource/i.test(e.message || "");
      await sleep(throttle ? 5000 * t : 800 * t);
    }
  }
  throw new Error(`statement failed after ${MAX_TRIES} tries: ${lastErr?.message}`);
}

async function runStmts(stmts) {
  let i = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, stmts.length) }, async () => {
    while (i < stmts.length) {
      const s = stmts[i++];
      await runStmt(s.sql, s.args);
    }
  });
  await Promise.all(workers);
}

function insertStmt(table, cols, rows, conv) {
  const nCols = cols.length;
  const qs = rows
    .map((_, i) => `(${cols.map((_, j) => `$${i * nCols + j + 1}`).join(",")})`)
    .join(",");
  const args = [];
  for (const r of rows) for (const c of cols) args.push(conv[c] ? conv[c](r[c]) : r[c]);
  return {
    sql: `INSERT INTO ${table} (${cols.join(",")}) VALUES ${qs} ON CONFLICT DO NOTHING`,
    args,
  };
}

async function uploadSchemes(src, prog) {
  const nowIso = new Date().toISOString();
  let done = 0;
  const total = src.prepare("SELECT COUNT(*) c FROM schemes").get().c;
  const cols = ["code", "name", "isin_growth", "isin_div_reinvestment", "category", "amc", "updated_at", "backfilled_at"];
  let lastId = prog.schemes_last_rowid;
  const t0 = Date.now();
  while (true) {
    const rows = src
      .prepare(
        `SELECT rowid, ${cols.join(",")} FROM schemes WHERE rowid > ? ORDER BY rowid LIMIT 20000`
      )
      .all(lastId);
    if (!rows.length) break;
    const stmts = [];
    for (let i = 0; i < rows.length; i += ROWS_PER_STMT) {
      const chunk = rows.slice(i, i + ROWS_PER_STMT).map((r) => {
        const o = { ...r, updated_at: r.updated_at ?? nowIso };
        delete o.rowid;
        return o;
      });
      stmts.push(insertStmt("schemes", cols, chunk, {}));
    }
    await runStmts(stmts);
    lastId = rows.at(-1).rowid;
    prog.schemes_last_rowid = lastId;
    saveProgress(prog);
    done += rows.length;
    const rate = done / ((Date.now() - t0) / 1000);
    console.log(`  schemes: ${done.toLocaleString()}/${total.toLocaleString()} | ${rate.toFixed(0)} rows/s`);
  }
}

async function uploadNav(src, prog) {
  let done = 0;
  const total = src.prepare("SELECT COUNT(*) c FROM nav_daily").get().c;
  const cols = ["code", "nav_date", "nav"];
  let lastId = prog.nav_last_rowid;
  const t0 = Date.now();
  while (true) {
    const rows = src
      .prepare(`SELECT rowid, code, nav_date, nav FROM nav_daily WHERE rowid > ? ORDER BY rowid LIMIT 50000`)
      .all(lastId);
    if (!rows.length) break;
    const stmts = [];
    for (let i = 0; i < rows.length; i += ROWS_PER_STMT) {
      const chunk = rows.slice(i, i + ROWS_PER_STMT).map((r) => ({ code: r.code, nav_date: r.nav_date, nav: r.nav }));
      stmts.push(insertStmt("nav_daily", cols, chunk, { nav: Number }));
    }
    await runStmts(stmts);
    lastId = rows.at(-1).rowid;
    prog.nav_last_rowid = lastId;
    saveProgress(prog);
    done += rows.length;
    const pct = ((done / total) * 100).toFixed(1);
    const rate = done / ((Date.now() - t0) / 1000);
    const eta = Math.round((total - done) / rate / 60);
    console.log(`  nav_daily: ${done.toLocaleString()}/${total.toLocaleString()} (${pct}%) | ${rate.toFixed(0)} rows/s | ETA ${eta}m`);
  }
}

async function main() {
  console.log(`Source: ${srcPath}`);
  const src = new Database(srcPath, { readonly: true });
  const prog = loadProgress();

  console.log("Applying schema ...");
  await pool.query(SCHEMA_SQL);

  if (prog.schemes_last_rowid === 0 || !prog.schemes_done) {
    console.log("Uploading schemes ...");
    await uploadSchemes(src, prog);
    prog.schemes_done = true;
    saveProgress(prog);
  } else {
    console.log("Schemes already done, skipping.");
  }

  console.log("Uploading nav_daily ...");
  await uploadNav(src, prog);
  console.log("DONE.");
  const { rows } = await pool.query("SELECT COUNT(*) AS n FROM nav_daily");
  console.log(`Verify: nav_daily has ${rows[0].n.toLocaleString()} rows`);
  process.exit(0);
}

main().catch((e) => {
  console.error("Upload failed:", e.message);
  process.exit(1);
});
