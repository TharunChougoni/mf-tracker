# MF Tracker — Agent Guide

Read this file first. It explains how the database is configured, what data exists,
how it gets there, and how to work with this codebase safely.

## What this repo is

A backend that serves Indian mutual fund NAV data as JSON.

- **Data source**: AMFI publishes every scheme's NAV daily at
  `https://portal.amfiindia.com/spages/NAVAll.txt` (a semicolon-separated text file, ~1.6 MB).
- **Pipeline**: a scheduled job downloads that file, parses it, and upserts it into the DB.
- **API**: Next.js route handlers under `app/api/` that read the DB and return JSON.

The UI (Next.js + Tailwind) is planned but not built. This repo is the data layer +
API that both the UI and analysis scripts will use.

## Database configuration (read this before touching anything DB-related)

**Default (local dev): SQLite.** No `.env` file needed. On first use, `lib/db.js`
auto-creates `data/mf.db` and applies `db/schema.sql` (idempotent - safe on every boot).

**Production: Postgres (Supabase).** Create a Supabase project, get its connection string,
and set it as `DATABASE_URL`:

```
DATABASE_URL=postgres://postgres.xxxx:password@aws-0-ap-south-1.pooler.supabase.com:5432/postgres
```

- Put it in `.env` for local runs, or in **GitHub repo secrets** (name: `DATABASE_URL`)
  for the scheduled update job (`.github/workflows/update-nav.yml`).
