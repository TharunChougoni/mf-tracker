// GET /api/latest?codes=119551,120716 - latest NAV for many schemes in one call
// Returns: [{ code, name, date, nav }]
import { query } from "@/lib/db.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const raw = (searchParams.get("codes") || "").trim();
  const codes = raw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100);
  if (codes.length === 0) {
    return Response.json({ error: "provide ?codes=100121,100122 (AMFI scheme codes)" }, { status: 400 });
  }

  try {
    const placeholders = codes.map(() => "?").join(",");
    const rows = await query(
      `SELECT n.code, s.name, n.nav_date, n.nav
       FROM nav_daily n
       JOIN schemes s ON s.code = n.code
       WHERE n.code IN (${placeholders})
         AND n.nav_date = (SELECT MAX(nav_date) FROM nav_daily WHERE code = n.code)
       ORDER BY n.code`,
      codes
    );
    return Response.json({ date: rows[0]?.nav_date ?? null, results: rows });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
