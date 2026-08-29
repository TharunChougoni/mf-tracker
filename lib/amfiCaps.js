// AMFI half-yearly large/mid/small cap list (SEBI Oct 6, 2017 categorization).
// Files live at:
//   https://www.amfiindia.com/Themes/Theme1/downloads/AverageMarketCapitalization31DecYYYY.xlsx
//   https://www.amfiindia.com/Themes/Theme1/downloads/AverageMarketCapitalization30JunYYYY.xlsx
import * as XLSX from "xlsx";

const BASE = "https://www.amfiindia.com/Themes/Theme1/downloads";

function candidates(now = new Date()) {
  const y = now.getUTCFullYear();
  const out = [];
  for (const year of [y, y - 1, y - 2]) {
    out.push(`${BASE}/AverageMarketCapitalization31Dec${year}.xlsx`);
    out.push(`${BASE}/AverageMarketCapitalization30Jun${year}.xlsx`);
  }
  return out;
}

function parseWorkbook(buf) {
  const wb = XLSX.read(buf, { type: "buffer" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  const map = new Map();
  for (const row of rows) {
    if (!row) continue;
    const isin = String(row[2] || "").trim().toUpperCase();
    const cat = String(row[10] || "").trim().toLowerCase();
    if (!/^IN[A-Z0-9]{10}$/.test(isin)) continue;
    if (cat.includes("large")) map.set(isin, "large");
    else if (cat.includes("mid")) map.set(isin, "mid");
    else if (cat.includes("small")) map.set(isin, "small");
  }
  return map;
}

/** @returns {Promise<{ map: Map<string, 'large'|'mid'|'small'>, source: string, count: number }>} */
export async function loadAmfiCaps() {
  let lastErr;
  for (const url of candidates()) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "mf-tracker/0.1" } });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) continue;
      const map = parseWorkbook(buf);
      if (map.size < 100) continue;
      return { map, source: url, count: map.size };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`AMFI cap list not found${lastErr ? `: ${lastErr.message}` : ""}`);
}

export function parseAmfiCapsBuffer(buf) {
  return parseWorkbook(buf);
}
