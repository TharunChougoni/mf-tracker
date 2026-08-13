# MF Tracker

Indian mutual fund NAV data: a free backend that downloads AMFI's daily NAV dump,
stores history, and serves it as JSON. Built to be shared — the repo is self-documenting
for AI coding agents (see `AGENTS.md`).

## Quick start (no accounts needed)

```bash
npm install
npm run dev        # http://localhost:3000
npm run update     # fetch today's NAVs into a local SQLite DB
```

That's it. Data updates daily via GitHub Actions (`.github/workflows/update-nav.yml`).

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/schemes?q=hdfc` | search schemes |
| `GET /api/schemes/119551` | scheme details + latest NAV |
| `GET /api/nav/119551` | full NAV history |
| `GET /api/latest?codes=119551,120716` | latest NAV for many schemes |
| `GET /api/returns/119551?period=1y` | returns (1m/6m/1y/3y/5y/all) |

Backfill history for the schemes you care about (AMFI only has today's data):
`npm run backfill -- 119551 120716`

Fastest full-history setup (37M rows, ~2 min, instead of a multi-hour crawl):
download `funds.db.zst` from [captn3m0/historical-mf-data releases](https://github.com/captn3m0/historical-mf-data/releases),
run `zstd -d funds.db.zst`, then `npm run import:dataset -- funds.db`.

## Production (Supabase)

1. Create a free Supabase project.
2. Set `DATABASE_URL` to its Postgres connection string — locally in `.env`,
   and as a GitHub repo secret for the daily update job.
3. Run `npm run db:init` once (or paste `db/schema.sql` in Supabase's SQL editor).

Full details for agents: `AGENTS.md`.
