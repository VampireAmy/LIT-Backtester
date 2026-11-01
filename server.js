// Tiny local server. No internet needed. http://localhost:8765
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = 8765, ROOT = __dirname;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.bin': 'application/octet-stream', '.json': 'application/json' };
function send(res, file) {
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(d);
  });
}
// ---- logs folder: journal entries, journal exports and backtester backups are saved in ./logs next to this script ----
const LOGS = path.join(ROOT, 'logs');
const SAFE = /^[\w.\- ]+(\/[\w.\- ]+)?$/;                       // one file name, optionally inside ONE sub-folder
const logPath = n => (SAFE.test(n) && !n.includes('..') && /\.json$/i.test(n)) ? path.join(LOGS, n) : null;
function listLogs() {
  const out = [];
  const walk = (dir, pre) => { try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && !pre) walk(path.join(dir, e.name), e.name + '/');
    else if (e.isFile() && /\.json$/i.test(e.name)) { const st = fs.statSync(path.join(dir, e.name)); out.push({ name: pre + e.name, size: st.size, mtime: st.mtimeMs }); } } } catch (e) {} };
  walk(LOGS, '');
  return out.sort((a, b) => b.mtime - a.mtime);
}
http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  if (u === '/api/log' && req.method === 'POST') {
    const name = query.get('name') || '', f = logPath(name);
    if (!f) { res.writeHead(400); return res.end('bad file name'); }
    const chunks = []; let size = 0, dead = false;
    req.on('data', c => { size += c.length; if (size > 400e6) { dead = true; res.writeHead(413); res.end('too large'); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (dead) return;
      try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.concat(chunks));
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, path: 'logs/' + name })); }
      catch (e) { res.writeHead(500); res.end(String(e)); } });
    return;
  }
  if (u === '/api/logs') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(listLogs())); }
  if (u.startsWith('/logs/')) { const f = logPath(u.slice(6)); if (!f) { res.writeHead(403); return res.end(); } return send(res, f); }
  if (u === '/api/pairs') {
    const dir = path.join(ROOT, 'data', 'bin');
    const l = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.bin')).map(f => f.slice(0, -4)) : [];
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(l));
  }
  if (u === '/journal') return send(res, path.join(ROOT, 'journal.html'));
  if (u.startsWith('/data/') && /^\/data\/[a-z]+\.bin$/.test(u)) return send(res, path.join(ROOT, 'data', 'bin', u.slice(6)));
  if (u === '/data/meta.json') { const m = path.join(ROOT, 'data', 'bin', 'meta.json'); return fs.existsSync(m) ? send(res, m) : (res.writeHead(200, { 'Content-Type': 'application/json' }), res.end('{}')); }
  if (u === '/sw.js') { res.writeHead(404); return res.end(); }
  const f = path.join(ROOT, 'public', u === '/' ? 'index.html' : u);
  if (!f.startsWith(path.join(ROOT, 'public'))) { res.writeHead(403); return res.end(); }
  send(res, f);
}).listen(PORT, '127.0.0.1', () => console.log('LIT Backtester running: open http://localhost:' + PORT + ' in your browser (Ctrl+C to stop)'));
