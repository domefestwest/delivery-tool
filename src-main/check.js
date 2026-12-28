/** check.js: for the festival. Confirms a received delivery (zip or folder) matches its record. */
const fs = require('fs');
const path = require('path');
const { listZip, dataStart, hashRange, readAt } = require('./zip');

const LIMIT = 2 * 1024 * 1024;

/** The record comes from outside, so its names must stay inside the delivery. Pure. */
function safeName(name) {
  return typeof name === 'string' && name.length < 300 && !path.isAbsolute(name) && !/^[A-Za-z]:|\\|\0/.test(name)
    && !name.split('/').some((p) => p === '..' || p === '.' || p === '');
}

function parseManifest(text) {
  let m;
  try { m = JSON.parse(text); } catch (_) { throw new Error('The delivery record is damaged.'); }
  if (!m || m.format !== 'dome-delivery' || !Array.isArray(m.files) || !m.files.length || m.files.length > 100 || !m.files.every((f) => f && safeName(f.name) && /^[0-9a-f]{64}$/.test(f.sha256) && Number.isFinite(f.bytes))) {
    throw new Error('The delivery record is damaged, or was not made by this tool.');
  }
  return m;
}

async function checkDelivery(target, { signal, onProgress = () => {} } = {}) {
  const stat = await fs.promises.stat(target);
  return stat.isDirectory() ? checkFolder(target, signal, onProgress) : checkZip(target, signal, onProgress);
}

function result(m, rows) {
  return {
    ok: rows.every((r) => r.ok), film: String(m.film || ''), artist: String(m.artist || ''), contact: String(m.contact || ''),
    created: String(m.created || ''), picture: m.picture || null, sound: m.sound || null, notes: Array.isArray(m.notes) ? m.notes.map(String) : [], files: rows,
  };
}

async function compare(m, open, signal, onProgress) {
  const total = m.files.reduce((n, f) => n + f.bytes, 0) || 1;
  let done = 0; const rows = [];
  for (const f of m.files) {
    const row = { name: f.name, bytes: f.bytes, ok: false, reason: 'missing' };
    const src = await open(f);
    if (src) {
      try {
        if (src.size !== f.bytes) row.reason = 'wrong size';
        else {
          const h = await hashRange(src.fh, src.start, src.size, { signal, onBytes: (n) => { done += n; onProgress(done / total); } });
          row.ok = h.sha256 === f.sha256; row.reason = row.ok ? '' : 'contents differ';
        }
      } catch (err) { if (err.cancelled) throw err; row.reason = err.message; } finally { if (src.close) await src.fh.close(); }
    }
    rows.push(row);
  }
  return result(m, rows);
}

async function checkZip(file, signal, onProgress) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const entries = await listZip(fh);
    const rec = entries.find((e) => /^([^/]+\/)?delivery\.json$/.test(e.name));
    if (!rec) throw new Error('This zip was not made by the Delivery Tool: it has no delivery record.');
    if (rec.method !== 0 || rec.size > LIMIT) throw new Error('This zip was packed again by another program. Unzip it, then check the folder instead.');
    const root = rec.name.slice(0, -'delivery.json'.length);
    const m = parseManifest((await readAt(fh, await dataStart(fh, rec), rec.size)).toString('utf8'));
    return await compare(m, async (f) => {
      const e = entries.find((x) => x.name === root + f.name);
      return e && e.method === 0 ? { fh, start: await dataStart(fh, e), size: e.size } : null;
    }, signal, onProgress);
  } finally { await fh.close(); }
}

async function checkFolder(dir, signal, onProgress) {
  const rec = path.join(dir, 'delivery.json');
  const st = await fs.promises.stat(rec).catch(() => null);
  if (!st || st.size > LIMIT) throw new Error('This folder has no delivery record. Choose the folder that holds "delivery.json".');
  const m = parseManifest(await fs.promises.readFile(rec, 'utf8'));
  return compare(m, async (f) => {
    const p = path.join(dir, ...f.name.split('/'));
    const s = await fs.promises.lstat(p).catch(() => null);
    if (!s || !s.isFile()) return null;
    return { fh: await fs.promises.open(p, 'r'), start: 0, size: s.size, close: true };
  }, signal, onProgress);
}

module.exports = { checkDelivery, parseManifest, safeName };
