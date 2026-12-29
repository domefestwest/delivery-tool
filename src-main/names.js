/** names.js: file and folder names that are safe on macOS, Windows and in FFmpeg. Pure. */

/** "Été à la mer!" becomes "Ete_a_la_mer". Returns '' when no Latin letters or digits remain. */
function safeTitle(title) {
  return String(title || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[łŁ]/g, 'l')
    .replace(/[^A-Za-z0-9-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 60).replace(/[_-]+$/, '');
}

const packageName = (title, code) => `${safeTitle(title)}_${code}`;
/** Size and frame rate are in the name because the theater sorts incoming files by them. */
const videoName = (title, code, size, fps, ext = '.mp4') =>
  `${packageName(title, code)}_${size}x${size}_${fps}fps${ext.toLowerCase()}`;
const audioName = (title, code, layout) => `${packageName(title, code)}_${layout}.wav`;

module.exports = { safeTitle, packageName, videoName, audioName };
