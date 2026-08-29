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

-- Month-end X-ray from AMC SEBI portfolio workbooks. One row per scheme (latest month).
-- Percentages are 0–100 of NAV. Direct/Regular/IDCW of the same fund share the same numbers.
CREATE TABLE IF NOT EXISTS scheme_composition (
  code                    TEXT PRIMARY KEY REFERENCES schemes(code) ON DELETE CASCADE,
  as_of                   TEXT,          -- portfolio date YYYY-MM-DD
  source_url              TEXT,
  equity                  REAL,
  debt                    REAL,
  cash                    REAL,          -- TREPS / repo / net receivables
  commodity               REAL,          -- gold / silver
  other                   REAL,
  equity_large            REAL,
  equity_mid              REAL,
  equity_small            REAL,
  equity_international    REAL,
  equity_unclassified     REAL,          -- domestic equity ISIN not on the AMFI cap list
  debt_sov_aaa            REAL,          -- Sovereign + AAA + A1+
  debt_aa                 REAL,          -- AA+ / AA / AA-
  debt_below_a            REAL,
  debt_unclassified       REAL,
  residual_maturity_days  REAL,
  residual_maturity_range TEXT,          -- e.g. '0-3 months'
  scheme_title            TEXT,          -- title as printed on the AMC sheet
  updated_at              TEXT NOT NULL
);
