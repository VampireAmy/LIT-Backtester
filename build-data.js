// Converts downloaded price history into compact binary files (data/bin), UTC seconds + scaled integer prices.
//   data/histdata/*.zip  (histdata_download.js)  -> eurusd.bin, gbpusd.bin ...        (the main dataset of each symbol)
//   data/raw/*-m1-*.csv  (download.js, Dukascopy) -> eurusd-dk.bin, us30-dk.bin ...      (a second source, handy for comparing prices)
// The chart lists every .bin as its own chart; "name-dk" shows up as "NAME (Dukascopy)" and shares drawings with "name".
//
// TIME ZONE: HistData stamps are documented as "US Eastern, no daylight saving", but real files do not always follow that.
// So instead of assuming, this script CALIBRATES itself: the forex week always re-opens on Sunday at 17:00 New York time
// (gold: 18:00). It looks at the first bar of every week, works out how far each stamp is from that known moment, and uses
// the result (separately for US summer time and winter time) to convert every bar to true UTC. It prints what it found.
const fs = require('fs'), path = require('path'), { unzipSync } = require('fflate');
const SRC = path.join(__dirname, 'data', 'histdata'), RAW = path.join(__dirname, 'data', 'raw'), OUT = path.join(__dirname, 'data', 'bin');
fs.mkdirSync(OUT, { recursive: true });
const files = fs.existsSync(SRC) ? fs.readdirSync(SRC).filter(f => /ASCII_[A-Z]+_M1_.*\.zip$/.test(f)) : [];
const pairs = [...new Set(files.map(f => f.match(/ASCII_([A-Z]+)_M1/)[1]))];
const rawFiles = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter(f => /^[a-z0-9]+-m1-\d{4}-\d{2}\.csv$/.test(f)) : [];
const dkSyms = [...new Set(rawFiles.map(f => f.split('-m1-')[0]))];
// Dukascopy instrument id -> short name used for the .bin / chart list
const ALIAS = { usa30idxusd: 'us30', usatechidxusd: 'us100', usa500idxusd: 'us500', deuidxeur: 'de30' };
const haveBins = fs.existsSync(OUT) && fs.readdirSync(OUT).some(f => f.endsWith('.bin'));
if (!pairs.length && !dkSyms.length) { console.log(haveBins ? 'No downloads found (data/histdata, data/raw) - using existing data/bin' : 'No data found. Run histdata_download.js (or download.js) first.'); process.exit(haveBins ? 0 : 1); }
const TZ_VERSION = 2;
// Int32 holds +-2.1e9, so gold/silver (thousands of $) need a smaller multiplier than forex. Stored in data/bin/meta.json.
// Gold/silver (thousands) and indices (tens of thousands) need a smaller multiplier than forex.
const scaleFor = p => /^X(AU|AG)/i.test(p) ? 1e5 : (/^[a-z]{6}$/i.test(p) ? 1e6 : 1e4);
const META_F = path.join(OUT, 'meta.json');
let meta = {}; try { meta = JSON.parse(fs.readFileSync(META_F, 'utf8')); } catch (e) {}

const zipsOf = p => files.filter(f => f.includes('_' + p + '_M1_')).sort();
// Raw stamp -> seconds as if it were UTC (no shifting yet)
const rawSec = ln => Date.UTC(+ln.slice(0, 4), +ln.slice(4, 6) - 1, +ln.slice(6, 8), +ln.slice(9, 11), +ln.slice(11, 13)) / 1000;
// Is this wall-clock stamp inside US daylight saving time? (2nd Sunday of March 02:00 .. 1st Sunday of November 02:00)
function usDstRaw(sec) {
  const y = new Date(sec * 1000).getUTCFullYear();
  const s = Date.UTC(y, 2, 1 + (7 - new Date(Date.UTC(y, 2, 1)).getUTCDay()) % 7 + 7, 2) / 1000;
  const e = Date.UTC(y, 10, 1 + (7 - new Date(Date.UTC(y, 10, 1)).getUTCDay()) % 7, 2) / 1000;
  return sec >= s && sec < e;
}
function modeOf(a) { const c = {}; let best = null; for (const v of a) { c[v] = (c[v] || 0) + 1; if (best === null || c[v] > c[best]) best = v; } return best === null ? null : { v: +best, n: c[best], of: a.length }; }

