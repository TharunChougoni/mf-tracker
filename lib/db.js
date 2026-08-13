// Unified DB layer with three backends, picked by DATABASE_URL:
//   - (default, no env)        SQLite local file            -> data/mf.db, auto-created + schema applied
//   - postgres://...           Postgres (Supabase)          -> schema via `npm run db:init`
//   - libsql://...             Turso (SQLite in the cloud)  -> schema applied on init
//
// IMPORTANT for agents: write SQL with `?` placeholders only. This module converts
// them to $1, $2 ... for Postgres automatically. Dates are ISO strings (YYYY-MM-DD).
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import pg from "pg";
import { createClient } from "@libsql/client";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA_SQL = readFileSync(path.join(ROOT, "db", "schema.sql"), "utf8");

const url = process.env.DATABASE_URL || "sqlite:data/mf.db";
const isPostgres = url.startsWith("postgres://") || url.startsWith("postgresql://");
const isLibsql = url.startsWith("libsql://");

let sqlite = null;
let pool = null;
let libsql = null;

if (isPostgres) {
  pool = new pg.Pool({ connectionString: url, max: 5 });
} else if (isLibsql) {
  const u = new URL(url);
  const authToken = u.searchParams.get("authToken") || process.env.TURSO_AUTH_TOKEN;
  u.searchParams.delete("authToken");
  libsql = createClient({ url: u.toString().replace(/\/$/, ""), authToken });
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

/** Apply the schema (Postgres/Turso). SQLite applies it automatically at boot. Run via `npm run db:init`. */
export async function initDb() {
  if (isPostgres) {
    await pool.query(SCHEMA_SQL);
    await pool.query("ALTER TABLE schemes ADD COLUMN IF NOT EXISTS backfilled_at TEXT");
  } else if (isLibsql) {
    await libsql.executeMultiple(SCHEMA_SQL);
    try {
      await libsql.execute("ALTER TABLE schemes ADD COLUMN backfilled_at TEXT");
    } catch {
      // already exists
    }
  }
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
  if (isLibsql) {
    const res = await libsql.execute({ sql, args: params });
    return res.rows.map((r) => ({ ...r }));
  }
  return sqlite.prepare(sql).all(...params);
}

/** Run INSERT/UPDATE/DELETE. Returns { changes }. */
export async function run(sql, params = []) {
  if (isPostgres) {
    const res = await pool.query(toPg(sql), params);
    return { changes: res.rowCount ?? 0 };
  }
  if (isLibsql) {
    const res = await libsql.execute({ sql, args: params });
    return { changes: res.rowsAffected ?? 0 };
  }
  const res = sqlite.prepare(sql).run(...params);
  return { changes: res.changes };
}

const LIBSQL_BATCH_LIMIT = 100; // max statements per batch request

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
  } else if (isLibsql) {
    for (let i = 0; i < stmts.length; i += LIBSQL_BATCH_LIMIT) {
      const chunk = stmts.slice(i, i + LIBSQL_BATCH_LIMIT).map((s) => ({ sql: s.sql, args: s.params }));
      await libsql.batch(chunk, "write");
    }
  } else {
    const tx = sqlite.transaction((list) => {
      for (const s of list) sqlite.prepare(s.sql).run(...s.params);
    });
    tx(stmts);
  }
}

export function dbMode() {
  if (isPostgres) return "postgres";
  if (isLibsql) return "turso";
  return "sqlite";
}
