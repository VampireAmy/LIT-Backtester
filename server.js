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
http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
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
