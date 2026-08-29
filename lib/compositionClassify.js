// Roll SEBI holdings + AMFI cap list into the X-ray buckets the API serves.

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function isCommodity(name, section) {
  const t = `${name} ${section}`.toLowerCase();
  return /gold|silver|commodity/.test(t);
}

function creditBucket(h) {
  const blob = `${h.rating || ""} ${h.name || ""} ${h.section || ""}`.toUpperCase();
  if (h.section === "debt_sov") return "sov_aaa";
  if (/SOVEREIGN|G-SEC|GSEC|SDL|T-BILL|TBILL|TREASURY BILL|GOVERNMENT SECUR/.test(blob)) return "sov_aaa";
  if (/\bA1\+?\b/.test(blob)) return "sov_aaa"; // highest short-term ≈ AAA
  if (/\bAAA\b/.test(blob)) return "sov_aaa";
  if (/\bAA[+-]?\b/.test(blob)) return "aa";
  if (/\bA[+-]?\b|\bBBB|\bBB[+-]?|\bB[+-]?\b|\bC\b|\bD\b|UNRATED/.test(blob)) return "below_a";
  if (h.section === "debt" || h.section === "debt_mm") return "unclassified";
  return null;
}

function maturityRange(days) {
  if (days == null || !Number.isFinite(days)) return null;
  if (days < 90) return "0-3 months";
  if (days < 180) return "3-6 months";
  if (days < 365) return "6-12 months";
  if (days < 365 * 3) return "1-3 years";
  if (days < 365 * 5) return "3-5 years";
  return "5+ years";
}

/**
 * @param {{ holdings: Array<{name:string,isin:string|null,rating:string,pct:number,section:string}>, avg_maturity_days?: number|null, macaulay_years?: number|null, title: string, as_of: string|null }} parsed
 * @param {Map<string, 'large'|'mid'|'small'>} caps
 */
export function classifyParsed(parsed, caps) {
  const asset = { equity: 0, debt: 0, cash: 0, commodity: 0, other: 0 };
  const equity = { large: 0, mid: 0, small: 0, international: 0, unclassified: 0 };
  const debt = { sov_aaa: 0, aa: 0, below_a: 0, unclassified: 0 };

  for (const h of parsed.holdings) {
    const pct = h.pct || 0;
    if (isCommodity(h.name, h.section)) {
      asset.commodity += pct;
      continue;
    }
    if (h.section === "equity_foreign") {
      asset.equity += pct;
      equity.international += pct;
      continue;
    }
    if (h.section === "equity") {
      asset.equity += pct;
      const cap = h.isin ? caps.get(h.isin) : null;
      if (cap) equity[cap] += pct;
      else equity.unclassified += pct;
      continue;
    }
    if (h.section === "cash") {
      asset.cash += pct;
      continue;
    }
    if (h.section === "debt" || h.section === "debt_mm" || h.section === "debt_sov") {
      asset.debt += pct;
      const b = creditBucket(h);
      if (b && b in debt) debt[b] += pct;
      else debt.unclassified += pct;
      continue;
    }
    asset.other += pct;
  }

  const days = parsed.avg_maturity_days ?? (parsed.macaulay_years != null ? parsed.macaulay_years * 365 : null);

  const r = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round2(v)]));

  return {
    as_of: parsed.as_of,
    scheme_title: parsed.title,
    asset: r(asset),
    equity: r(equity),
    debt: {
      ...r(debt),
      residual_maturity_days: days != null ? round2(days) : null,
      residual_maturity_range: maturityRange(days),
    },
  };
}

export function normName(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(an|open|ended|scheme|direct|regular|plan|growth|idcw|dividend|reinvestment|payout|option|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Match a portfolio title to one or more AMFI scheme rows. */
export function matchSchemes(title, schemes) {
  const t = normName(title);
  if (!t || t.length < 8) return [];
  const scored = [];
  for (const s of schemes) {
    const n = normName(s.name);
    if (!n) continue;
    if (n === t || n.startsWith(t) || t.startsWith(n)) {
      scored.push({ s, score: Math.min(n.length, t.length) + 50 });
      continue;
    }
    if (n.includes(t) || t.includes(n)) {
      scored.push({ s, score: Math.min(n.length, t.length) });
    }
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0].score;
  // keep ties (Direct + Regular + IDCW of the same fund)
  return scored.filter((x) => x.score >= best - 5).map((x) => x.s);
}
