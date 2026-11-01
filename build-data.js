// Converts HistData zips (data/histdata) into compact binary files (data/bin), UTC seconds + prices x1e6.
const fs = require('fs'), path = require('path'), { unzipSync } = require('fflate');
const SRC = path.join(__dirname, 'data', 'histdata'), OUT = path.join(__dirname, 'data', 'bin');
fs.mkdirSync(OUT, { recursive: true });
const files = fs.existsSync(SRC) ? fs.readdirSync(SRC).filter(f => /_M1_.*\.zip$/.test(f)) : [];
const pairs = [...new Set(files.map(f => f.match(/ASCII_([A-Z]+)_M1/)[1]))];
if (!pairs.length) { console.log('No zips found in data/histdata'); process.exit(1); }
for (const p of pairs) {
  const chunks = []; let total = 0, last = 0;
  for (const f of files.filter(f => f.includes('_' + p + '_M1_')).sort()) {
    const z = unzipSync(new Uint8Array(fs.readFileSync(path.join(SRC, f))), { filter: e => e.name.endsWith('.csv') });
    const name = Object.keys(z)[0]; if (!name) continue;
    const lines = Buffer.from(z[name]).toString('latin1').split('\n');
    const a = new Int32Array(lines.length * 5); let n = 0;
    for (const ln of lines) {
      if (ln.length < 30) continue;
      // HistData time = US Eastern, NO daylight saving (UTC-5 all year) -> UTC = +5h
      const t = Date.UTC(+ln.slice(0, 4), +ln.slice(4, 6) - 1, +ln.slice(6, 8), +ln.slice(9, 11) + 5, +ln.slice(11, 13)) / 1000;
      if (t <= last) continue;
      const v = ln.slice(16).split(';');
      a[n * 5] = t; a[n * 5 + 1] = Math.round(v[0] * 1e6); a[n * 5 + 2] = Math.round(v[1] * 1e6);
      a[n * 5 + 3] = Math.round(v[2] * 1e6); a[n * 5 + 4] = Math.round(v[3] * 1e6);
      last = t; n++;
    }
    chunks.push(a.subarray(0, n * 5)); total += n;
  }
  const all = new Int32Array(total * 5); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  fs.writeFileSync(path.join(OUT, p.toLowerCase() + '.bin'), Buffer.from(all.buffer));
  const d = i => new Date(all[i * 5] * 1000).toISOString().slice(0, 10);
  console.log(p, total.toLocaleString(), 'bars', d(0), '->', d(total - 1));
}
