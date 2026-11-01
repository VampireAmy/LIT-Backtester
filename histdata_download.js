// LIT Backtester - HistData.com downloader (fallback when Dukascopy blocks you).
// Usage:  node histdata_download.js            (all pairs)
//         node histdata_download.js eurusd     (one pair)
// Downloads free 1-minute bars (ASCII). One zip per pair per year, and one per month for the current year.
// Safe to stop and re-run: finished files are skipped. Needs internet ONLY for this step.
// NOTE: HistData timestamps are US Eastern Standard Time with NO daylight saving (UTC-5 all year).
//       The app converts them to UTC when it imports the files.

const fs = require('fs');
const path = require('path');

// ---------- SETTINGS (edit here) ----------
const PAIRS = ['eurusd', 'gbpusd', 'gbpchf', 'xauusd'];
const FROM_YEAR = 2016;           // 2016 = ~10 years. Use 2021 for ~5 years (much smaller/faster).
const PAUSE_MS = 2500;            // be polite to the free site
// ------------------------------------------

const BASE = process.env.HISTDATA_BASE || 'https://www.histdata.com';
const OUT = path.join(__dirname, 'data', 'histdata');
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? [process.argv[2].toLowerCase()] : PAIRS;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

const now = new Date();
const curY = now.getUTCFullYear(), curM = now.getUTCMonth() + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchZip(pair, year, month) {
  const pageUrl = `${BASE}/download-free-forex-historical-data/?/ascii/1-minute-bar-quotes/${pair}/${year}` + (month ? `/${month}` : '');
  const r1 = await fetch(pageUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
  if (!r1.ok) throw new Error(`page HTTP ${r1.status}`);
  const html = await r1.text();
  const m = html.match(/id=["']tk["'][^>]*value=["']([^"']+)["']/) || html.match(/value=["']([^"']+)["'][^>]*id=["']tk["']/);
  if (!m) throw new Error('no download token on page (data not published for this period?)');
  const body = new URLSearchParams({
    tk: m[1], date: String(year),
    datemonth: month ? `${year}${String(month).padStart(2, '0')}` : String(year),
    platform: 'ASCII', timeframe: 'M1', fxpair: pair.toUpperCase()
  });
  const r2 = await fetch(`${BASE}/get.php`, {
    method: 'POST', body,
    headers: { 'User-Agent': UA, 'Referer': pageUrl, 'Origin': BASE, 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(300000)
  });
  if (!r2.ok) throw new Error(`download HTTP ${r2.status}`);
  const buf = Buffer.from(await r2.arrayBuffer());
  if (buf.length < 1000 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('response was not a zip file');
  return buf;
}

// Build the job list
const jobs = [];
for (const pair of only) {
  for (let y = FROM_YEAR; y < curY; y++) jobs.push({ pair, year: y, month: null });
  for (let mo = 1; mo <= curM; mo++) jobs.push({ pair, year: curY, month: mo });
}

(async () => {
  let done = 0, skipped = 0; const failed = [], notYet = [];
  for (const j of jobs) {
    const tag = j.month ? `${j.year}${String(j.month).padStart(2, '0')}` : String(j.year);
    const name = `DAT_ASCII_${j.pair.toUpperCase()}_M1_${tag}.zip`;
    const file = path.join(OUT, name);
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) { skipped++; continue; }
    // the most recent two months are often not published yet: don't treat as an error
    const recent = j.month && (curY * 12 + curM) - (j.year * 12 + j.month) <= 1;
    let ok = false, lastErr = '';
    for (let attempt = 1; attempt <= 4 && !ok; attempt++) {
      try {
        const buf = await fetchZip(j.pair, j.year, j.month);
        fs.writeFileSync(file + '.part', buf); fs.renameSync(file + '.part', file);
        ok = true; done++;
        console.log(`OK    ${name}  (${(buf.length / 1048576).toFixed(1)} MB)`);
      } catch (e) {
        lastErr = e.message;
        if (/token|not a zip/.test(lastErr) && recent) break;   // no point retrying
        await sleep(4000 * attempt);
      }
    }
    if (!ok) {
      if (recent) { notYet.push(name); console.log(`SKIP  ${name}  (not published yet: ${lastErr})`); }
      else { failed.push(name); console.log(`FAIL  ${name}  (${lastErr})`); }
    }
    await sleep(PAUSE_MS);
  }
  console.log(`\nDownloaded: ${done}   Already had: ${skipped}   Not published yet: ${notYet.length}   Failed: ${failed.length}`);
  if (failed.length) {
    fs.writeFileSync(path.join(__dirname, 'data', 'histdata_failed.txt'), failed.join('\n'));
    console.log('Failed files listed in data/histdata_failed.txt. Just run the script again.');
    process.exit(1);
  }
  console.log('All done. Copy the whole lit-backtester folder to a USB stick as a backup.');
})();
