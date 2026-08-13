// GET /api/schemes?q=hdfc   - search schemes by name (or exact code)
// Returns: [{ code, name, amc, category }]
import { query } from "@/lib/db.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  const limit = Math.min(Math.max(Number(searchParams.get("limit") || 20), 1), 100);

  try {
    let rows;
    if (/^\d+$/.test(q)) {
      rows = await query(
        `SELECT code, name, amc, category FROM schemes WHERE code = ? ORDER BY name LIMIT ?`,
        [q, limit]
      );
    } else if (q) {
      rows = await query(
        `SELECT code, name, amc, category FROM schemes WHERE lower(name) LIKE ? ORDER BY name LIMIT ?`,
        [`%${q.toLowerCase()}%`, limit]
      );
    } else {
      rows = await query(
        `SELECT code, name, amc, category FROM schemes ORDER BY name LIMIT ?`,
        [limit]
      );
    }
    return Response.json({ count: rows.length, results: rows });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
