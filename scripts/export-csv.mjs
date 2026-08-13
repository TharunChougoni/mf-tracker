// Stream the local SQLite nav_daily table to a CSV file (for CockroachDB IMPORT).
// Usage: node scripts/export-csv.mjs [data/mf.db] [out.csv]
// Format: code,nav_date,nav  (plain CSV, no quoting needed; matches schema TEXT,TEXT,REAL)
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const srcPath = path.resolve(process.argv[2] || "data/mf.db");
const outPath = path.resolve(process.argv[3] || "data/export/nav_daily.csv");
mkdirSync(path.dirname(outPath), { recursive: true });
const src = new Database(srcPath, { readonly: true });

const total = src.prepare("SELECT COUNT(*) c FROM nav_daily").get().c;
console.log(`Exporting ${total.toLocaleString()} rows -> ${outPath}`);

const out = createWriteStream(outPath);
let done = 0;
const t0 = Date.now();

const stmt = src.prepare("SELECT code, nav_date, nav FROM nav_daily");
// Iterate in batches to keep memory flat; better-sqlite3 .iterate is fast.
const it = stmt.iterate();
let buf = "";
let row;
function pump() {
  while ((row = it.next()) && !row.done) {
    const r = row.value;
    buf += `${r.code},${r.nav_date},${r.nav}\n`;
    done++;
    if (buf.length > 4 * 1024 * 1024) {
      if (!out.write(buf)) {
        out.once("drain", pump);
        buf = "";
        return;
      }
      buf = "";
    }
    if (done % 5_000_000 === 0) {
      const rate = done / ((Date.now() - t0) / 1000);
      const eta = Math.round((total - done) / rate / 60);
      console.log(`  ${done.toLocaleString()}/${total.toLocaleString()} | ${rate.toFixed(0)} rows/s | ETA ${eta}m`);
    }
  }
  if (buf) out.write(buf);
  out.end(() => {
    const s = (Date.now() - t0) / 1000;
    console.log(`Done: ${done.toLocaleString()} rows in ${s.toFixed(0)}s (${(done / s).toFixed(0)} rows/s)`);
    process.exit(0);
  });
}
pump();
