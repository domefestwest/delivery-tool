/**
 * main.js: windows, menus and the bridge to the delivery code in src-main.
 *
 * The screens run sandboxed with no network. They never hand over file paths:
 * a path comes from a system dialog or a dropped file, and stays here.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, powerSaveBlocker, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const spec = require('./src-main/spec');
const engine = require('./src-main/engine');
const picture = require('./src-main/picture');
const audio = require('./src-main/audio');
const { inspectVideo, inspectFrames, inspectSound } = require('./src-main/inspect');
const { deliver } = require('./src-main/deliver');
const { checkDelivery } = require('./src-main/check');
const settings = require('./src-main/settings');
const { selfTest } = require('./src-main/selftest');

const { version: VERSION } = require('./package.json');
const APP = 'Dome Fest West Delivery Tool';
const RELEASES = 'https://github.com/domefestwest/delivery-tool/releases';
const PAGE = path.join(__dirname, 'build', 'index.html');

engine.setEngineDir(app.isPackaged ? path.join(process.resourcesPath, 'engine') : path.join(__dirname, 'engine', 'bin', engine.engineFolder()));
app.enableSandbox();

let win = null;
let picked = null; // { source, verdict, previewed }
let sound = null; // the last good result of inspectSound
let six = Array(6).fill(null);
let saved = null;
let job = null; // AbortController while a delivery runs
let looking = null; // AbortController while files are being inspected
let lastZip = null;

const send = (channel, value) => { if (win && !win.isDestroyed()) win.webContents.send(channel, value); };
const failure = (err) => ({ error: err.cancelled ? 'Cancelled' : engine.plainError(err), cancelled: Boolean(err.cancelled), detail: err.detail || (err.code ? `${err.code} ${err.syscall || ''}`.trim() : ''), kept: err.kept ? path.basename(err.kept) : '' });

/** Every request is checked to come from our own page, and errors become plain messages. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, arg) => {
    if (!event.senderFrame || event.senderFrame !== win?.webContents.mainFrame || !event.senderFrame.url.startsWith(pathToFileURL(PAGE).href)) return { error: 'Not allowed' };
    try { return (await fn(arg)) ?? null; } catch (err) { return failure(err); }
  });
}

/** Open a file picker in the folder the last one was used in, so an artist does not have to find it again. */
let lastFolder;
async function choose(options) {
  const r = await dialog.showOpenDialog(win, { defaultPath: lastFolder, ...options });
  if (r.canceled || !r.filePaths.length) return [];
  if (!options.defaultPath) lastFolder = path.dirname(r.filePaths[0]); // the save folder is remembered on its own
  return r.filePaths;
}

const viewPicture = () => {
  if (!picked) return null;
  const { source: s, verdict: v } = picked;
  return {
    kind: s.kind, name: s.name, width: s.width, height: s.height, frames: s.frames, label: s.kind === 'frames' ? `${s.ext.toUpperCase()} frames` : s.codecLabel,
    bitDepth: s.bitDepth, seconds: s.duration || 0, bytes: s.bytes, hasSound: Boolean(s.audio && s.audio.length), needsApproval: picture.needsApproval(s), ...v,
  };
};

async function look(target) {
  if (job) throw new Error('Please wait for the current delivery to finish.');
  if (looking) looking.abort();
  const mine = looking = new AbortController();
  picked = null;
  try {
    const stat = await fs.promises.stat(target);
    const opts = { signal: mine.signal, onProgress: (f) => send('picture:scan', f) };
    const found = stat.isDirectory() ? await inspectFrames(target, spec, opts) : await inspectVideo(target, spec, opts);
    if (mine.signal.aborted) return null;
    picked = { ...found, previewed: false };
    return viewPicture();
  } finally { if (looking === mine) looking = null; }
}

const viewSound = (r) => (r.ok
  ? { ok: true, layout: r.plan.layout, seconds: r.plan.duration, levels: { lufs: Number.isFinite(r.levels.lufs) ? r.levels.lufs : null, channels: r.levels.channels.map((c) => ({ name: c.name, peak: Number.isFinite(c.peak) ? c.peak : null })) }, warnings: r.warnings }
  : { ok: false, message: r.message });

async function useSound(choice) {
  sound = null;
  const r = await inspectSound(choice, spec);
  if (r.ok) sound = r;
  return viewSound(r);
}
const sixView = async () => ({ channels: six.map((f) => (f ? path.basename(f) : null)), ...(six.every(Boolean) ? await useSound({ kind: 'six', files: six }) : { ok: false }) });
const SOUND_FILES = [{ name: 'Sound', extensions: ['wav', 'aif', 'aiff', 'flac', 'caf', 'w64', 'mov', 'mp4', 'm4a'] }];

