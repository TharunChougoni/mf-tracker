// Apply schema.sql to a Postgres database (used once when pointing at Supabase).
// SQLite is unnecessary: lib/db.js applies the schema automatically at boot.
// Usage:  npm run db:init
import { initDb } from "../lib/db.js";

initDb()
  .then(() => console.log("Schema applied. DB is ready."))
  .catch((e) => {
    console.error("db:init failed:", e.message);
    process.exit(1);
  });
