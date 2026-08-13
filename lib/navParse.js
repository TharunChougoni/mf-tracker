// Parser for AMFI's daily NAV dump (NAVAll.txt).
// Format: semicolon-separated text. Structure:
//   - header line: Scheme Code;ISIN ...;ISIN ...;Scheme Name;Net Asset Value;Date
//   - section lines (no ';'): scheme category  -> e.g. "Open Ended Schemes(Debt Scheme - Banking and PSU Fund)"
//   - AMC lines (no ';'): fund house           -> e.g. "Aditya Birla Sun Life Mutual Fund"
//   - data rows: code;isin1;isin2;name;nav;date
// The file contains ONLY today's NAV per scheme. Historical data comes from
// api.mfapi.in (see /api/nav/[code]) or from daily accumulation of this file.

const MONTHS = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/** Parse '11-Aug-2026' -> '2026-08-11' (ISO). Returns null if unparseable. */
export function amfiDateToIso(str) {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(str).trim());
  if (!m) return null;
  const [, d, mon, y] = m;
  if (!(mon in MONTHS)) return null;
  return `${y}-${String(MONTHS[mon] + 1).padStart(2, "0")}-${String(Number(d)).padStart(2, "0")}`;
}

/**
 * Parse the full NAVAll.txt text.
 * @returns {{ schemes: Array<{code,name,isin_growth,isin_div_reinvestment,category,amc}>, navs: Array<{code,nav_date,nav}>, fileDate: string|null }}
 */
export function parseNavAll(text) {
  const schemes = new Map();
  const navs = [];
  let category = null;
  let amc = null;
  let fileDate = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;

    // Data row: has at least one semicolon.
    if (line.includes(";")) {
      // Skip the column header row.
      if (/^Scheme Code/i.test(line)) continue;
      // Skip the final "Total" / summary rows if any.
      if (/^Total/i.test(line)) continue;

      const parts = line.split(";").map((s) => s.trim());
      if (parts.length < 6) continue;
      const [code, isin1, isin2, name, navStr, dateStr] = parts;

      const nav = Number(navStr);
      if (!Number.isFinite(nav) || nav <= 0) continue; // '-' or empty NAV (new schemes)
      if (!/^\d+$/.test(code)) continue;

      const isoDate = amfiDateToIso(dateStr);
      if (!isoDate) continue;
      if (!fileDate) fileDate = isoDate;

      if (!schemes.has(code)) {
        schemes.set(code, {
          code,
          name: name || null,
          isin_growth: isin1 && isin1 !== "-" ? isin1 : null,
          isin_div_reinvestment: isin2 && isin2 !== "-" ? isin2 : null,
          category,
          amc,
        });
      }
      navs.push({ code, nav_date: isoDate, nav });
      continue;
    }

    // No semicolon: category or AMC line.
    if (/Schemes?\(/.test(line)) {
      category = line; // e.g. 'Open Ended Schemes(Debt Scheme - Banking and PSU Fund)'
    } else if (/Mutual Fund/.test(line) || /Fund$/.test(line)) {
      amc = line; // e.g. 'Aditya Birla Sun Life Mutual Fund'
    }
  }

  return { schemes: [...schemes.values()], navs, fileDate };
}