handle('app:info', () => ({
  version: VERSION, festival: spec.festival, code: spec.code, contact: spec.contact, frameRates: spec.frameRates, minSize: spec.minSize, maxSize: spec.maxSize,
  targetLufs: spec.targetLufs, channels: audio.CHANNELS, settings: { artist: saved.artist, contact: saved.contact, output: saved.outputDir }, platform: process.platform,
}));

handle('picture:pick', async (kind) => {
  const [p] = await choose(kind === 'frames'
    ? { title: 'Choose the folder that holds your frames', properties: ['openDirectory'] }
    : { title: 'Choose your finished film', properties: ['openFile'], filters: [{ name: 'Video', extensions: ['mov', 'mp4', 'm4v', 'mkv', 'mxf', 'avi'] }] });
  return p ? look(p) : null;
});
handle('picture:drop', (p) => {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('That could not be opened. Try the buttons instead.');
  lastFolder = path.dirname(p);
  return look(p);
});
handle('picture:clear', () => { if (looking) looking.abort(); picked = null; sound = null; });
handle('picture:preview', async (at) => {
  if (!picked) throw new Error('Choose your film first.');
  const mine = picked;
  const image = await picture.preview(mine.source, mine.verdict.size || mine.source.width, Math.min(1, Math.max(0, Number(at) || 0)));
  mine.previewed = true;
  return { image };
});

handle('sound:pick', async (kind) => {
  if (kind === 'none') { sound = null; return { ok: true, none: true }; }
  if (kind === 'embedded') { if (!picked) throw new Error('Choose your film first.'); return useSound({ kind: 'embedded', source: picked.source }); }
  if (kind === 'six-reset') { six = Array(6).fill(null); sound = null; return sixView(); }
  if (kind === 'six') {
    const files = await choose({ title: 'Choose the six mono files', properties: ['openFile', 'multiSelections'], filters: SOUND_FILES });
    if (!files.length) return null;
    const next = Array(6).fill(null);
    for (const f of files) { const i = audio.CHANNELS.indexOf(audio.guessChannel(f)); if (i >= 0 && !next[i]) next[i] = f; }
    six = next; sound = null;
    return sixView();
  }
  const [file] = await choose({ title: 'Choose your sound file', properties: ['openFile'], filters: SOUND_FILES });
  return file ? { name: path.basename(file), ...(await useSound({ kind: 'file', file })) } : null;
});
handle('sound:channel', async (i) => {
  if (!Number.isInteger(i) || i < 0 || i > 5) throw new Error('Unknown channel');
  const [file] = await choose({ title: `Choose the ${audio.CHANNELS[i]} file`, properties: ['openFile'], filters: SOUND_FILES });
  if (!file) return null;
  six[i] = file; sound = null;
  return sixView();
});

handle('output:pick', async () => {
  const [dir] = await choose({ title: 'Choose where to save the delivery', defaultPath: saved.outputDir, properties: ['openDirectory', 'createDirectory'] });
  if (dir) { saved.outputDir = dir; settings.save(app.getPath('userData'), saved); }
  return { output: saved.outputDir };
});

handle('job:start', async (o) => {
  if (job) throw new Error('A delivery is already running.');
  if (!picked || picked.verdict.decision === 'stop') throw new Error('Choose a film that can be delivered first.');
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const title = str(o?.title, 200); const artist = str(o?.artist, 200); const contact = str(o?.contact, 200);
  if (!title) throw new Error('Please enter the film title.');
  const { source, verdict } = picked;
  const fps = source.kind === 'frames' ? Number(o.fps) : verdict.fps;
  if (!spec.frameRates.includes(fps)) throw new Error('Please choose the frame rate of your film.');
  if (picture.needsApproval(source) && !(picked.previewed && o.approved === true)) throw new Error('Please look at the preview and confirm the colors first.');
  if (o.noSound !== true && !sound) throw new Error('Please choose the sound for your film.');
  if (!saved.outputDir || !fs.existsSync(saved.outputDir)) throw new Error('Please choose where to save the delivery.');
  saved = { ...saved, artist, contact }; settings.save(app.getPath('userData'), saved);

  job = new AbortController();
  const awake = powerSaveBlocker.start('prevent-app-suspension');
  let last = 0;
  try {
    let encoder = 'cpu';
    const notes = [...verdict.warnings, ...(o.noSound === true ? [] : sound.warnings)];
    if (verdict.decision === 'encode' && o.fast === true) {
      encoder = await picture.findGraphicsEncoder(verdict.size, fps, spec, { signal: job.signal }) || 'cpu';
      if (encoder === 'cpu') notes.push('The graphics card in this computer could not be used, so the standard method was used.');
      else notes.push('Encoded with the graphics card.');
    }
    const r = await deliver({ title, artist, contact, source: source.kind === 'frames' ? { ...source, duration: source.frames / fps } : source, decision: verdict.decision, fps, size: verdict.size, sound: o.noSound === true ? null : sound, encoder, outputDir: saved.outputDir, notes }, {
      spec, toolVersion: VERSION, signal: job.signal,
      onProgress: (p) => { const now = Date.now(); if (now - last < 200 && p.fraction > 0 && p.fraction < 1) return; last = now; send('job:progress', p); if (win) win.setProgressBar(p.phase === 'picture' ? p.fraction : 2); },
    });
    lastZip = r.zip;
    return { zip: path.basename(r.zip), folder: path.basename(path.dirname(r.zip)), bytes: r.zipBytes, passed: r.manifest.picture.passed, notes: r.notes };
  } finally {
    powerSaveBlocker.stop(awake); job = null;
    if (win && !win.isDestroyed()) { win.setProgressBar(-1); if (!win.isFocused()) win.flashFrame(true); }
  }
});
handle('job:cancel', () => { if (job) job.abort(); });
handle('job:reveal', () => { if (lastZip) shell.showItemInFolder(lastZip); });

