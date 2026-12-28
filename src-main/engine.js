/**
 * engine.js: the only place that starts FFmpeg or FFprobe.
 * Arguments are always a list (never a shell command line), stdin is closed so
 * FFmpeg can never sit waiting for an answer, and every run can be cancelled.
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { binaryName } = require('./platform');

let engineDir = null;

/** Folder name for this computer. Windows on Arm runs the x64 engine through emulation. */
function engineFolder(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'win-x64';
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  return 'linux-x64';
}

function setEngineDir(dir) { engineDir = dir; }

function binary(name) {
  const p = path.join(engineDir, binaryName(name));
  if (!fs.existsSync(p)) {
    throw new Error('The video engine is missing from this copy of the app. Please download and install it again.');
  }
  return p;
}

class CancelledError extends Error {
  constructor() { super('Cancelled'); this.name = 'CancelledError'; this.cancelled = true; }
}

function run(name, args, { signal, onStdoutLine, collect = false, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new CancelledError());
    const child = spawn(binary(name), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let stderr = '';
    let pending = '';
    const chunks = [];
    let size = 0;
    let tooBig = false;
    const abort = () => { child.kill(process.platform === 'win32' ? undefined : 'SIGKILL'); };
    if (signal) signal.addEventListener('abort', abort, { once: true });

    child.stdout.on('data', (buf) => {
      if (collect) {
        size += buf.length;
        if (size > maxBuffer) { tooBig = true; child.kill(); return; }
        chunks.push(buf);
      }
      if (onStdoutLine) {
        pending += buf.toString('utf8');
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        lines.forEach(onStdoutLine);
      }
    });
    // Keep only the tail: a damaged source can print millions of lines.
    child.stderr.on('data', (buf) => { stderr = (stderr + buf.toString('utf8')).slice(-64 * 1024); });
    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', abort);
      reject(new Error(`The video engine could not start: ${err.message}`));
    });
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', abort);
      if (signal && signal.aborted) return reject(new CancelledError());
      if (tooBig) return reject(new Error('The video engine returned more data than expected.'));
      if (code !== 0) {
        const err = new Error(explain(stderr, code));
        err.detail = [`${name} stopped with code ${exitCode(code)}`, ...stderr.trim().split('\n').slice(-12)].join('\n').trim();
        return reject(err);
      }
      resolve({ stdout: collect ? Buffer.concat(chunks) : null, stderr });
    });
  });
}

/** Windows reports crashes as large numbers that are only recognisable in hexadecimal. Pure. */
const exitCode = (code) => (typeof code === 'number' && (code < 0 || code > 255) ? `0x${(code >>> 0).toString(16).toUpperCase()}` : String(code));

/** Turn the common engine failures into something an artist can act on. */
function explain(stderr, code = 1) {
  if ((code >>> 0) === 0xC0000135) return 'Part of the video engine is missing from this computer. This is a fault in the app, not in your film. Please contact us.';
  if (/No space left on device|ENOSPC|not enough space/i.test(stderr)) return 'The drive ran out of space.';
  if (/Permission denied|Access is denied|Operation not permitted/i.test(stderr)) {
    return 'The app was not allowed to read or write one of the files. Check the folder permissions, or choose another folder.';
  }
  if (/moov atom not found|Invalid data found|Truncated|partial file/i.test(stderr)) {
    return 'This file looks damaged or incomplete. Try copying or exporting it again.';
  }
  if (/Input\/output error/i.test(stderr)) return 'The drive stopped responding while reading or writing.';
  return 'The video engine stopped with an error.';
}

/** Plain words for file errors from the drive itself. Pure. */
function plainError(err) {
  const known = {
    ENOSPC: 'The drive ran out of space.',
    EFBIG: 'The chosen drive cannot hold files this large. Drives formatted as FAT32 stop at 4 GB. Choose another drive, or format it as exFAT.',
    EACCES: 'The app was not allowed to read or write one of the files. Check the folder permissions, or choose another folder.',
    EPERM: 'The app was not allowed to read or write one of the files. Check the folder permissions, or choose another folder.',
    EROFS: 'The chosen drive is read-only. Choose another one.',
    EIO: 'The drive stopped responding while reading or writing.',
    ENOENT: 'A file or folder could not be found. It may have been moved, or a drive was disconnected.',
    EBUSY: 'Another program is using one of the files. Close it, then try again.',
  };
  return known[err.code] || err.message || 'Something went wrong.';
}

const ffmpeg = (args, opts) => run('ffmpeg', ['-hide_banner', '-nostdin', ...args], opts);

async function ffprobeJson(args, opts) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-of', 'json', ...args], { ...opts, collect: true });
  return JSON.parse(stdout.toString('utf8'));
}

/**
 * Run FFmpeg with machine-readable progress on stdout.
 * onProgress receives { frame, seconds, fps }.
 */
function ffmpegWithProgress(args, { onProgress, ...opts } = {}) {
  const state = { frame: 0, seconds: 0, fps: 0 };
  return ffmpeg(['-progress', 'pipe:1', '-stats_period', '0.5', '-nostats', ...args], {
    ...opts,
    onStdoutLine: (line) => {
      const eq = line.indexOf('=');
      const key = line.slice(0, eq);
      const value = line.slice(eq + 1).trim();
      if (key === 'frame') state.frame = parseInt(value, 10) || 0;
      else if (key === 'fps') state.fps = parseFloat(value) || 0;
      else if (key === 'out_time_us' && value !== 'N/A') state.seconds = Math.max(0, parseInt(value, 10) / 1e6) || 0;
      else if (key === 'progress' && onProgress) onProgress({ ...state });
    },
  });
}

module.exports = { engineFolder, setEngineDir, ffmpeg, ffprobeJson, ffmpegWithProgress, CancelledError, explain, plainError };
