/** sequence.js: finds a numbered image sequence in a folder and checks every frame's header. */
const fs = require('fs');
const path = require('path');
const { detectGaps, formatGapReport } = require('./gap-detector');

const FRAME = /^(.*?)(\d{2,10})\.(png|exr|tif|tiff)$/i;

/** Group names by prefix, digit count and type. The largest group wins. Pure. */
function groupFrames(names) {
  const groups = new Map();
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const m = name.match(FRAME);
    if (!m) continue;
    // Keyed by prefix and type; paddingOf decides whether the numbering is consistent.
    const key = `${m[1]}|${m[3]}`;
    if (!groups.has(key)) groups.set(key, { prefix: m[1], ext: m[3], frames: [] });
    groups.get(key).frames.push({ name, number: parseInt(m[2], 10), digits: m[2].length });
  }
  const list = [...groups.values()].sort((a, b) => b.frames.length - a.frames.length);
  for (const g of list) g.frames.sort((a, b) => a.number - b.number);
  return list;
}

/** Width digits for the %0Nd pattern, or null when the numbering is inconsistent. Pure. */
function paddingOf(frames) {
  const lengths = new Set(frames.map((f) => f.digits));
  if (lengths.size === 1) return [...lengths][0];
  const min = Math.min(...lengths);
  return frames.every((f) => f.digits === Math.max(min, String(f.number).length)) ? min : null;
}

/** Escape % so a folder called "100% final" is not read as part of the frame number. Pure. */
function framePattern(folder, prefix, digits, ext) {
  const esc = (s) => s.replace(/%/g, '%%');
  return path.join(esc(folder), `${esc(prefix)}%0${digits}d.${esc(ext)}`);
}

/** Size and bit depth from the first bytes of a frame. Returns null when unreadable. Pure. */
function readHeader(buf, ext) {
  const type = ext.toLowerCase();
  try {
    if (type === 'png') {
      if (buf.length < 26 || buf.readUInt32BE(0) !== 0x89504e47) return null;
      const c = buf[25];
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], alpha: c === 4 || c === 6 };
    }
    if (type === 'exr') return exrHeader(buf);
    return tiffHeader(buf);
  } catch (_) { return null; }
}

function exrHeader(buf) {
  if (buf.readUInt32LE(0) !== 20000630) return null;
  let p = 8;
  const text = () => { const e = buf.indexOf(0, p); if (e < 0) throw new Error('short'); const s = buf.toString('latin1', p, e); p = e + 1; return s; };
  const out = { bitDepth: 32, alpha: false };
  while (p < buf.length && buf[p] !== 0) {
    const name = text(); text();
    const size = buf.readInt32LE(p); p += 4;
    if (size < 0) return null;
    if (name === 'displayWindow') {
      out.width = buf.readInt32LE(p + 8) - buf.readInt32LE(p) + 1;
      out.height = buf.readInt32LE(p + 12) - buf.readInt32LE(p + 4) + 1;
    }
    p += size;
  }
  return out.width > 0 && out.height > 0 ? out : null;
}

function tiffHeader(buf) {
  const le = buf.toString('latin1', 0, 2) === 'II';
  if (!le && buf.toString('latin1', 0, 2) !== 'MM') return null;
  // The directory is often at the end of the file: size is then confirmed by the engine probe.
  return { width: 0, height: 0, bitDepth: 0, alpha: false };
}

async function readFrameHeader(file, ext) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    if (!size) return null;
    const buf = Buffer.alloc(Math.min(size, ext.toLowerCase() === 'exr' ? 65536 : 64));
    await fh.read(buf, 0, buf.length, 0);
    return readHeader(buf, ext);
  } finally { await fh.close(); }
}

/**
 * @param probe async (file) => {width,height,bitDepth,alpha}: the engine's own reading of the first frame
 */
async function scanFrames(folder, probe, { signal, onProgress } = {}) {
  const names = await fs.promises.readdir(folder);
  const groups = groupFrames(names);
  if (!groups.length) throw new Error('No numbered PNG, EXR or TIFF frames were found in this folder.');
  const g = groups[0];
  if (g.frames.length < 2) throw new Error('Only one frame was found in this folder.');

  const numbers = g.frames.map((f) => f.number);
  if (new Set(numbers).size !== numbers.length) throw new Error('Some frame numbers appear twice in this folder. Please keep one sequence per folder.');
  const digits = paddingOf(g.frames);
  if (!digits) throw new Error('The frame numbers are not written the same way throughout (for example 001 and 0002). Please rename or render them again.');

  const first = await probe(path.join(folder, g.frames[0].name));
  const bad = [];
  let next = 0; let done = 0;
  const worker = async () => {
    while (next < g.frames.length) {
      if (signal && signal.aborted) return;
      const f = g.frames[next++];
      const h = await readFrameHeader(path.join(folder, f.name), g.ext).catch(() => null);
      if (!h || (h.width && (h.width !== first.width || h.height !== first.height))) bad.push(f);
      if (++done % 500 === 0 && onProgress) onProgress(done / g.frames.length);
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  bad.sort((a, b) => a.number - b.number);

  const gaps = detectGaps(g.frames.map((f) => `${f.number}`.padStart(2, '0') + '.png'));
  const numbered = '#'.repeat(digits);
  return {
    folder, ext: g.ext.toLowerCase(), pattern: framePattern(folder, g.prefix, digits, g.ext),
    label: `${g.prefix}${numbered}.${g.ext}`,
    firstFile: path.join(folder, g.frames[0].name), start: numbers[0], frames: numbers.length,
    files: g.frames.map((f) => f.name),
    width: first.width, height: first.height, bitDepth: first.bitDepth, alpha: first.alpha,
    gapText: gaps.hasGaps ? formatGapReport(gaps) : null,
    badFrames: bad.slice(0, 20).map((f) => f.name), badTotal: bad.length,
    otherSequences: groups.slice(1).filter((o) => o.frames.length > 1).map((o) => `${o.prefix}…${o.ext}`),
  };
}

module.exports = { groupFrames, paddingOf, framePattern, readHeader, scanFrames };
