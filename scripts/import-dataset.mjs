// Import the full-history dataset from captn3m0/historical-mf-data into the local DB.
// This is the fast path: ~37M NAV rows in minutes, vs a multi-hour mfapi.in crawl.
//
// Usage:  npm run import:dataset -- <path-to-funds.db>
//
// Source schema (stable, AMFI raw format):
//   schemes (scheme_code, scheme_name)
//   nav     (scheme_code, date, nav)   -- date is ISO YYYY-MM-DD, nav is REAL
//   securities (isin, type, scheme_code) -- optional, not imported (daily updater refreshes ISINs)
//
// After import, schemes with history get backfilled_at set, so
// `npm run backfill -- --all` only fetches schemes the dataset missed (new NFOs).
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { query, run } from "../lib/db.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const srcPath = path.resolve(process.argv[2] || "");
if (!existsSync(srcPath)) {
  console.error("Usage: npm run import:dataset -- <path-to-funds.db>");
  process.exit(1);
}
console.log(`Source: ${srcPath} (${(statSync(srcPath).size / 1e9).toFixed(2)} GB)`);

const src = new Database(srcPath, { readonly: true });

function expectSchema(db, table, required) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const r of required) if (!cols.includes(r)) throw new Error(`source table ${table} missing column ${r}`);
  return cols;
}

async function main() {
  expectSchema(src, "schemes", ["scheme_code", "scheme_name"]);
  expectSchema(src, "nav", ["scheme_code", "date", "nav"]);

  const srcSchemes = src.prepare("SELECT COUNT(*) c FROM schemes").get().c;
  const srcNav = src.prepare("SELECT COUNT(*) c FROM nav").get().c;
  console.log(`source: ${srcSchemes.toLocaleString()} schemes, ${srcNav.toLocaleString()} NAV rows`);
  const range = src.prepare("SELECT MIN(date) a, MAX(date) b FROM nav").get();
  console.log(`source date range: ${range.a} -> ${range.b}`);

  const url = process.env.DATABASE_URL || "sqlite:data/mf.db";
  if (!url.startsWith("sqlite:")) throw new Error("import:dataset supports SQLite targets only (drop DATABASE_URL or set sqlite:...)");
  const file = url.replace(/^sqlite:/, "");
  const abs = path.isAbsolute(file) ? file : path.join(ROOT, file);

  // 1) Scheme metadata: upsert names for all source schemes (keeps our codes' names fresh too).
  console.log("Step 1/3: scheme metadata ...");
  {
    const nowIso = new Date().toISOString();
    const dest = new Database(abs);
    dest.pragma("journal_mode = WAL");
    dest.pragma("synchronous = OFF");
    dest.exec(`ATTACH DATABASE '${srcPath.replace(/'/g, "''")}' AS src`);
    const ins = dest.prepare(
      `INSERT INTO schemes (code, name, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (code) DO UPDATE SET name = COALESCE(NULLIF(schemes.name, ''), excluded.name), updated_at = excluded.updated_at`
    );
    const rows = src.prepare("SELECT scheme_code, scheme_name FROM schemes").all();
    dest.transaction(() => { for (const r of rows) ins.run(String(r.scheme_code), r.scheme_name, nowIso); })();
    dest.close();
    console.log(`  upserted ${rows.length.toLocaleString()} scheme names`);
  }

  // 2) NAV history: pure-SQL bulk insert, secondary index dropped first for speed.
  console.log("Step 2/3: NAV history bulk insert ...");
  {
    const dest = new Database(abs);
    dest.pragma("journal_mode = WAL");
    dest.pragma("synchronous = OFF");
    dest.pragma("cache_size = -400000"); // 400 MB page cache
    dest.exec("DROP INDEX IF EXISTS idx_nav_daily_date");
    dest.exec(`ATTACH DATABASE '${srcPath.replace(/'/g, "''")}' AS src`);
    const t0 = Date.now();
    const info = dest.prepare(
      `INSERT OR IGNORE INTO nav_daily (code, nav_date, nav)
       SELECT CAST(scheme_code AS TEXT), date, nav FROM src.nav WHERE nav > 0`
    ).run();
    dest.exec("DETACH DATABASE src");
    const t1 = Date.now();
    console.log(`  inserted ${info.changes.toLocaleString()} rows in ${((t1 - t0) / 1000).toFixed(1)}s`);
    console.log("  rebuilding nav_date index ...");
    dest.exec("CREATE INDEX idx_nav_daily_date ON nav_daily(nav_date)");
    dest.close();
  }

  // 3) Mark imported schemes backfilled so --all only fetches gaps.
  console.log("Step 3/3: marking backfilled_at ...");
  {
    const nowIso = new Date().toISOString();
    const res = await run(
      `UPDATE schemes SET backfilled_at = ? WHERE backfilled_at IS NULL
       AND EXISTS (SELECT 1 FROM nav_daily n WHERE n.code = schemes.code)`,
      [nowIso]
    );
    console.log(`  marked ${res.changes.toLocaleString()} schemes`);
  }

  const [t] = await query("SELECT COUNT(*) c FROM nav_daily");
  const [d] = await query("SELECT COUNT(DISTINCT code) c FROM nav_daily");
  const [r] = await query("SELECT MIN(nav_date) a, MAX(nav_date) b FROM nav_daily");
  console.log(`DONE. nav_daily: ${t.c.toLocaleString()} rows, ${d.c.toLocaleString()} schemes, ${r.a} -> ${r.b}`);
  console.log("Next: npm run backfill -- --all  (fast now - only fetches what the dataset missed)");
}

main().catch((e) => {
  console.error("Import failed:", e.message);
  process.exit(1);
});