// Hours to ADD to a raw stamp to get UTC, for summer and winter, measured from the Sunday weekly open.
function calibrate() {
  const cand = pairs.filter(p => !/^X(AU|AG)/.test(p)).sort((a, b) => ['EURUSD', 'GBPUSD'].indexOf(b) - ['EURUSD', 'GBPUSD'].indexOf(a))[0] || pairs[0];
  const openHour = /^X(AU|AG)/.test(cand) ? 18 : 17;
  const sum = [], win = []; let prev = 0;
  for (const f of zipsOf(cand)) {
    const z = unzipSync(new Uint8Array(fs.readFileSync(path.join(SRC, f))), { filter: e => e.name.endsWith('.csv') });
    const name = Object.keys(z)[0]; if (!name) continue;
    for (const ln of Buffer.from(z[name]).toString('latin1').split('\n')) {
      if (ln.length < 30) continue;
      const t = rawSec(ln);
      if (prev && t - prev > 36 * 3600) {                       // first bar after a weekend gap = the weekly open
        const d = new Date(t * 1000), h = d.getUTCHours() + d.getUTCMinutes() / 60;
        if (d.getUTCDay() === 0 && h >= openHour - 3 && h < openHour + 3) {
          const dst = usDstRaw(t);
          const expectedUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), openHour) / 1000 + (dst ? 4 : 5) * 3600;
          (dst ? sum : win).push(Math.round((expectedUtc - t) / 3600));
        }
      }
      prev = t;
    }
  }
  const S = modeOf(sum), W = modeOf(win), ok = x => x && x.n >= 3 && x.n / x.of >= 0.6 && x.v >= 3 && x.v <= 6;
  const res = { v: TZ_VERSION, summer: ok(S) ? S.v : (ok(W) ? W.v : 5), winter: ok(W) ? W.v : (ok(S) ? S.v : 5) };
  console.log(`Time calibration from ${cand} Sunday opens: summer +${res.summer}h (${S ? S.n + '/' + S.of : 'no data'}), winter +${res.winter}h (${W ? W.n + '/' + W.of : 'no data'})`);
  if (!ok(S) && !ok(W)) console.log('  WARNING: could not calibrate (not enough weekly opens) - assuming fixed UTC-5.');
  else console.log(res.summer === res.winter ? '  -> stamps are a fixed offset from UTC (no daylight saving).' : '  -> stamps follow New York time WITH daylight saving.');
  return res;
}

// ---- jobs: one .bin per HistData pair and per Dukascopy instrument ----
const mt = f => fs.statSync(f).mtimeMs;
const jobs = [
  ...pairs.map(p => ({ kind: 'hd', pair: p, name: p.toLowerCase(), scale: scaleFor(p), src: zipsOf(p).map(f => path.join(SRC, f)) })),
  ...dkSyms.map(d => { const base = ALIAS[d] || d; return { kind: 'dk', pair: d, name: base + '-dk', scale: scaleFor(base), src: rawFiles.filter(f => f.startsWith(d + '-m1-')).sort().map(f => path.join(RAW, f)) }; })
];
const sameTz = a => a && a.v === TZ_VERSION;
const isStale = j => {
  const binF = path.join(OUT, j.name + '.bin');
  const ok = fs.existsSync(binF) && mt(binF) > Math.max(...j.src.map(mt)) && (meta[j.name] || { scale: 1e6 }).scale === j.scale;
  return !ok || (j.kind === 'hd' && !sameTz(meta._tz));
};
let stale = jobs.filter(isStale);
if (!stale.length) { for (const j of jobs) console.log(j.name, 'up to date'); process.exit(0); }
let TZ = meta._tz;
if (stale.some(j => j.kind === 'hd')) {
  TZ = calibrate();
  if (sameTz(meta._tz) && (meta._tz.summer !== TZ.summer || meta._tz.winter !== TZ.winter)) stale = [...new Set([...stale, ...jobs.filter(j => j.kind === 'hd')])]; // calibration changed: rebuild every HistData file
}
for (const j of jobs) if (!stale.includes(j)) console.log(j.name, 'up to date');

