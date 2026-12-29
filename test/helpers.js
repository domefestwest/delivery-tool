const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process'); const crypto = require('crypto');
const engine = require('../src-main/engine');
const real = require('../src-main/spec');

const dir = process.env.ENGINE_DIR || path.join(__dirname, '..', 'engine', 'bin', engine.engineFolder());
engine.setEngineDir(dir);
const exe = (n) => path.join(dir, process.platform === 'win32' ? `${n}.exe` : n);
const ff = (...a) => execFileSync(exe('ffmpeg'), ['-v', 'error', '-nostdin', '-y', ...a], { maxBuffer: 1 << 30 });
const probe = (f) => JSON.parse(execFileSync(exe('ffprobe'), ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', f]));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
/** Unzips with what the computer itself provides, never with our own code. */
function unzip(zip, to) {
  fs.mkdirSync(to, { recursive: true });
  if (process.platform === 'win32') {
    const env = { ...process.env, Z: zip, T: to };
    for (const k of Object.keys(env)) if (/^psmodulepath$/i.test(k)) delete env[k]; // PowerShell 7's modules break Windows PowerShell
    execFileSync('powershell', ['-NoProfile', '-Command', "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:Z -DestinationPath $env:T"], { env, stdio: 'inherit' });
  } else if (process.platform === 'darwin') execFileSync('ditto', ['-xk', zip, to], { stdio: 'inherit' });
  else execFileSync('unzip', ['-q', zip, '-d', to], { stdio: 'inherit' });
}
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dt-'));
/** Same rules, but small pictures are allowed so the tests run quickly. */
const small = { ...real, minSize: 128, preset: 'ultrafast', x265Params: 'bframes=2' };

/** Uncompressed half-float EXR with four vertical patches of linear light. */
function writeExr(file, size, values) {
  const half = (f) => { if (!f) return 0; const e = Math.floor(Math.log2(f)); return ((e + 15) << 10) | Math.round((f / 2 ** e - 1) * 1024); };
  const attr = (n, t, d) => { const l = Buffer.alloc(4); l.writeInt32LE(d.length); return Buffer.concat([Buffer.from(`${n}\0${t}\0`), l, d]); };
  const box = Buffer.alloc(16); box.writeInt32LE(size - 1, 8); box.writeInt32LE(size - 1, 12);
  const one = Buffer.alloc(4); one.writeFloatLE(1);
  const ch = Buffer.concat([...['B', 'G', 'R'].map((c) => Buffer.from([c.charCodeAt(0), 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])), Buffer.from([0])]);
  const head = Buffer.concat([Buffer.from([0x76, 0x2f, 0x31, 1, 2, 0, 0, 0]), attr('channels', 'chlist', ch), attr('compression', 'compression', Buffer.from([0])), attr('dataWindow', 'box2i', box), attr('displayWindow', 'box2i', box), attr('lineOrder', 'lineOrder', Buffer.from([0])), attr('pixelAspectRatio', 'float', one), attr('screenWindowCenter', 'v2f', Buffer.alloc(8)), attr('screenWindowWidth', 'float', one), Buffer.from([0])]);
  const row = Buffer.alloc(size * 6);
  for (let c = 0; c < 3; c++) for (let x = 0; x < size; x++) row.writeUInt16LE(half(values[Math.floor((x * 4) / size)]), (c * size + x) * 2);
  const table = Buffer.alloc(size * 8); const rows = [];
  for (let y = 0; y < size; y++) { table.writeBigUInt64LE(BigInt(head.length + table.length + y * (8 + row.length)), y * 8); const h = Buffer.alloc(8); h.writeInt32LE(y); h.writeInt32LE(row.length, 4); rows.push(h, row); }
  fs.writeFileSync(file, Buffer.concat([head, table, ...rows]));
}

/** 10-bit luma at the middle of each of the four patches. */
function patches(file, size) {
  const d = ff('-i', file, '-frames:v', '1', '-pix_fmt', 'yuv420p10le', '-f', 'rawvideo', '-');
  return [1, 3, 5, 7].map((n) => d.readUInt16LE(((size / 2) * size + Math.floor((n * size) / 8)) * 2));
}
const near = (a, b, t = 4) => a.every((v, i) => Math.abs(v - b[i]) <= t);

/** Six mono tones, each 3 dB quieter than the last, so the channel order can be read from the levels. */
function tones(folder, { rate = 48000, seconds = 2 } = {}) {
  return ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'].map((c, i) => {
    const f = path.join(folder, `tone_${c}.wav`);
    ff('-f', 'lavfi', '-i', `sine=f=${c === 'LFE' ? 50 : 300 + i * 100}:r=${rate}:d=${seconds},volume=${12 - 3 * i}dB`, '-c:a', 'pcm_s24le', f);
    return f;
  });
}
const inOrder = (levels) => levels.channels.every((c, i, a) => i === 0 || Math.abs(a[i - 1].rms - c.rms - 3) < 0.2);

module.exports = { unzip, ff, probe, sha, temp, small, real, writeExr, patches, near, tones, inOrder, exe };
