// Unified DB layer: SQLite locally (dev), Postgres in production (Supabase).
// Pick with DATABASE_URL. Default: sqlite:data/mf.db (auto-created + schema applied on first use).
//
// IMPORTANT for agents: write SQL with `?` placeholders only. lib/db.js converts
// them to $1, $2 ... for Postgres automatically. Dates are ISO strings (YYYY-MM-DD).
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import pg from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_SQL = readFileSync(path.join(ROOT, "db", "schema.sql"), "utf8");

const url = process.env.DATABASE_URL || "sqlite:data/mf.db";
const isPostgres = url.startsWith("postgres://") || url.startsWith("postgresql://");

let sqlite = null;
let pool = null;

if (isPostgres) {
  pool = new pg.Pool({ connectionString: url, max: 5 });
} else {
  const file = url.replace(/^sqlite:/, "");
  const abs = path.isAbsolute(file) ? file : path.join(ROOT, file);
  mkdirSync(path.dirname(abs), { recursive: true });
  sqlite = new Database(abs);
  sqlite.pragma("journal_mode = WAL");
  // Idempotent schema: safe on every boot.
  sqlite.exec(SCHEMA_SQL);
  // Migration: add backfilled_at to DBs created before the column existed.
  const cols = sqlite.prepare("PRAGMA table_info(schemes)").all();
  if (!cols.some((c) => c.name === "backfilled_at")) {
    sqlite.exec("ALTER TABLE schemes ADD COLUMN backfilled_at TEXT");
  }
}

/** Apply the schema to Postgres (SQLite applies it automatically at boot). Run via `npm run db:init`. */
export async function initDb() {
  if (!isPostgres) return;
  await pool.query(SCHEMA_SQL);
  await pool.query("ALTER TABLE schemes ADD COLUMN IF NOT EXISTS backfilled_at TEXT");
}

/** Convert `?` placeholders to $1, $2 ... for Postgres. */
function toPg(sql) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

/** Run a SELECT-ish query. Returns an array of row objects. */
export async function query(sql, params = []) {
  if (isPostgres) {
    const { rows } = await pool.query(toPg(sql), params);
    return rows;
  }
  return sqlite.prepare(sql).all(...params);
}

/** Run INSERT/UPDATE/DELETE. Returns { changes } (rowCount on Postgres). */
export async function run(sql, params = []) {
  if (isPostgres) {
    const res = await pool.query(toPg(sql), params);
    return { changes: res.rowCount ?? 0 };
  }
  const res = sqlite.prepare(sql).run(...params);
  return { changes: res.changes };
}

/** Run many statements inside one transaction. Each item: { sql, params }. */
export async function transaction(stmts) {
  if (isPostgres) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const s of stmts) await client.query(toPg(s.sql), s.params);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  } else {
    const tx = sqlite.transaction((list) => {
      for (const s of list) sqlite.prepare(s.sql).run(...s.params);
    });
    tx(stmts);
  }
}

export function dbMode() {
  return isPostgres ? "postgres" : "sqlite";
}
