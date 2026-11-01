// LIT Backtester - resumable Dukascopy downloader.
// Dukascopy data is UTC and becomes a SECOND source next to HistData (e.g. "EURUSD (Dukascopy)", "US30 (Dukascopy)") after you run build-data.js / start.bat.
// Usage:  node download.js            (everything)
//         node download.js eurusd     (one pair only)
// Safe to stop and re-run: finished files are skipped, only missing ones download.
// Needs internet ONLY for this step. Run it again any time to top up recent data.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// ---------- SETTINGS (edit here) ----------
const PAIRS = ['eurusd', 'gbpusd', 'gbpchf', 'xauusd', 'usa30idxusd'];   // usa30idxusd = US30 / Dow Jones index
const DO_H1 = false;            // the app only uses 1-minute data now, so skip the hourly files (faster). Set true if you still want them.
const M1_FROM = '2021-10-01';   // 1-minute bars (builds 1M/5M/15M, ~5 years)
const H1_FROM = '2016-10-01';   // 1-hour bars (builds 1H/4H/Daily/Weekly, ~10 years)
// ------------------------------------------

const OUT = path.join(__dirname, 'data', 'raw');
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? [process.argv[2].toLowerCase()] : PAIRS;

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const now = new Date();

// Build a list of [label, from, to, isCurrent] chunks. step = 'month' or 'year'.
function chunks(fromStr, step) {
  const list = [];
  let d = new Date(fromStr + 'T00:00:00Z');
  while (d < now) {
    const next = step === 'month'
      ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
      : new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1));
    const current = next > now;
    const label = step === 'month'
      ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
      : `${d.getUTCFullYear()}`;
    list.push({ label, from: ymd(d), to: current ? 'now' : ymd(next), current });
    d = next;
  }
  return list;
}

const failed = [];
let done = 0, skipped = 0;

function run(pair, tf, c) {
  const name = `${pair}-${tf}-${c.label}`;
  const file = path.join(OUT, name + '.csv');
  // finished, non-current files are never re-downloaded; the current period always refreshes
  if (!c.current && fs.existsSync(file) && fs.statSync(file).size > 100) { skipped++; return; }

  const args = [
    'dukascopy-node', '-i', pair, '-from', c.from, '-to', c.to,
    '-t', tf, '-p', 'bid', '-f', 'csv', '-dir', OUT, '-fn', name,
    '-bs', '5', '-bp', '2000', '-r', '6', '-rp', '4000', '-re',
    '-ch', '-chpath', path.join(__dirname, 'data', '.cache'), '-s'
  ];
  // Optional: use an installed Chromium-based browser (e.g. Brave) instead of the bundled Chromium
  if (process.env.CHROME_PATH) args.push('--chrome-path', process.env.CHROME_PATH);
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: __dirname, shell: process.platform === 'win32' });
  const ok = r.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 100;
  if (ok) { done++; console.log(`OK   ${name}`); }
  else { failed.push(name); console.log(`FAIL ${name}  (re-run the script to retry)`); }
}

for (const pair of only) {
  if (DO_H1) console.log(`\n===== ${pair.toUpperCase()} : 1-hour history =====`);
  if (DO_H1) for (const c of chunks(H1_FROM, 'year')) run(pair, 'h1', c);
  console.log(`\n===== ${pair.toUpperCase()} : 1-minute history =====`);
  for (const c of chunks(M1_FROM, 'month')) run(pair, 'm1', c);
}

console.log(`\nDownloaded: ${done}   Already had: ${skipped}   Failed: ${failed.length}`);
if (failed.length) {
  fs.writeFileSync(path.join(__dirname, 'data', 'failed.txt'), failed.join('\n'));
  console.log('Failed files listed in data/failed.txt. Just run the script again.');
  process.exit(1);
}
console.log('All done. Copy the whole lit-backtester folder to a USB stick as a backup.');
