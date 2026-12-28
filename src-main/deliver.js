/**
 * deliver.js: runs one delivery from start to finish. No Electron here, so the
 * same code is exercised by the command-line tests on Mac and Windows.
 *
 *   sound -> picture (encode, or nothing for a ready file) -> zip -> read the zip back
 *
 * Rules: never change or overwrite an artist's file. Only files made by this run
 * are ever cleaned up. The zip appears under its real name only after it checks out.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const names = require('./names');
const audio = require('./audio');
const picture = require('./picture');
const { classifyVideo } = require('./classify');
const { readVideo, readAudio, countFrames } = require('./probe');
const { ZipWriter, listZip, dataStart, hashRange } = require('./zip');
const { buildManifest, buildReport, buildMd5List } = require('./report');
const { getDiskSpace } = require('./disk-space');
const { formatBytes } = require('./utils');
const { CancelledError } = require('./engine');

/** A generous guess at the encoded size: about 0.08 bits for every pixel. Pure. */
const estimateEncode = (size, frames) => (size * size * frames * 0.08) / 8;

/** Bytes needed on the output drive. An encode exists twice: as a file and in the zip. Pure. */
function spaceNeeded(job) {
  const seconds = job.sound ? job.sound.plan.duration : 0;
  const wav = seconds * 48000 * 3 * (job.sound && job.sound.plan.layout === '5.1' ? 12 : 2) * 2;
  const pic = job.decision === 'pass' ? job.source.bytes : estimateEncode(job.size, job.source.frames) * 2;
  return Math.ceil(wav + pic + 200e6);
}

