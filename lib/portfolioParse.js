// Parse a SEBI monthly portfolio workbook (one sheet per scheme, or one scheme per file).
import * as XLSX from "xlsx";

const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9,12}$/;
const SKIP = /^(sub\s*total|total|grand total|nil|name of the instrument)$/i;

function cell(v) {
  if (v == null) return "";
  return String(v).replace(/\s+/g, " ").trim();
}

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const row = rows[i] || [];
    const labels = row.map((c) => cell(c).toLowerCase());
    const nameI = labels.findIndex((t) => t.includes("name of the instrument") || t === "name of instrument");
    const isinI = labels.findIndex((t) => t === "isin");
    if (nameI >= 0 && isinI >= 0) {
      const ratingI = labels.findIndex((t) => t.includes("rating") || t.includes("industry"));
      const pctI = labels.findIndex((t) => t.includes("% to") || t.includes("% to net"));
      return { headerRow: i, nameI, isinI, ratingI: ratingI >= 0 ? ratingI : isinI + 1, pctI: pctI >= 0 ? pctI : isinI + 4 };
    }
  }
  return null;
}

const MONTHS = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
};

function parseAsOf(text) {
  const m = text.match(/as on\s+([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})/i);
  if (!m) return null;
  const mm = MONTHS[m[1].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${String(m[2]).padStart(2, "0")}`;
}

function num(v) {
  if (v == null || v === "" || v === "NIL" || v === "Nil") return null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = Number(String(v).replace(/,/g, "").replace(/%/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

function classifySection(text) {
  const t = text.toLowerCase();
  if (!t) return null;
  if (/foreign|overseas|adr|gdr/.test(t) && /equity/.test(t)) return "equity_foreign";
  if (/equity\s*&\s*equity|equity related/.test(t)) return "equity";
  if (/^arbitrage$/.test(t)) return "equity";
  if (/reit/.test(t)) return "other";
  if (/debt instrument/.test(t)) return "debt";
  if (/money market|certificate of deposit|commercial paper/.test(t)) return "debt_mm";
  if (/treasury bill|t\s*bill|government secur|g-sec|gsec/.test(t)) return "debt_sov";
  if (/reverse repo|treps|cblo|tri[-\s]?party/.test(t)) return "cash";
  if (/net receivable|net payable|cash(\s|,|$)|margin/.test(t) && !/equity/.test(t)) return "cash";
  if (/gold|silver|commodity/.test(t)) return "commodity";
  if (/mutual fund units|corporate debt market development/.test(t)) return "other";
  if (/others?$/.test(t)) return "other";
  return null;
}

function parseSheet(rows, sheetName) {
  const hdr = findHeader(rows);
  if (!hdr) return null;

  const title = cell((rows[0] || [])[1] || (rows[0] || [])[0] || sheetName);
  let asOf = null;
  for (let i = 0; i < Math.min(8, rows.length); i++) {
    const t = (rows[i] || []).map(cell).join(" ");
    asOf = parseAsOf(t);
    if (asOf) break;
  }

  const holdings = [];
  let section = "unknown";
  let pctScale = null; // 1 if fractions (0.07), 100 if already percent
  let sawGrand = false;

  for (let i = hdr.headerRow + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const name = cell(row[hdr.nameI]);
    const isin = cell(row[hdr.isinI]).toUpperCase().replace(/\s/g, "");
    const rating = cell(row[hdr.ratingI]);
    const pctRaw = num(row[hdr.pctI]);
    const joined = cell(row[1] || row[0]);

    if (/grand total/i.test(name) || /grand total/i.test(joined)) {
      sawGrand = true;
      break;
    }
    if (!name && !isin) {
      const next = classifySection(joined);
      if (next) section = next;
      continue;
    }
    if (SKIP.test(name)) {
      const next = classifySection(name);
      if (next) section = next;
      continue;
    }
    if (!isin || !ISIN_RE.test(isin)) {
      const next = classifySection(name) || classifySection(joined);
      if (next) section = next;
      // TREPS/repo lines often have no ISIN but do have a %
      if (pctRaw != null && /trp_|rep\d|treps|reverse repo|cash|receivable/i.test(name + joined)) {
        holdings.push({ name: name || joined, isin: null, rating, pct: pctRaw, section: "cash" });
      }
      continue;
    }
    if (pctRaw == null) continue;
    holdings.push({ name, isin, rating, pct: pctRaw, section });
  }

  if (!holdings.length) return null;

  const absSum = holdings.reduce((s, h) => s + Math.abs(h.pct), 0);
  pctScale = absSum > 2.5 ? 1 : 100; // already % vs fraction
  for (const h of holdings) h.pct = Math.round(h.pct * pctScale * 10000) / 10000;

  // footnotes after holdings
  let avgMaturityDays = null;
  let macaulayYears = null;
  const rest = rows.slice(hdr.headerRow);
  for (const row of rest) {
    const t = (row || []).map(cell).join(" | ");
    let m = t.match(/average portfolio maturity is\s+(\d+)\s+days/i);
    if (m) avgMaturityDays = Number(m[1]);
    m = t.match(/avg maturity of the fund \(days\)\s*\|\s*([0-9.]+)/i);
    if (m) avgMaturityDays = Number(m[1]);
    m = t.match(/macaulay duration \(years\)\s*\|\s*([0-9.]+)/i);
    if (m) macaulayYears = Number(m[1]);
  }

  return {
    title,
    sheet: sheetName,
    as_of: asOf,
    holdings,
    avg_maturity_days: avgMaturityDays,
    macaulay_years: macaulayYears,
    saw_grand_total: sawGrand,
  };
}

/** @param {Buffer} buf */
export function parsePortfolioWorkbook(buf) {
  const wb = XLSX.read(buf, { type: "buffer" });
  const schemes = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
    const parsed = parseSheet(rows, name);
    if (parsed) schemes.push(parsed);
  }
  return schemes;
}
