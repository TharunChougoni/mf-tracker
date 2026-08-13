-- MF Tracker schema. Idempotent: safe to run on every boot (SQLite) or once via `npm run db:init` (Postgres).
-- Dates are stored as TEXT in ISO format (YYYY-MM-DD) so string comparison == chronological order.

CREATE TABLE IF NOT EXISTS schemes (
  code                  TEXT PRIMARY KEY,          -- AMFI scheme code (e.g. '119551')
  name                  TEXT NOT NULL,             -- full scheme name, e.g. 'Aditya Birla Sun Life Banking & PSU Debt Fund - DIRECT - IDCW'
  isin_growth           TEXT,                      -- ISIN for the growth option (may be '-')
  isin_div_reinvestment TEXT,                      -- ISIN for the dividend reinvestment option (may be '-')
  category              TEXT,                      -- bucket from NAVAll.txt, e.g. 'Open Ended Schemes(Debt Scheme - Banking and PSU Fund)'
  amc                   TEXT,                      -- asset management company, e.g. 'Aditya Birla Sun Life Mutual Fund'
  updated_at            TEXT NOT NULL,             -- ISO timestamp of last write (set in code, not by DB)
  backfilled_at         TEXT                       -- ISO timestamp when full history was pulled from mfapi.in (NULL = not yet)
);

CREATE TABLE IF NOT EXISTS nav_daily (
  code     TEXT NOT NULL REFERENCES schemes(code) ON DELETE CASCADE,
  nav_date TEXT NOT NULL,                          -- ISO date YYYY-MM-DD (trading day)
  nav      REAL NOT NULL,                          -- net asset value in rupees
  PRIMARY KEY (code, nav_date)
);

CREATE INDEX IF NOT EXISTS idx_nav_daily_date ON nav_daily(nav_date);
CREATE INDEX IF NOT EXISTS idx_schemes_amc     ON schemes(amc);
CREATE INDEX IF NOT EXISTS idx_schemes_category ON schemes(category);
