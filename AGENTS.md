# MF Tracker — Agent Guide

Read this file first. It explains how the database is configured, what data exists,
how it gets there, and how to work with this codebase safely.

## What this repo is

A backend that serves Indian mutual fund NAV data as JSON.

- **Data source**: AMFI publishes every scheme's NAV daily at
  `https://portal.amfiindia.com/spages/NAVAll.txt` (a semicolon-separated text file, ~1.6 MB).
  Legacy fallback URL: `https://www.amfiindia.com/spages/NAVAll.txt`.
- **Pipeline**: a scheduled job downloads that file, parses it, and upserts it into the DB.
- **API**: Next.js route handlers under `app/api/` that read the DB and return JSON.
- **Full history** is imported once from a community archive (see "FAST PATH" below), not
  crawled — AMFI's file only carries today's NAVs.

The UI is a temporary search/chart page (`app/page.jsx`); the real frontend is a separate
project. This repo is the data layer + API that both the UI and analysis scripts use.

## Database configuration (read this before touching anything DB-related)

**Default (local dev): SQLite.** No `.env` file needed. On first use, `lib/db.js`
auto-creates `data/mf.db` and applies `db/schema.sql` (idempotent — safe on every boot).

**Production: CockroachDB Serverless** (free tier: 10 GiB storage + 50M RUs/month).
Cockroach speaks the Postgres wire protocol, so it uses the same `postgresql://` URL shape
and the same `pg` driver:

```
DATABASE_URL=postgresql://tharun:PASSWORD@palm-plover-XXX.j77.aws-ap-south-1.cockroachlabs.cloud:26257/defaultdb?sslmode=verify-full
```

- `sslmode=verify-full` requires the cluster CA cert at `~/.postgresql/root.crt`:
  `curl --create-dirs -o ~/.postgresql/root.crt 'https://cockroachlabs.cloud/clusters/<CLUSTER_ID>/cert'`
  (the exact command is in Cockroach Cloud → Connect → "Download CA Cert").
- Put `DATABASE_URL` in `.env` for local runs, and in **GitHub repo secrets** (name
  `DATABASE_URL`) for the scheduled update job. The job also needs a `CRDB_CERT_URL` secret
  (the cert URL above) so the runner can fetch the CA cert — see `update-nav.yml`.
- Apply the schema once with `npm run db:init`.

**Access control (production)**: three SQL users on the CockroachDB cluster —
`tharun` (admin: full control, owner + cron only, never shared), `writer`
(SELECT/INSERT/UPDATE/DELETE on `schemes` + `nav_daily`, no DDL), and `readonly`
(SELECT only). Friends get `writer` or `readonly`, never admin. The REST API is
read-only by design and is the recommended way for agents to read data without any DB
credential.

**How code picks the DB**: `lib/db.js` checks `DATABASE_URL`. If it starts with
`postgres://` or `postgresql://` it uses `pg` (Postgres AND CockroachDB); otherwise it uses
`better-sqlite3` (local). Same schema, same queries.

**Query conventions (important for agents writing SQL)**:
- Use `?` placeholders only. `lib/db.js` converts them to `$1, $2 ...` for Postgres automatically.
- Dates are TEXT in ISO format `YYYY-MM-DD` — string comparison equals chronological order.
- NAV values are REAL (rupees).
- Use `query(sql, params)` for SELECT (returns array of row objects) and
  `run(sql, params)` for writes. Batch writes via `transaction([{sql, params}, ...])`.
- Parameterized `LIMIT ?` / `LIKE ?` / `IN (?, ?)` all work on both backends.

## Schema

```sql
schemes (
  code                  TEXT PRIMARY KEY,   -- AMFI scheme code, e.g. '119551'
  name                  TEXT NOT NULL,      -- full scheme name
  isin_growth           TEXT,               -- growth option ISIN (may be NULL)
  isin_div_reinvestment TEXT,               -- dividend reinvestment ISIN (may be NULL)
  category              TEXT,               -- e.g. 'Open Ended Schemes(Debt Scheme - Banking and PSU Fund)'
  amc                   TEXT,               -- fund house, e.g. 'Aditya Birla Sun Life Mutual Fund'
  updated_at            TEXT,               -- ISO timestamp of last write
  backfilled_at         TEXT                -- ISO timestamp when full history was pulled (legacy)
)

nav_daily (
  code     TEXT NOT NULL REFERENCES schemes(code),  -- FK to schemes
  nav_date TEXT NOT NULL,   -- ISO date, trading day
  nav      REAL NOT NULL,   -- net asset value in rupees
  PRIMARY KEY (code, nav_date)  -- one NAV per scheme per day
)
```

Indexes: `idx_nav_daily_date (nav_date)`, `idx_schemes_amc (amc)`, `idx_schemes_category (category)`.

Notes:
- `nav_daily` holds full history — one row per scheme per trading day (~37M rows, ~3 GB).
- `schemes` rows are upserted every update; `nav_daily` rows are upserted on (code, nav_date).
- Data is fetched ~22:00 IST daily, so today's NAV appears in the evening.
- CockroachDB charges RUs per statement (not per row); the API queries are cheap, and the
  daily upsert is ~14k rows → well within the free 50M RUs/month.

## Data flow

