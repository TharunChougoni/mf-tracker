// Monthly AMC portfolio → scheme_composition.
// Usage:
//   node scripts/update-composition.mjs                  # PPFAS (default, reliable)
//   node scripts/update-composition.mjs --amc=all         # best-effort every AMFI AMC page
//   node scripts/update-composition.mjs --file=x.xlsx     # parse a local workbook
//   node scripts/update-composition.mjs --url=https://... # parse one workbook URL
import { readFileSync } from "node:fs";
import { query, run, dbMode } from "../lib/db.js";
import { loadAmfiCaps } from "../lib/amfiCaps.js";
import { parsePortfolioWorkbook } from "../lib/portfolioParse.js";
import { classifyParsed, matchSchemes } from "../lib/compositionClassify.js";
import { fetchBuf, latestPpfasFiles, latestPortfolioFiles, loadAmfiAmcPages } from "../lib/amcSources.js";

const UPSERT = `INSERT INTO scheme_composition
  (code, as_of, source_url, equity, debt, cash, commodity, other,
   equity_large, equity_mid, equity_small, equity_international, equity_unclassified,
   debt_sov_aaa, debt_aa, debt_below_a, debt_unclassified,
   residual_maturity_days, residual_maturity_range, scheme_title, updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT (code) DO UPDATE SET
    as_of=excluded.as_of, source_url=excluded.source_url,
    equity=excluded.equity, debt=excluded.debt, cash=excluded.cash,
    commodity=excluded.commodity, other=excluded.other,
    equity_large=excluded.equity_large, equity_mid=excluded.equity_mid,
    equity_small=excluded.equity_small, equity_international=excluded.equity_international,
    equity_unclassified=excluded.equity_unclassified,
    debt_sov_aaa=excluded.debt_sov_aaa, debt_aa=excluded.debt_aa,
    debt_below_a=excluded.debt_below_a, debt_unclassified=excluded.debt_unclassified,
    residual_maturity_days=excluded.residual_maturity_days,
    residual_maturity_range=excluded.residual_maturity_range,
    scheme_title=excluded.scheme_title, updated_at=excluded.updated_at`;

function arg(name, fallback = null) {
  const p = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (p) return p.slice(name.length + 3);
  if (process.argv.includes(`--${name}`)) return true;
  return fallback;
}

async function upsert(code, classified, sourceUrl) {
  const a = classified.asset;
  const e = classified.equity;
  const d = classified.debt;
  const now = new Date().toISOString();
  await run(UPSERT, [
    code,
    classified.as_of,
    sourceUrl,
    a.equity, a.debt, a.cash, a.commodity, a.other,
    e.large, e.mid, e.small, e.international, e.unclassified,
    d.sov_aaa, d.aa, d.below_a, d.unclassified,
    d.residual_maturity_days, d.residual_maturity_range,
    classified.scheme_title,
    now,
  ]);
}

async function ingestBuf(buf, sourceUrl, schemes, caps) {
  const parsed = parsePortfolioWorkbook(buf);
  let matched = 0;
  for (const p of parsed) {
    const classified = classifyParsed(p, caps);
    const hits = matchSchemes(p.title, schemes);
    if (!hits.length) {
      console.log(`  no match: ${p.title.slice(0, 80)}`);
      continue;
    }
    for (const s of hits) {
      await upsert(s.code, classified, sourceUrl);
      matched++;
    }
    console.log(`  ${hits.length} schemes ← ${p.title.slice(0, 70)}  eq=${classified.asset.equity} debt=${classified.asset.debt} cash=${classified.asset.cash}`);
  }
  return { sheets: parsed.length, matched };
}

async function main() {
  console.log(`composition update  db=${dbMode()}`);
  const { map: caps, source: capSrc, count: capN } = await loadAmfiCaps();
  console.log(`AMFI caps: ${capN} ISINs from ${capSrc}`);

  const schemes = await query(`SELECT code, name, amc FROM schemes`);
  console.log(`schemes in db: ${schemes.length}`);

  const file = arg("file");
  const url = arg("url");
  const amc = (arg("amc", "ppfas") || "ppfas").toString().toLowerCase();

  if (file && file !== true) {
    const buf = readFileSync(file);
    const r = await ingestBuf(buf, `file:${file}`, schemes, caps);
    console.log(JSON.stringify(r));
    return;
  }
  if (url && url !== true) {
    const buf = await fetchBuf(url);
    const r = await ingestBuf(buf, url, schemes, caps);
    console.log(JSON.stringify(r));
    return;
  }

  let files = [];
  if (amc === "all") {
    const pages = await loadAmfiAmcPages();
    console.log(`AMC pages: ${pages.length}`);
    for (const p of pages) {
      try {
        const latest = await latestPortfolioFiles(p.url);
        console.log(`  ${p.name}: ${latest.length} files`);
        files.push(...latest.map((f) => ({ ...f, amc: p.name })));
      } catch (e) {
        console.log(`  skip ${p.name}: ${e.message}`);
      }
    }
  } else {
    files = await latestPpfasFiles();
    console.log(`PPFAS latest: ${files.length} files`, files[0]?.month);
  }

  let ok = 0;
  let fail = 0;
  for (const f of files) {
    try {
      const buf = await fetchBuf(f.url);
      const r = await ingestBuf(buf, f.url, schemes, caps);
      ok += r.matched;
    } catch (e) {
      fail++;
      console.log(`  fail ${f.url}: ${e.message}`);
    }
  }
  console.log(`done matched_rows=${ok} failed_files=${fail}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
