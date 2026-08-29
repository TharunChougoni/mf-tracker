const UA = { "user-agent": "mf-tracker/0.1 (portfolio disclosure fetch)" };

export async function fetchText(url) {
  const res = await fetch(url, { headers: UA, redirect: "follow" });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

export async function fetchBuf(url) {
  const res = await fetch(url, { headers: { ...UA, accept: "*/*" }, redirect: "follow" });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function absUrl(href, base) {
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

function monthKey(s) {
  const t = s.replace(/[%20_]+/g, " ");
  const m = t.match(/(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_\-]*(\d{4})/i);
  if (!m) return null;
  const months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
  const mm = months[m[1].slice(0, 3).toLowerCase()];
  return `${m[2]}-${mm}`;
}

/** AMFI members list (AMC name → monthly disclosure page). */
export async function loadAmfiAmcPages() {
  const html = await fetchText("https://www.amfiindia.com/online-center/portfolio-disclosure");
  const out = [];
  const re = /\\"mf_name\\":\\"([^\\"]+)\\"[\\s\S]*?\\"amc_monthly_portfolio_disclosure\\":\\"([^\\"]+)\\"/g;
  let m;
  while ((m = re.exec(html))) {
    out.push({ name: JSON.parse(`"${m[1]}"`), url: JSON.parse(`"${m[2]}"`) });
  }
  if (!out.length) {
    // fallback: the RSC payload uses unescaped quotes inside the script
    const re2 = /"mf_name":"([^"]+)".*?"amc_monthly_portfolio_disclosure":"([^"]+)"/g;
    while ((m = re2.exec(html))) out.push({ name: m[1], url: m[2] });
  }
  return out;
}

export function excelLinksFromHtml(html, pageUrl) {
  const hrefs = [];
  const re = /href=["']([^"']+\.(?:xlsx|xls)[^"']*)["']/gi;
  let m;
  while ((m = re.exec(html))) hrefs.push(m[1].replace(/&amp;/g, "&"));
  const re2 = /(https?:\/\/[^"' \s>]+\.(?:xlsx|xls)(?:\?[^"' \s]*)?)/gi;
  while ((m = re2.exec(html))) hrefs.push(m[1]);
  const seen = new Set();
  const links = [];
  for (const h of hrefs) {
    const u = absUrl(h, pageUrl);
    if (!u) continue;
    const key = u.split("?")[0];
    if (seen.has(key)) continue;
    seen.add(key);
    if (!/\.(xlsx|xls)(\?|$)/i.test(u)) continue;
    links.push({ url: u, month: monthKey(u) });
  }
  return links;
}

/** Latest month's portfolio files from an AMC disclosure page. */
export async function latestPortfolioFiles(pageUrl) {
  const html = await fetchText(pageUrl);
  const links = excelLinksFromHtml(html, pageUrl).filter((l) =>
    /portfolio|holding/i.test(l.url),
  );
  const dated = links.filter((l) => l.month);
  if (!dated.length) return links.slice(0, 8);
  dated.sort((a, b) => b.month.localeCompare(a.month));
  const top = dated[0].month;
  return dated.filter((l) => l.month === top);
}

export async function latestPpfasFiles() {
  return latestPortfolioFiles("https://amc.ppfas.com/downloads/portfolio-disclosure/");
}