```
AMFI NAVAll.txt (daily, ~1.6 MB)
        |
        v
scripts/update-db.mjs   (fetch -> parse with lib/navParse.js -> upsert, chunked 500/txn)
        |
        v
     DB (SQLite local / CockroachDB prod)
        |
        v
app/api/*/route.js      (JSON API read-only)
```

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | install dependencies |
| `npm run dev` | dev server at http://localhost:3000 |
| `npm run update` | fetch AMFI + upsert into the DB (uses `DATABASE_URL`) |
| `npm run composition:update` | fetch latest AMC SEBI portfolios (PPFAS by default) and upsert X-ray |
| `npm run db:init` | apply schema to Postgres/Cockroach (SQLite auto-applies) |
| `npm run import:dataset -- funds.db` | FAST path: import the full-history archive (~37M rows in ~2 min) into local SQLite |
| `npm run upload:cockroach -- [data/mf.db]` | stream local SQLite → Cockroach via INSERT (resumable, ~2-4h) |
| `npm run export:csv -- [data/mf.db] [out.csv]` | stream nav_daily → CSV (for IMPORT) |
| `npm run import:cockroach` | bulk-load Cockroach via server-side IMPORT from hosted CSVs |
| `npm run backfill -- <codes>` | pull history for specific schemes from mfapi.in (free, unofficial) |
| `npm run build` | production build |
| `npm run typecheck` | TypeScript check |

## API reference

All endpoints return JSON. Server-side only (Node runtime).

| Endpoint | Params | Returns |
| --- | --- | --- |
| `GET /api/schemes` | `q` (name search), `limit` | `{ count, results: [{code, name, amc, category}] }` |
| `GET /api/schemes/{code}` | — | scheme metadata + `latest` + `first` NAV |
| `GET /api/nav/{code}` | `from`, `to`, `limit` (ISO dates) | `{ code, name, series: [{date, nav}] }` oldest→newest |
| `GET /api/latest` | `codes` (comma list, max 100) | `{ date, results: [{code, name, nav_date, nav}] }` |
| `GET /api/returns/{code}` | `period`: `1m, 6m, 1y, 3y, 5y, all` | absolute + annualized return % |
| `GET /api/schemes/{code}/composition` | — | month-end X-ray (equity/debt/cash, cap buckets, credit, maturity) |

Example: `GET /api/returns/119551?period=1y`
```json
{ "code": "119551", "name": "...", "period": "1y", "days": 365,
  "start_date": "2025-08-11", "end_date": "2026-08-11",
  "start_nav": 100.5, "end_nav": 115.2,
  "abs_return_pct": 14.63, "annualized_pct": 14.63 }
```

## Common tasks

**Add a new endpoint**: copy any file under `app/api/<name>/route.js`, change the SQL,
return JSON. Use `?` placeholders, dates as ISO strings.

**Change the update schedule**: edit the `cron:` line in
`.github/workflows/update-nav.yml` (UTC; 16:30 UTC = 22:00 IST).

**Refresh data manually**: `npm run update` (uses `.env`) or run the
`update-nav` workflow from the Actions tab (production DB).

**FAST PATH — import the pre-built dataset** (do this instead of a full crawl):
the community archive `captn3m0/historical-mf-data` publishes a complete SQLite dump
(`funds.db.zst`, ~360 MB, daily releases). It holds ~37M NAV rows for 38k schemes back
to 2006, dates already ISO:

1. Download: pick the latest release asset from
   `https://github.com/captn3m0/historical-mf-data/releases`
2. Decompress: `zstd -d funds.db.zst` (needs the `zstd` tool)
3. Import: `npm run import:dataset -- funds.db` (~2 minutes for 37M rows)

This is the recommended setup path for anyone cloning the repo. The dataset is MIT
licensed; it includes closed/dead schemes, which is fine — `nav_daily` keeps everything.

**Loading the full history into CockroachDB** — two options:

1. **Streaming INSERT** (simplest, no external hosting): `npm run upload:cockroach`.
   Reads the local SQLite row by row and batch-INSERTs (`ON CONFLICT DO NOTHING`, 400
   rows/stmt). Resumable via `data/upload-cockroach-progress.json`; kill and re-run to
   continue. ~2-4h for 37M rows at ~3-5k rows/s (Cockroach single-region write throughput).
2. **Server-side IMPORT** (faster, needs the CSVs at a public URL): `npm run export:csv`
   to dump `nav_daily` to CSV, split + gzip it, host the parts somewhere Cockroach can GET
   (e.g. a GitHub release), then `npm run import:cockroach` with `IMPORT_BASE=<url>`.
   IMPORT runs inside the cluster (~10-20 min for 37M rows). Uses `TRUNCATE` first, so run
   it on an empty target.

**Sizing note**: a fully backfilled DB (all schemes, all history) is ~3 GB logical. It does
NOT fit in Supabase's free 500 MB tier, and Turso's free tier caps monthly writes at 10M
rows (too small for a 37M-row load). **CockroachDB Serverless** fits it: 10 GiB storage +
50M RUs/month. (Storage is billed on 3x replication, so ~3 GB logical ≈ ~9 GB — still
under the cap, but watch the console's storage meter after a full load.)

Don't commit the DB file to git — the whole `data/` dir is gitignored.

## Rules (do not break these)

- Never commit `data/*.db` (gitignored). The DB is a build artifact.
- Never put secrets (`DATABASE_URL`, keys) in code or commit `.env`.
- Never write from the client/browser — API routes are server-only (Node runtime).
- Don't add an ORM for new queries; plain SQL via `lib/db.js` keeps this readable.
- NAV data is only published on trading days; a missing weekend day is normal.
