// GET /api/nav/[code]?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=N - full NAV history for a scheme
// Returns: { code, name, series: [{ date, nav }] } ordered oldest -> newest.
import { query } from "@/lib/db.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req, { params }) {
  const { code } = await params;
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const limit = Math.min(Math.max(Number(searchParams.get("limit") || 100000), 1), 100000);

  try {
    const [scheme] = await query(`SELECT code, name FROM schemes WHERE code = ?`, [code]);
    if (!scheme) return Response.json({ error: "scheme not found" }, { status: 404 });

    const where = ["code = ?"];
    const params = [code];
    if (from) { where.push("nav_date >= ?"); params.push(from); }
    if (to) { where.push("nav_date <= ?"); params.push(to); }
    params.push(limit);

    const rows = await query(
      `SELECT nav_date, nav FROM nav_daily WHERE ${where.join(" AND ")}
       ORDER BY nav_date ASC LIMIT ?`,
      params
    );

    return Response.json({
      code: scheme.code,
      name: scheme.name,
      series: rows.map((r) => ({ date: r.nav_date, nav: r.nav })),
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
