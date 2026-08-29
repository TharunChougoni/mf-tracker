// GET /api/schemes/[code]/composition — month-end X-ray from AMC SEBI portfolios.
import { query } from "@/lib/db.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req, { params }) {
  const { code } = await params;
  try {
    const [row] = await query(
      `SELECT c.code, s.name, s.amc, s.category,
              c.as_of, c.source_url,
              c.equity, c.debt, c.cash, c.commodity, c.other,
              c.equity_large, c.equity_mid, c.equity_small,
              c.equity_international, c.equity_unclassified,
              c.debt_sov_aaa, c.debt_aa, c.debt_below_a, c.debt_unclassified,
              c.residual_maturity_days, c.residual_maturity_range,
              c.scheme_title, c.updated_at
       FROM scheme_composition c
       JOIN schemes s ON s.code = c.code
       WHERE c.code = ?`,
      [code],
    );
    if (!row) {
      return Response.json(
        {
          error: "composition not loaded",
          hint: "Month-end AMC portfolios, typically published by the 10th. Run npm run composition:update. PPFAS is wired; other AMCs are best-effort.",
        },
        { status: 404 },
      );
    }
    return Response.json({
      code: row.code,
      name: row.name,
      amc: row.amc,
      category: row.category,
      as_of: row.as_of,
      source_url: row.source_url,
      asset: {
        equity: row.equity,
        debt: row.debt,
        cash: row.cash,
        commodity: row.commodity,
        other: row.other,
      },
      equity: {
        large: row.equity_large,
        mid: row.equity_mid,
        small: row.equity_small,
        international: row.equity_international,
        unclassified: row.equity_unclassified,
      },
      debt: {
        sov_aaa: row.debt_sov_aaa,
        aa: row.debt_aa,
        below_a: row.debt_below_a,
        unclassified: row.debt_unclassified,
        residual_maturity_days: row.residual_maturity_days,
        residual_maturity_range: row.residual_maturity_range,
      },
      scheme_title: row.scheme_title,
      updated_at: row.updated_at,
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 500 });
  }
}
