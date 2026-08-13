// GET /api/returns/[code]?period=1m|6m|1y|3y|5y|all - simple performance numbers
// Returns: { code, name, period, days, start_date, end_date, start_nav, end_nav,
//            abs_return_pct, annualized_pct }
import { query } from "@/lib/db.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PERIOD_DAYS = { "1m": 30, "6m": 183, "1y": 365, "3y": 1096, "5y": 1826 };

export async function GET(req, { params }) {
  const { code } = await params;
  const { searchParams } = new URL(req.url);
  const period = searchParams.get("period") || "1y";

  try {
    const [scheme] = await query(`SELECT code, name FROM schemes WHERE code = ?`, [code]);
    if (!scheme) return Response.json({ error: "scheme not found" }, { status: 404 });

    // Latest NAV (end point).
    const [end] = await query(
      `SELECT nav_date, nav FROM nav_daily WHERE code = ? ORDER BY nav_date DESC LIMIT 1`,
      [code]
    );
    if (!end) return Response.json({ error: "no NAV data yet" }, { status: 404 });

    // Start point: first NAV at or after (end_date - period). 'all' = inception.
    let start;
    if (period === "all") {
      [start] = await query(
        `SELECT nav_date, nav FROM nav_daily WHERE code = ? ORDER BY nav_date ASC LIMIT 1`,
        [code]
      );
    } else {
      const days = PERIOD_DAYS[period];
      if (!days) return Response.json({ error: `period must be one of: ${Object.keys(PERIOD_DAYS).join(", ")}, all` }, { status: 400 });
      const cutoff = new Date(end.nav_date + "T00:00:00Z");
      cutoff.setUTCDate(cutoff.getUTCDate() - days);
      const cutoffIso = cutoff.toISOString().slice(0, 10);
      [start] = await query(
        `SELECT nav_date, nav FROM nav_daily WHERE code = ? AND nav_date >= ? ORDER BY nav_date ASC LIMIT 1`,
        [code, cutoffIso]
      );
      if (!start) {
        [start] = await query(
          `SELECT nav_date, nav FROM nav_daily WHERE code = ? ORDER BY nav_date ASC LIMIT 1`,
          [code]
        );
      }
    }

    const days = Math.max(
      1,
      Math.round((new Date(end.nav_date) - new Date(start.nav_date)) / 86400000)
    );
    const abs = (end.nav / start.nav - 1) * 100;
    const annualized = days > 30 ? (Math.pow(end.nav / start.nav, 365.25 / days) - 1) * 100 : null;

    return Response.json({
      code: scheme.code,
      name: scheme.name,
      period,
      days,
      start_date: start.nav_date,
      end_date: end.nav_date,
      start_nav: start.nav,
      end_nav: end.nav,
      abs_return_pct: Number(abs.toFixed(2)),
      annualized_pct: annualized === null ? null : Number(annualized.toFixed(2)),
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