async function freshFolder(parent, base) {
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? base : `${base}_v${n}`;
    if (fs.existsSync(path.join(parent, `${name}.zip`))) continue;
    try { await fs.promises.mkdir(path.join(parent, name)); return name; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  throw new Error('Too many deliveries with this name already exist in this folder.');
}

/** Remove only files this run made, then folders that are empty. */
async function cleanUp(files, folders) {
  for (const f of files) await fs.promises.unlink(f).catch(() => {});
  for (const d of [...folders].reverse()) await fs.promises.rmdir(d).catch(() => {});
}

/**
 * @param job { title, artist, contact, source, decision, fps, size, sound|null, encoder, outputDir, notes }
 *            sound: { plan, levels }
 */
async function deliver(job, { spec, toolVersion, signal, onProgress = () => {} }) {
  const { source, fps, size } = job;
  const base = names.packageName(job.title, spec.code);
  if (!names.safeTitle(job.title)) throw new Error('Please give the film a file name using Latin letters or numbers.');

  const space = await getDiskSpace(job.outputDir);
  const need = spaceNeeded(job);
  if (space.freeBytes != null && space.freeBytes < need) {
    throw new Error(`There is not enough free space. This delivery needs about ${formatBytes(need)}, and the chosen drive has ${formatBytes(space.freeBytes)}.`);
  }

  const folderName = await freshFolder(job.outputDir, base);
  const folder = path.join(job.outputDir, folderName);
  const finalZip = path.join(job.outputDir, `${folderName}.zip`);
  const partZip = `${finalZip}.unfinished`;
  const made = []; const madeFolders = [folder];
  let videoFinished = false;
  let zip = null;
  const at = (phase) => (fraction, extra) => onProgress({ phase, fraction, ...extra });
  const notes = [...(job.notes || [])];

  try {
    // Sound first: it takes a minute, and any trouble shows up before a long encode.
    const items = [];
    let sound = null;
    if (job.sound) {
      const { plan, levels } = job.sound;
      const report = at('sound'); report(0);
      const file = names.audioName(job.title, spec.code, plan.layout);
      const full = path.join(folder, file);
      made.push(full);
      await audio.writeWav(plan, spec, full, (f) => report(f * 0.8), { signal });
      const [got] = await readAudio(full, { signal });
      const channels = plan.layout === '5.1' ? 6 : 2;
      if (got.channels !== channels || got.sampleRate !== spec.sampleRate || got.bits !== 24 || Math.abs(got.duration - plan.duration) > 0.1) {
        throw new Error('The sound file did not come out as expected.');
      }
      items.push({ name: file, full });
      if (plan.layout === '5.1') {
        const dir = path.join(folder, 'backup channels');
        await fs.promises.mkdir(dir); madeFolders.push(dir);
        const outs = audio.CHANNELS.map((c) => path.join(dir, `${base}_${c}.wav`));
        made.push(...outs);
        await audio.writeBackup(full, outs, { signal });
        outs.forEach((o) => items.push({ name: `backup channels/${path.basename(o)}`, full: o }));
      }
      sound = { file, layout: plan.layout, seconds: got.duration, lufs: finite(levels.lufs), channels: levels.channels.map((c) => ({ name: c.name, peak: finite(c.peak), rms: finite(c.rms) })), backup: channels === 6 };
      report(1);
    }

    // Picture
    let videoFile = source.file;
    let seconds = source.duration; let frames = source.frames;
    const passed = job.decision === 'pass';
    const videoName = names.videoName(job.title, spec.code, size, fps, passed ? source.ext : '.mp4');
    let info = source;
    if (passed) {
      at('picture')(0);
      await picture.decodeSamples(source.file, source.duration, { signal });
    } else {
      videoFile = path.join(folder, videoName);
      made.push(videoFile);
      const report = at('picture'); report(0);
      const run = await picture.encode({ source, fps, size, encoder: job.encoder || 'cpu', spec, out: videoFile },
        (p) => report(Math.min(0.99, p.frame / source.frames), { frame: p.frame, frames: source.frames, speed: p.fps }), { signal });
      if (run.stderr.trim()) notes.push('The video engine reported a problem while reading the source. Please watch the finished film all the way through.');
      info = await readVideo(videoFile, { signal });
      const check = classifyVideo(info, spec);
      const count = await countFrames(videoFile, { signal });
      // A rendered sequence must match frame for frame. A video's own frame count can include trimmed frames.
      const allowed = source.kind === 'frames' ? 0 : Math.max(2, source.frames * 0.01);
      if (check.decision !== 'pass' || check.fps !== fps || info.width !== size || !count || Math.abs(count - source.frames) > allowed) {
        const err = new Error('The finished video did not pass its own checks, so it was not packaged.');
        err.detail = `expected ${source.frames} frames at ${size} px, ${fps} fps; got ${count} at ${info.width} px (${check.problems.map((p) => p.code).join(', ') || check.decision})`;
        throw err;
      }
      await picture.decodeSamples(videoFile, info.duration, { signal });
      videoFinished = true;
      if (count !== source.frames) notes.push(`The finished film has ${count} frames. The original lists ${source.frames}.`);
      frames = count; seconds = count / fps;
      report(1);
    }
    items.unshift({ name: videoName, full: videoFile });
    if (sound && Math.abs(sound.seconds - seconds) > 0.5) {
      notes.push(`The sound is ${Math.abs(sound.seconds - seconds).toFixed(1)} seconds ${sound.seconds > seconds ? 'longer' : 'shorter'} than the picture.`);
    }

    // Package
    const total = (await Promise.all(items.map((i) => fs.promises.stat(i.full)))).reduce((n, s) => n + s.size, 0);
    let moved = 0;
    const pack = at('package');
    made.push(partZip);
    zip = await ZipWriter.create(partZip);
    const files = [];
    for (const i of items) {
      const sums = await zip.addFile(`${folderName}/${i.name}`, i.full, { signal, onBytes: (n) => { moved += n; pack(moved / total); } });
      files.push({ name: i.name, bytes: zip.entries.at(-1).size, ...sums });
    }
    const manifest = buildManifest({
      toolVersion, created: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
      festival: `${spec.festival} (${spec.code})`, film: job.title, artist: job.artist, contact: job.contact,
      picture: {
        file: videoName, size, fps, frames, seconds, passed,
        format: `H.265, ${info.bitDepth}-bit, ${path.extname(videoName).slice(1).toUpperCase()}`,
        from: passed ? null : (source.kind === 'frames' ? `${source.ext.toUpperCase()} frames` : source.codecLabel),
        color: passed ? null : 'Rec.709 (standard color)',
        encoder: passed ? null : (job.encoder || 'cpu'),
      },
      sound, notes, files,
    });
    const text = buildReport(manifest);
    const json = JSON.stringify(manifest, null, 2);
    const md5 = (body) => crypto.createHash('md5').update(body, 'utf8').digest('hex');
    const list = buildMd5List([...files, { name: 'delivery report.txt', md5: md5(text) }, { name: 'delivery.json', md5: md5(json) }]);
    for (const [n, body] of [['delivery report.txt', text], ['delivery.json', json], ['checksums.md5', list]]) {
      made.push(path.join(folder, n));
      await fs.promises.writeFile(path.join(folder, n), body, { flag: 'wx' });
      await zip.addBuffer(`${folderName}/${n}`, Buffer.from(body, 'utf8'));
    }
    await zip.finish();

    // Read the whole zip back from the drive and compare every file.
    const verify = at('check');
    let read = 0;
    const fh = await fs.promises.open(partZip, 'r');
    try {
      const inside = new Map((await listZip(fh)).map((e) => [e.name, e]));
      for (const f of files) {
        const e = inside.get(`${folderName}/${f.name}`);
        const h = e && await hashRange(fh, await dataStart(fh, e), e.size, { signal, onBytes: (n) => { read += n; verify(read / total); } });
        if (!h || h.sha256 !== f.sha256 || h.md5 !== f.md5 || h.crc !== e.crc) throw new Error('The zip did not match the original files when it was read back. The drive may be failing. Try another drive.');
      }
    } finally { await fh.close(); }
    if (signal && signal.aborted) throw new CancelledError();
    if (fs.existsSync(finalZip)) throw new Error('A zip with this name appeared while the app was working. Please try again.');
    await fs.promises.rename(partZip, finalZip);
    const { size: zipBytes } = await fs.promises.stat(finalZip);
    if (zipBytes > spec.maxBytes) notes.push(`The zip is ${formatBytes(zipBytes)}, which is larger than we expected. Please tell us before sending it.`);
    return { zip: finalZip, zipBytes, folder, manifest, notes };
  } catch (err) {
    if (zip) await zip.close().catch(() => {});
    if (videoFinished && !err.cancelled) {
      await cleanUp([partZip], []); // hours of finished work stay on the drive
      err.kept = folder;
    } else await cleanUp(made, madeFolders);
    throw err;
  }
}

const finite = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

module.exports = { deliver, estimateEncode, spaceNeeded };
