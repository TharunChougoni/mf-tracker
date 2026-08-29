# MF Tracker

Indian mutual fund NAV data: a free backend that downloads AMFI's daily NAV dump,
stores full history, and serves it as JSON. Built to be shared — the repo is
self-documenting for AI coding agents (see `AGENTS.md`).

## The database (production)

Hosted on **CockroachDB Serverless** (free tier: 10 GiB + 50M RUs/month), region
`ap-south-1` (Mumbai). Cockroach speaks the Postgres wire protocol, so any Postgres
client/tool works.

**What's in it:** ~36.7M NAV rows across ~37.5k funds, full history **2006-04-01 →
today**, refreshed daily at ~22:00 IST by a GitHub Actions cron.

**How to connect** — three users, pick the right one:

| Users | Permissions |
| --- | --- |
| `tharun` (admin) — **never share** | everything, incl. DROP / CREATE USER |
| `writer` | SELECT/INSERT/UPDATE/DELETE on `schemes` + `nav_daily` (no DDL) |
| `readonly` | SELECT only |

Connection string shape (fill in the password you were given):

```
postgresql://<user>:<password>@palm-plover-31888.j77.aws-ap-south-1.cockroachlabs.cloud:26257/defaultdb?sslmode=verify-full
```

`sslmode=verify-full` needs the cluster CA cert once:

```bash
curl --create-dirs -o ~/.postgresql/root.crt 'https://cockroachlabs.cloud/clusters/<CLUSTER_ID>/cert'
```

(Simpler but less strict alternative: swap `verify-full` for `require` — still TLS, skips cert verification.)

**Security notes:**
- The admin password is a full cluster credential. It lives only in `.env` (gitignored) and GitHub repo secrets — never commit it or paste it into shared docs.
- `writer` and `readonly` are scoped to just the two tables; they can't drop, alter, or manage users.
- The REST API (below) is read-only by design and is the recommended way for agents to consume data — no DB credentials needed at all.

## Quick start (local, no accounts needed)

```bash
npm install
npm run dev        # http://localhost:3000 (temporary search/chart UI)
npm run update     # fetch today's NAVs into a local SQLite DB
```

## Full history (for anyone rebuilding locally)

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
| `GET /api/schemes/122639/composition` | month-end allocation X-ray (AMC SEBI portfolio, ~10 day lag) |

## Loading the cloud DB (owner)

One-shot bulk load is a GitHub Actions workflow (`load-cockroach`) that downloads the
dataset, builds CSVs, and runs a server-side `IMPORT` — no local machine needed. Daily
incremental updates are the `update-nav` cron. Both need `DATABASE_URL` and
`CRDB_CERT_URL` repo secrets.

Full details for agents: `AGENTS.md`.
