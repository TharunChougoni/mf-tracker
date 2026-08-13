// GET /api/schemes/[code] - scheme metadata + latest NAV
import { query } from "@/lib/db.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req, { params }) {
  const { code } = await params;
  try {
    const [scheme] = await query(
      `SELECT code, name, isin_growth, isin_div_reinvestment, category, amc, updated_at
       FROM schemes WHERE code = ?`,
      [code]
    );
    if (!scheme) return Response.json({ error: "scheme not found" }, { status: 404 });

    const [latest] = await query(
      `SELECT nav_date, nav FROM nav_daily WHERE code = ? ORDER BY nav_date DESC LIMIT 1`,
      [code]
    );
    const [first] = await query(
      `SELECT nav_date, nav FROM nav_daily WHERE code = ? ORDER BY nav_date ASC LIMIT 1`,
      [code]
    );

    return Response.json({ ...scheme, latest, first });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
