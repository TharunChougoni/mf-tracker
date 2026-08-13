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
this pipeline started. For older history use `npm run backfill -- <codes>` — it pulls
the full history from `https://api.mfapi.in/mf/{code}` (free, unofficial, no key) and
upserts it. Be polite: it's rate-limited with a 300ms delay between schemes; do not
run it for all 14k schemes, only the ones you care about.

## Rules (do not break these)

- Never commit `data/*.db` (gitignored). The DB is a build artifact.
- Never put secrets (`DATABASE_URL`, keys) in code or commit `.env`.
- Never write from the client/browser — API routes are server-only (Node runtime).
- Don't add an ORM for new queries; plain SQL via `lib/db.js` keeps this readable.
- NAV data is only published on trading days; a missing weekend day is normal.