handle('check:pick', async (kind) => {
  const [p] = await choose(kind === 'folder' ? { title: 'Choose a delivery folder', properties: ['openDirectory'] } : { title: 'Choose a delivery zip', properties: ['openFile'], filters: [{ name: 'Delivery zip', extensions: ['zip'] }] });
  return p ? { name: path.basename(p), ...(await checkDelivery(p, { onProgress: (f) => send('check:progress', f) })) } : null;
});

handle('open:contact', () => shell.openExternal(`mailto:${spec.contact}?subject=${encodeURIComponent(`${spec.code} film delivery`)}`));
handle('open:downloads', () => shell.openExternal(RELEASES));

async function runSelfTest() {
  const r = await selfTest(spec, VERSION);
  dialog.showMessageBox(win, { title: APP, type: r.ok ? 'info' : 'error', message: r.ok ? 'Everything works on this computer.' : 'The self-test did not pass.', detail: r.ok ? 'A small test film was encoded, packaged and checked.' : `${r.error}\n\n${r.detail}\n\nPlease send this to ${spec.contact}.`.slice(0, 2000) });
}

function menu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ label: 'New delivery', click: () => { if (!job) send('menu', 'new'); } }, { label: 'Check a received delivery…', click: () => { if (!job) send('menu', 'check'); } }, { type: 'separator' }, { role: mac ? 'close' : 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'help', submenu: [{ label: 'Run a self-test', click: runSelfTest }, { label: 'Look for a newer version', click: () => shell.openExternal(RELEASES) }, { label: `Contact ${spec.festival}`, click: () => shell.openExternal(`mailto:${spec.contact}`) }] },
  ]));
}

function lockDown() {
  const s = session.defaultSession;
  // The app never uses the internet. Links open in the person's own browser.
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|devtools|blob):/.test(d.url) }));
  s.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  s.setPermissionCheckHandler(() => false);
}
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('will-attach-webview', (e) => e.preventDefault());
});

function openWindow() {
  win = new BrowserWindow({
    width: 860, height: 920, minWidth: 560, minHeight: 560, show: false, backgroundColor: '#1a1a1a', title: APP,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  win.on('close', (e) => {
    if (!job) return;
    const stay = dialog.showMessageBoxSync(win, { title: APP, type: 'warning', buttons: ['Keep working', 'Stop and quit'], defaultId: 0, cancelId: 0, message: 'Your delivery is not finished.', detail: 'If you quit now, the unfinished files are removed and you will need to start again. Your original film is not affected.' }) === 0;
    e.preventDefault();
    if (!stay && job) { job.abort(); const t = setInterval(() => { if (!job) { clearInterval(t); app.quit(); } }, 100); }
  });
  win.on('closed', () => { win = null; });
  win.loadFile(PAGE);
}

if (process.argv.includes('--self-test')) {
  app.whenReady().then(() => selfTest(spec, VERSION)).then((r) => {
    const at = process.argv.find((a) => a.startsWith('--self-test-result='));
    if (at) fs.writeFileSync(at.slice('--self-test-result='.length), JSON.stringify(r));
    console.log(JSON.stringify(r)); app.exit(r.ok ? 0 : 1);
  });
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    saved = settings.load(app.getPath('userData'));
    if (!saved.outputDir || !fs.existsSync(saved.outputDir)) saved.outputDir = app.getPath('desktop');
    lockDown(); menu(); openWindow();
  });
}
