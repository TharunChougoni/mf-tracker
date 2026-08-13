// Bulk-load nav_daily into CockroachDB via server-side IMPORT from GitHub release CSVs.
// Usage: node --env-file-if-exists=.env scripts/import-cockroach.mjs
// DATABASE_URL must be a postgresql:// CockroachDB URL.
//
// Flow: TRUNCATE nav_daily (the INSERT-path rows are all inside the CSVs),
// IMPORT INTO ... CSV DATA (8 parallel files), poll the job, verify count.
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url?.startsWith("postgresql://") && !url?.startsWith("postgres://")) {
  console.error("Set DATABASE_URL to a CockroachDB postgresql:// URL");
  process.exit(1);
}

const BASE = process.env.IMPORT_BASE || "https://github.com/TharunChougoni/mf-tracker/releases/download/data-v1";
const FILES = Array.from({ length: 8 }, (_, i) => `${BASE}/part_${i}.gz`);

const pool = new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 30000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log("Truncating nav_daily ...");
  await pool.query("TRUNCATE TABLE nav_daily");

  console.log("Starting IMPORT (8 files) ...");
  const urls = FILES.map((f) => `'${f}'`).join(", ");
  const res = await pool.query(
    `IMPORT INTO nav_daily (code, nav_date, nav) CSV DATA (${urls})`
  );
  console.log("IMPORT returned:", JSON.stringify(res.rows[0] ?? res));

  // Poll the import job until it finishes.
  const jobId = res.rows?.[0]?.job_id;
  if (jobId) {
    for (let i = 0; i < 120; i++) {
      const { rows } = await pool.query(
        `SELECT status, fraction_completed, error FROM crdb_internal.jobs WHERE job_id = $1`,
        [jobId]
      );
      const j = rows[0];
      if (!j) break;
      if (i % 10 === 0 || j.status !== "running")
        console.log(`  job ${jobId}: ${j.status} ${(Number(j.fraction_completed) * 100).toFixed(1)}% ${j.error ?? ""}`);
      if (j.status === "succeeded" || j.status === "failed" || j.status === "canceled") {
        if (j.status !== "succeeded") process.exit(1);
        break;
      }
      await sleep(15000);
    }
  }

  const { rows } = await pool.query("SELECT COUNT(*) AS n FROM nav_daily");
  console.log(`VERIFY: nav_daily = ${Number(rows[0].n).toLocaleString()} rows`);
  const { rows: r2 } = await pool.query(
    "SELECT MIN(nav_date) mn, MAX(nav_date) mx, COUNT(DISTINCT code) schemes FROM nav_daily"
  );
  console.log(`range: ${r2[0].mn} -> ${r2[0].mx}, schemes: ${Number(r2[0].schemes).toLocaleString()}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("Import failed:", e.message);
  process.exit(1);
});
