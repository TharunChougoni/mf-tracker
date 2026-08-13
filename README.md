# MF Tracker

Indian mutual fund NAV data: a free backend that downloads AMFI's daily NAV dump,
stores full history, and serves it as JSON. Built to be shared — the repo is
self-documenting for AI coding agents (see `AGENTS.md`).

## Quick start (no accounts needed)

```bash
npm install
npm run dev        # http://localhost:3000 (temporary search/chart UI)
npm run update     # fetch today's NAVs into a local SQLite DB
```

Data updates daily via GitHub Actions (`.github/workflows/update-nav.yml`).

## Full history (recommended)

AMFI's daily file only has today's NAVs. For complete history, import the community
archive once:

```bash
# download funds.db.zst from: https://github.com/captn3m0/historical-mf-data/releases
zstd -d funds.db.zst
npm run import:dataset -- funds.db    # ~37M rows in ~2 min
```

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/schemes?q=hdfc` | search schemes |
| `GET /api/schemes/119551` | scheme details + latest NAV |
| `GET /api/nav/119551` | full NAV history |
| `GET /api/latest?codes=119551,120716` | latest NAV for many schemes |
| `GET /api/returns/119551?period=1y` | returns (1m/6m/1y/3y/5y/all) |

## Production (CockroachDB Serverless — free tier fits the full dataset)

1. Create a free cluster at cockroachlabs.cloud (10 GiB + 50M RUs/month free).
2. Copy the connection string (Connect → General connection string) and set it as
   `DATABASE_URL`. Download the CA cert to `~/.postgresql/root.crt` (for `sslmode=verify-full`).
3. `npm run db:init` (applies schema)
4. Load history: `npm run upload:cockroach` (streaming INSERT, ~2-4h, resumable).
5. Add `DATABASE_URL` and `CRDB_CERT_URL` as GitHub repo secrets so the daily cron updates
   the cloud DB.

Full details for agents: `AGENTS.md`.