for (const j of stale) {
  const SC = j.scale, binF = path.join(OUT, j.name + '.bin');
  const chunks = []; let total = 0, last = 0;
  for (const f of j.src) {
    let a, n = 0;
    if (j.kind === 'hd') {
      const z = unzipSync(new Uint8Array(fs.readFileSync(f)), { filter: e => e.name.endsWith('.csv') });
      const name = Object.keys(z)[0]; if (!name) continue;
      const lines = Buffer.from(z[name]).toString('latin1').split('\n');
      a = new Int32Array(lines.length * 5);
      for (const ln of lines) {
        if (ln.length < 30) continue;
        const raw = rawSec(ln), t = raw + (usDstRaw(raw) ? TZ.summer : TZ.winter) * 3600;   // -> true UTC
        if (t <= last) continue;
        const v = ln.slice(16).split(';');
        if (Math.max(v[0], v[1], v[2], v[3]) * SC > 2147483647) throw new Error(j.name + ': price too large for Int32 at scale ' + SC);
        a[n * 5] = t; a[n * 5 + 1] = Math.round(v[0] * SC); a[n * 5 + 2] = Math.round(v[1] * SC);
        a[n * 5 + 3] = Math.round(v[2] * SC); a[n * 5 + 4] = Math.round(v[3] * SC);
        last = t; n++;
      }
    } else {
      // Dukascopy csv: timestamp(ms, UTC),open,high,low,close,volume  - already UTC, no calibration needed
      const lines = fs.readFileSync(f, 'latin1').split('\n');
      a = new Int32Array(lines.length * 5);
      for (const ln of lines) {
        if (ln.length < 15 || ln.charCodeAt(0) > 57) continue;                    // header / blank
        const v = ln.trim().split(',');
        let ms = +v[0]; if (!isFinite(ms)) ms = Date.parse(v[0]);
        const t = Math.round(ms / 1000);
        if (!(t > last)) continue;
        const o = +v[1], h = +v[2], l = +v[3], c = +v[4];
        if (!isFinite(o + h + l + c)) continue;
        if (Math.max(o, h, l, c) * SC > 2147483647) throw new Error(j.name + ': price too large for Int32 at scale ' + SC);
        a[n * 5] = t; a[n * 5 + 1] = Math.round(o * SC); a[n * 5 + 2] = Math.round(h * SC);
        a[n * 5 + 3] = Math.round(l * SC); a[n * 5 + 4] = Math.round(c * SC);
        last = t; n++;
      }
    }
    chunks.push(a.subarray(0, n * 5)); total += n;
  }
  if (!total) { console.log(j.name, 'no bars found in', j.src.length, 'files - skipped'); continue; }
  const all = new Int32Array(total * 5); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  fs.writeFileSync(binF, Buffer.from(all.buffer));
  meta[j.name] = { scale: SC };
  const d = i => new Date(all[i * 5] * 1000).toISOString().slice(0, 10);
  console.log(j.name, total.toLocaleString(), 'bars', d(0), '->', d(total - 1), j.kind === 'dk' ? '(Dukascopy)' : '(HistData)');
}
if (TZ) meta._tz = TZ;
fs.writeFileSync(META_F, JSON.stringify(meta));
