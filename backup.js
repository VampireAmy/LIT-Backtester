// Automatic snapshots of the ./logs folder (journal entries, chart state, exports).
//   * a snapshot is a plain folder (backups/2026-11-02_14-30-00) - open it, copy from it, or restore it from the chart page
//   * only made when something changed; files that did not change are hard-linked to the previous snapshot (no extra disk space),
//     with a normal copy as fallback on drives that cannot link (USB sticks formatted exFAT/FAT32)
//   * old snapshots are thinned out: the newest few are all kept, then 1 per day / week / month
const fs = require('fs'), path = require('path');
const pad = n => String(n).padStart(2, '0');
const stamp = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
const SNAP_RE = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(_[a-z-]+)?$/;
const META = '_snapshot.json';
const DEFAULT_POLICY = { everyMinutes: 30, recent: 8, daily: 14, weekly: 8, monthly: 12, specialDays: 60 };

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), r));
    else if (e.isFile() && !e.name.endsWith('.tmp')) out.push(r);
  }
  return out;
}
function fingerprint(logs, files) {
  let bytes = 0, newest = 0;
  for (const f of files) { const st = fs.statSync(path.join(logs, f)); bytes += st.size; newest = Math.max(newest, st.mtimeMs); }
  return files.length + ':' + bytes + ':' + newest;
}
function listBackups(dir) {
  let names = []; try { names = fs.readdirSync(dir); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    if (!SNAP_RE.test(n)) continue;
    try { const m = JSON.parse(fs.readFileSync(path.join(dir, n, META), 'utf8')); out.push({ name: n, ...m }); } catch (e) {}
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}
function cleanPartials(dir) { try { for (const n of fs.readdirSync(dir)) if (n.endsWith('.partial')) fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch (e) {} }

function createBackup({ logs, dir, reason = 'auto', now = new Date(), force = false }) {
  if (!fs.existsSync(logs)) return null;
  const files = walk(logs);
  if (!files.length && !force) return null;
  const fp = fingerprint(logs, files), prev = listBackups(dir)[0];
  if (!force && prev && prev.fingerprint === fp) return null;                       // nothing changed since the last snapshot
  let name = stamp(now) + (reason === 'auto' ? '' : '_' + reason);
  if (fs.existsSync(path.join(dir, name))) name += '-2';
  const tmp = path.join(dir, name + '.partial');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  let linked = 0, copied = 0, bytes = 0;
  for (const rel of files) {
    const src = path.join(logs, rel), st = fs.statSync(src), out = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    let done = false;
    if (prev) {                                                                       // unchanged file -> link to the previous snapshot's copy
      const pf = path.join(dir, prev.name, rel);
      try { const ps = fs.statSync(pf); if (ps.size === st.size && Math.abs(ps.mtimeMs - st.mtimeMs) < 2100) { fs.linkSync(pf, out); linked++; done = true; } } catch (e) {}
    }
    if (!done) { fs.copyFileSync(src, out); copied++; try { fs.utimesSync(out, st.atime, st.mtime); } catch (e) {} }
    bytes += st.size;
  }
  const meta = { created: now.toISOString(), reason, files: files.length, bytes, fingerprint: fp, linked, copied };
  fs.writeFileSync(path.join(tmp, META), JSON.stringify(meta));
  fs.renameSync(tmp, path.join(dir, name));
  return { name, ...meta };
}

const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const monthKey = d => `${d.getFullYear()}-${d.getMonth()}`;
function weekKey(d) { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate()); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return dayKey(t); }   // Monday of that week
function pruneBackups({ dir, policy = DEFAULT_POLICY, now = new Date() }) {
  const p = { ...DEFAULT_POLICY, ...policy }, all = listBackups(dir), keep = new Set(), removed = [];
  const regular = all.filter(b => b.reason !== 'pre-restore');
  regular.slice(0, p.recent).forEach(b => keep.add(b.name));
  const buckets = (keyFn, limit) => { const seen = new Set(); for (const b of regular) { const k = keyFn(new Date(b.created)); if (!seen.has(k)) { seen.add(k); if (seen.size <= limit) keep.add(b.name); } } };
  buckets(dayKey, p.daily); buckets(weekKey, p.weekly); buckets(monthKey, p.monthly);
  for (const b of all) if (b.reason === 'pre-restore' && now - new Date(b.created) < p.specialDays * 864e5) keep.add(b.name);   // safety copies made before a restore
  for (const b of all) if (!keep.has(b.name)) { fs.rmSync(path.join(dir, b.name), { recursive: true, force: true }); removed.push(b.name); }
  return removed;
}
function restoreBackup({ logs, dir, name, now = new Date() }) {
  if (!SNAP_RE.test(name)) throw new Error('bad snapshot name');
  const src = path.join(dir, name);
  if (!fs.existsSync(path.join(src, META))) throw new Error('snapshot not found');
  const safety = createBackup({ logs, dir, reason: 'pre-restore', now, force: true });   // so a restore can always be undone
  fs.mkdirSync(logs, { recursive: true });
  for (const e of fs.readdirSync(logs)) fs.rmSync(path.join(logs, e), { recursive: true, force: true });
  let n = 0;
  for (const rel of walk(src)) { if (rel === META) continue; const out = path.join(logs, rel); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.copyFileSync(path.join(src, rel), out); n++; }
  return { restored: name, files: n, safetyCopy: safety && safety.name };
}
function startAutoBackup({ logs, dir, policy = {}, log = console.log }) {
  const p = { ...DEFAULT_POLICY, ...policy };
  fs.mkdirSync(dir, { recursive: true }); cleanPartials(dir);
  const tick = (reason = 'auto') => {
    try { const r = createBackup({ logs, dir, reason }); if (r) { const gone = pruneBackups({ dir, policy: p }); log(`Backup saved: ${r.name} (${r.files} files, ${(r.bytes / 1048576).toFixed(1)} MB, ${r.copied} new)` + (gone.length ? `, removed ${gone.length} old` : '')); } }
    catch (e) { log('Backup failed: ' + e.message); }
  };
  const first = setTimeout(() => tick(), 8000), timer = setInterval(() => tick(), p.everyMinutes * 60000);
  return { tick, stop() { clearTimeout(first); clearInterval(timer); } };
}
module.exports = { createBackup, pruneBackups, restoreBackup, listBackups, startAutoBackup, DEFAULT_POLICY, SNAP_RE };
