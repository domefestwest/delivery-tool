/** settings.js: remembers the artist's name, contact and last folder on this computer. Nothing else. */
const fs = require('fs');
const path = require('path');

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const clean = (v) => ({ artist: text(v && v.artist, 200), contact: text(v && v.contact, 200), outputDir: text(v && v.outputDir, 2000) });

function load(dir) {
  try { return clean(JSON.parse(fs.readFileSync(path.join(dir, 'delivery-settings.json'), 'utf8'))); } catch (_) { return clean(null); }
}
function save(dir, v) {
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'delivery-settings.json'), JSON.stringify(clean(v), null, 2)); } catch (_) { /* a forgotten name is not worth an error */ }
}
module.exports = { load, save, clean };
