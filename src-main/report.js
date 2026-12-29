/** report.js: the two delivery records. Neither holds folder paths or anything about the computer. Pure. */
const { formatBytes } = require('./utils');

const clock = (s) => {
  const t = Math.round(s);
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

/** delivery.json: read back by the festival's "check a delivery" screen. */
function buildManifest(d) {
  return {
    format: 'dome-delivery', version: 1, tool: d.toolVersion, created: d.created,
    festival: d.festival, film: d.film, artist: d.artist, contact: d.contact || '',
    picture: d.picture, sound: d.sound, notes: d.notes,
    files: d.files, // [{ name, bytes, sha256, md5 }]
  };
}

function db(v, unit) { return Number.isFinite(v) ? `${v.toFixed(1)} ${unit}` : 'silent'; }

function buildReport(m) {
  const L = [];
  const row = (k, v) => L.push(`${`${k}:`.padEnd(18)}${v}`);
  L.push(`${m.festival}: film delivery`, '='.repeat(60), '');
  row('Film', m.film); row('Artist', m.artist || '(not given)'); if (m.contact) row('Contact', m.contact);
  row('Prepared', m.created); row('Delivery Tool', m.tool);
  L.push('', 'PICTURE');
  row('File', m.picture.file); row('Size', `${m.picture.size} x ${m.picture.size}`); row('Frame rate', `${m.picture.fps} fps`);
  row('Length', `${clock(m.picture.seconds)} (${m.picture.frames} frames)`); row('Format', m.picture.format);
  row('How', m.picture.passed ? "The artist's own H.265 file, unchanged" : `Encoded by this tool from ${m.picture.from}`);
  if (m.picture.color) row('Color', m.picture.color);
  L.push('', 'SOUND');
  if (!m.sound) L.push('This film has no sound. The artist confirmed this.');
  else {
    row('File', m.sound.file); row('Format', `${m.sound.layout}, 48 kHz, 24-bit WAV`);
    if (m.sound.layout === '5.1') row('Channel order', 'L, R, C, LFE, Ls, Rs');
    row('Length', clock(m.sound.seconds)); row('Loudness', db(m.sound.lufs, 'LUFS'));
    if (m.sound.channels) for (const c of m.sound.channels) row(`  ${c.name}`, `peak ${db(c.peak, 'dB')}, average ${db(c.rms, 'dB')}`);
    if (m.sound.backup) L.push('The "backup channels" folder holds the same sound as six mono files.');
  }
  if (m.notes.length) { L.push('', 'NOTES'); m.notes.forEach((n) => L.push(`- ${n}`)); }
  L.push('', 'FILES AND CHECKSUMS');
  m.files.forEach((f) => L.push(f.name, `  ${formatBytes(f.bytes)}`, `  MD5      ${f.md5}`, `  SHA-256  ${f.sha256}`));
  L.push('');
  return L.join('\r\n'); // readable in every version of Notepad
}

/** checksums.md5: the standard format, so any MD5 program can check an unzipped delivery. */
const buildMd5List = (files) => files.map((f) => `${f.md5}  ${f.name}\n`).join('');

module.exports = { buildMd5List, buildManifest, buildReport, clock };
