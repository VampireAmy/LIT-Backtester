// Tiny local server. No internet needed. http://localhost:8765
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const backup = require('./backup');
const PORT = 8765, ROOT = __dirname;
// 0.0.0.0 = reachable from other devices on your network (phone, tablet). Start with HOST=127.0.0.1 to keep it this-computer-only.
const HOST = process.env.HOST || '0.0.0.0';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.bin': 'application/octet-stream', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function send(res, file, req) {
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const etag = '"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"';
    const h = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'ETag': etag, 'Last-Modified': st.mtime.toUTCString(), 'Cache-Control': 'no-cache' };   // always ask, but a 304 costs nothing
    if (req && req.headers['if-none-match'] === etag) { res.writeHead(304, h); return res.end(); }
    h['Content-Length'] = st.size; res.writeHead(200, h);
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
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
// ---- key/value store on disk: everything the journal and the chart remember lives in ./logs/journal and ./logs/chart ----
// One file per key (named after the key), so the folder is easy to look at, back up or copy to another machine.
const NS = { journal: path.join(LOGS, 'journal'), chart: path.join(LOGS, 'chart') };
const encKey = k => k.replace(/[^A-Za-z0-9_.-]/g, c => c.charCodeAt(0) < 256 ? '~' + c.charCodeAt(0).toString(16).padStart(2, '0') : '~u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const decKey = f => f.replace(/~u([0-9a-f]{4})|~([0-9a-f]{2})/g, (m, a, b) => String.fromCharCode(parseInt(a || b, 16)));
const kvFile = (ns, key) => (NS[ns] && key && key.length <= 300) ? path.join(NS[ns], encKey(key) + '.json') : null;
const kvKeys = ns => { try { return fs.readdirSync(NS[ns]).filter(f => f.endsWith('.json')).map(f => decKey(f.slice(0, -5))); } catch (e) { return []; } };
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
function kvApi(req, res, query) {
  const ns = query.get('ns') || '', key = query.get('key');
  if (!NS[ns]) return json(res, 400, { error: 'bad namespace' });
  if (req.method === 'GET' && query.get('list')) return json(res, 200, kvKeys(ns));
  if (req.method === 'GET' && query.get('all')) { const o = {}; for (const k of kvKeys(ns)) { try { o[k] = fs.readFileSync(kvFile(ns, k), 'utf8'); } catch (e) {} } return json(res, 200, o); }
  const f = kvFile(ns, key); if (!f) return json(res, 400, { error: 'bad key' });
  if (req.method === 'GET') { try { const v = fs.readFileSync(f); res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(v); } catch (e) { res.writeHead(404); return res.end(); } }
  if (req.method === 'DELETE') { let existed = false; try { fs.unlinkSync(f); existed = true; } catch (e) {} return json(res, 200, { ok: true, deleted: existed }); }
  if (req.method === 'PUT') {
    const chunks = []; let size = 0, dead = false;
    req.on('data', c => { size += c.length; if (size > 400e6) { dead = true; res.writeHead(413); res.end(); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (dead) return; try { fs.mkdirSync(NS[ns], { recursive: true }); const tmp = f + '.tmp'; fs.writeFileSync(tmp, Buffer.concat(chunks)); fs.renameSync(tmp, f); json(res, 200, { ok: true }); } catch (e) { json(res, 500, { error: String(e) }); } });
    return;
  }
  res.writeHead(405); res.end();
}
// ---- automatic backups of ./logs (see backup.js). Optional settings in backup.config.json, or BACKUP_DIR=... to keep them on another drive ----
let bkCfg = {}; try { bkCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'backup.config.json'), 'utf8')); } catch (e) {}
const BACKUP_DIR = path.resolve(ROOT, process.env.BACKUP_DIR || bkCfg.dir || 'backups');
const bkPolicy = { everyMinutes: bkCfg.everyMinutes, recent: bkCfg.recent, daily: bkCfg.daily, weekly: bkCfg.weekly, monthly: bkCfg.monthly };
for (const k of Object.keys(bkPolicy)) if (!(bkPolicy[k] > 0)) delete bkPolicy[k];
const bkInfo = () => backup.listBackups(BACKUP_DIR).map(b => ({ name: b.name, created: b.created, reason: b.reason, files: b.files, bytes: b.bytes }));
function backupApi(req, res, u, query) {
  if (u === '/api/backups' && req.method === 'GET') return json(res, 200, { dir: BACKUP_DIR, items: bkInfo().slice(0, 40) });
  if (u === '/api/backup/now' && req.method === 'POST') {
    try { const r = backup.createBackup({ logs: LOGS, dir: BACKUP_DIR, reason: 'manual', force: true }); backup.pruneBackups({ dir: BACKUP_DIR, policy: bkPolicy }); return json(res, 200, { ok: true, snapshot: r && r.name }); }
    catch (e) { return json(res, 500, { error: String(e.message || e) }); }
  }
  if (u === '/api/backup/restore' && req.method === 'POST') {
    try { return json(res, 200, { ok: true, ...backup.restoreBackup({ logs: LOGS, dir: BACKUP_DIR, name: query.get('name') || '' }) }); }
    catch (e) { return json(res, 400, { error: String(e.message || e) }); }
  }
  res.writeHead(404); res.end();
}
http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/api/backups' || u.startsWith('/api/backup/')) return backupApi(req, res, u, new URLSearchParams(req.url.split('?')[1] || ''));
  if (u === '/api/kv') return kvApi(req, res, new URLSearchParams(req.url.split('?')[1] || ''));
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
  if (u.startsWith('/logs/')) { const f = logPath(u.slice(6)); if (!f) { res.writeHead(403); return res.end(); } return send(res, f, req); }
  if (u === '/api/pairs') {
    const dir = path.join(ROOT, 'data', 'bin');
    const l = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.bin')).map(f => f.slice(0, -4)) : [];
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(l));
  }
  if (u === '/journal') return send(res, path.join(ROOT, 'journal.html'), req);
  if (u.startsWith('/data/') && /^\/data\/[a-z0-9_-]+\.bin$/.test(u)) return send(res, path.join(ROOT, 'data', 'bin', u.slice(6)), req);
  if (u === '/data/meta.json') { const m = path.join(ROOT, 'data', 'bin', 'meta.json'); return fs.existsSync(m) ? send(res, m, req) : (res.writeHead(200, { 'Content-Type': 'application/json' }), res.end('{}')); }
  if (u === '/sw.js') { res.writeHead(404); return res.end(); }
  const f = path.join(ROOT, 'public', u === '/' ? 'index.html' : u);
  if (!f.startsWith(path.join(ROOT, 'public'))) { res.writeHead(403); return res.end(); }
  send(res, f, req);
}).listen(PORT, HOST, () => {
  console.log('LIT Backtester running: open http://localhost:' + PORT + ' in your browser (Ctrl+C to stop)');
  if (HOST !== '127.0.0.1') {
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
    for (const ip of ips) console.log('  from your phone / other devices on this network: http://' + ip + ':' + PORT);
    console.log('  (anyone on your network can open it - set HOST=127.0.0.1 to keep it private to this computer)');
  }
  console.log('Everything you save is stored in: ' + LOGS);
  const auto = backup.startAutoBackup({ logs: LOGS, dir: BACKUP_DIR, policy: bkPolicy, log: m => console.log(m) });
  console.log('Automatic backups of that folder go to: ' + BACKUP_DIR);
  const bye = () => { try { auto.tick('exit'); } catch (e) {} process.exit(0); };      // one last snapshot when you close the server
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
});