- Apply the schema once with `npm run db:init` (or paste `db/schema.sql` into
  Supabase's SQL editor - same thing).

**How code picks the DB**: `lib/db.js` checks `DATABASE_URL`. If it starts with
`postgres://` it uses `pg`; otherwise it uses `better-sqlite3`. Same schema, same queries.

**Query conventions (important for agents writing SQL)**:
- Use `?` placeholders only. `lib/db.js` converts them to `$1, $2 ...` for Postgres automatically.
- Dates are TEXT in ISO format `YYYY-MM-DD` — string comparison equals chronological order.
- NAV values are REAL (rupees).
- Use `query(sql, params)` for SELECT (returns array of row objects) and
  `run(sql, params)` for writes. Batch writes via `transaction([{sql, params}, ...])`.

## Schema

```sql
schemes (
  code                  TEXT PRIMARY KEY,   -- AMFI scheme code, e.g. '119551'
  name                  TEXT NOT NULL,      -- full scheme name
  isin_growth           TEXT,               -- growth option ISIN (may be NULL)
  isin_div_reinvestment TEXT,               -- dividend reinvestment ISIN (may be NULL)
  category              TEXT,               -- e.g. 'Open Ended Schemes(Debt Scheme - Banking and PSU Fund)'
  amc                   TEXT,               -- fund house, e.g. 'Aditya Birla Sun Life Mutual Fund'
  updated_at            TEXT                -- ISO timestamp of last write
)

nav_daily (
  code     TEXT NOT NULL REFERENCES schemes(code),  -- FK to schemes
  nav_date TEXT NOT NULL,   -- ISO date, trading day
  nav      REAL NOT NULL,   -- net asset value in rupees
  PRIMARY KEY (code, nav_date)  -- one NAV per scheme per day
)
```

Notes:
- `nav_daily` accumulates history over time — one row per scheme per trading day.
- `schemes` rows are upserted every update; `nav_daily` rows are upserted on (code, nav_date).
- Data is fetched ~22:00 IST daily, so today's NAV appears in the evening.

## Data flow

```
AMFI NAVAll.txt (daily, ~1.6 MB)
        |
        v
scripts/update-db.mjs   (fetch -> parse with lib/navParse.js -> upsert in a transaction)
        |
        v
     DB (SQLite local / Postgres prod)
        |
        v
app/api/*/route.js      (JSON API read-only)
```

## Commands

| Command              | What it does                                              |
| -------------------- | --------------------------------------------------------- |
| `npm install`        | install dependencies                                      |
| `npm run dev`        | start dev server at http://localhost:3000                 |
| `npm run update`     | fetch AMFI + update the DB (works locally, no env needed) |
| `npm run backfill -- 119551 120716` | pull full history for specific schemes from mfapi.in (free) |
| `npm run backfill -- --file=codes.txt` | same, codes from a file (one per line, `#` comments) |
| `npm run backfill -- --all` | one-time crawl: full history for ALL schemes not yet done (resumable, ~3-4h) |
| `BACKFILL_LIMIT=50 npm run backfill -- --all` | test-run: only process N schemes |
| `npm run import:dataset -- funds.db` | FAST path: import the full-history archive (37M rows in ~2 min, see below) |
| `npm run db:init`    | apply schema to Postgres (SQLite does it automatically)   |
| `npm run build`      | production build                                          |
| `npm run typecheck`  | TypeScript check                                          |

## API reference

All endpoints return JSON. Server-side only (Node runtime).

| Endpoint | Params | Returns |
| -------- | ------ | ------- |
| `GET /api/schemes` | `q` (name search), `limit` | `{ count, results: [{code, name, amc, category}] }` |
| `GET /api/schemes/{code}` | — | scheme metadata + `latest` + `first` NAV |
| `GET /api/nav/{code}` | `from`, `to`, `limit` (ISO dates) | `{ code, name, series: [{date, nav}] }` oldest→newest |
| `GET /api/latest` | `codes` (comma list, max 100) | `{ date, results: [{code, name, nav_date, nav}] }` |
| `GET /api/returns/{code}` | `period`: `1m, 6m, 1y, 3y, 5y, all` | absolute + annualized return % |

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

**Refresh data manually**: `npm run update` (local SQLite) or run the
`update-nav` workflow from the Actions tab (production DB).

**Backfill history for a scheme**: NAV history lives in `nav_daily` only from the day
this pipeline started. Use `npm run backfill -- <codes>` (or `-- --file=codes.txt`) to pull
full history from `https://api.mfapi.in/mf/{code}` (free, unofficial, no key). For a full
one-time crawl of every scheme use `npm run backfill -- --all` — it is resumable
(`schemes.backfilled_at` marks done codes; re-running continues where it left off) and
paced at ~2 req/s so it takes ~3-4 hours for all ~14k schemes (~25-40M NAV rows,
1.5-2.5 GB). Do not run multiple backfill processes at once.

**FAST PATH - import the pre-built dataset** (do this instead of a full crawl):
the community archive `captn3m0/historical-mf-data` publishes a complete SQLite dump
(`funds.db.zst`, ~360 MB, daily releases). It holds ~37M NAV rows for 38k schemes back
to 2006, dates already ISO:

1. Download: pick the latest release asset from
   `https://github.com/captn3m0/historical-mf-data/releases`
2. Decompress: `zstd -d funds.db.zst` (needs the `zstd` tool)
3. Import: `npm run import:dataset -- funds.db` (~2 minutes for 37M rows)
4. Catch gaps: `npm run backfill -- --all` (fast now - only new NFOs the dataset lacks)

This is the recommended setup path for anyone cloning the repo. The dataset is MIT
licensed; it includes closed/dead schemes, which is fine - `nav_daily` keeps everything.

**Sizing note**: a fully backfilled DB (all schemes, all history) is ~3 GB. It does NOT
fit in Supabase's free 500 MB tier. The free cloud home that fits it is **Turso**
(SQLite-compatible, 5 GB free storage / 500M reads per month):

1. Install CLI: `curl -sSfL https://get.turso.tech/install.sh | sh` (or AUR `turso-cli-bin`).
2. `turso auth login` then `turso db create mf-tracker --location aws-ap-south-1` (Mumbai).
3. Import the local DB: `sqlite3 data/mf.db .dump | turso db shell mf-tracker` (one-time, ~30-60 min for 3 GB).
4. Token: `turso db tokens create mf-tracker`.
5. App config: `DATABASE_URL=libsql://mf-tracker-YOURUSER.aws-ap-south-1.turso.io` + `TURSO_AUTH_TOKEN=...`
   in `.env` locally and in GitHub Actions secrets for the daily update.
6. `npm run db:init` applies the schema (Turso auto-migrates missing columns).

`lib/db.js` supports all three backends with identical SQL; `?` placeholders are
converted automatically. Turso writes are batched (max 100 statements per request),
so the daily update works unchanged. Do NOT commit the token - it's a full-access
database credential.

Don't commit the DB file to git — publish it as a GitHub Release asset instead if
others need it.

## Rules (do not break these)

- Never commit `data/*.db` (gitignored). The DB is a build artifact.
- Never put secrets (`DATABASE_URL`, keys) in code or commit `.env`.
- Never write from the client/browser — API routes are server-only (Node runtime).
- Don't add an ORM for new queries; plain SQL via `lib/db.js` keeps this readable.
- NAV data is only published on trading days; a missing weekend day is normal.
