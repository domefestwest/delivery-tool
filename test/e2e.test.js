/** Whole deliveries with real files and the real engine. Runs the same on Mac and Windows. */
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'); const path = require('path');
const h = require('./helpers'); const { ff, probe, sha, small } = h;
const { inspectVideo, inspectFrames, inspectSound } = require('../src-main/inspect');
const { deliver } = require('../src-main/deliver'); const { checkDelivery } = require('../src-main/check');
const picture = require('../src-main/picture'); const { listZip } = require('../src-main/zip');
const { execFileSync } = require('child_process');

const S = 256; const EXPECT = [64, 468, 708, 940];
const X265 = ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1'];
const pic = (d = 1, r = 30, s = S) => ['-f', 'lavfi', '-i', `testsrc2=s=${s}x${s}:r=${r}:d=${d}`];
const run = (got, sound, out, more = {}, opts = {}) => deliver({ title: 'Test Film', artist: 'An Artist', source: got.source, decision: got.verdict.decision, fps: got.verdict.fps || 30, size: got.verdict.size, sound, outputDir: out, ...more }, { spec: small, toolVersion: 'test', ...opts });
const box = (t) => { const d = h.temp(); const out = path.join(d, 'out'); fs.mkdirSync(out); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return { d, out }; };
const unzip = (zip, to) => { fs.mkdirSync(to); if (process.platform === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:Z -DestinationPath $env:T'], { env: { ...process.env, Z: zip, T: to } }); else execFileSync('unzip', ['-q', zip, '-d', to]); };

test('ready H.265 is delivered bit for bit, with its 5.1 sound beside it', async (t) => {
  const { d, out } = box(t); const tones = h.tones(d); const src = path.join(d, 'my film.mov');
  ff(...pic(2), ...tones.flatMap((f) => ['-i', f]), '-filter_complex', '[1:a][2:a][3:a][4:a][5:a][6:a]join=inputs=6:channel_layout=5.1:map=0.0-FL|1.0-FR|2.0-FC|3.0-LFE|4.0-BL|5.0-BR[a]', '-map', '0:v', '-map', '[a]', '-pix_fmt', 'yuv420p10le', ...X265, '-c:a', 'pcm_s24le', src);
  const before = sha(src); const got = await inspectVideo(src, small); assert.equal(got.verdict.decision, 'pass');
  const sound = await inspectSound({ kind: 'embedded', source: got.source }, small); assert.equal(sound.plan.layout, '5.1'); assert.ok(h.inOrder(sound.levels), JSON.stringify(sound.levels));
  const r = await run(got, sound, out); assert.equal(sha(src), before);
  assert.deepEqual(fs.readdirSync(out).sort(), ['Test_Film_DFW2027', 'Test_Film_DFW2027.zip']);
  const to = path.join(d, 'un'); unzip(r.zip, to); const f = path.join(to, 'Test_Film_DFW2027');
  assert.equal(sha(path.join(f, 'Test_Film_DFW2027_256x256_30fps.mov')), before, 'identical to the original');
  const a = probe(path.join(f, 'Test_Film_DFW2027_5.1.wav')).streams[0]; assert.equal(a.channels, 6); assert.equal(a.channel_layout, '5.1'); assert.equal(a.sample_rate, '48000'); assert.equal(a.bits_per_sample, 24);
  assert.equal(fs.readdirSync(path.join(f, 'backup channels')).length, 6);
  const c = await checkDelivery(r.zip); assert.ok(c.ok); assert.equal(c.files.length, 8); assert.ok((await checkDelivery(f)).ok);
  const text = fs.readFileSync(path.join(f, 'delivery report.txt'), 'utf8'); assert.match(text, /unchanged/); assert.ok(!text.includes(d) && !fs.readFileSync(path.join(f, 'delivery.json'), 'utf8').includes(path.basename(d)), 'no folder paths in the records');
  // The standard list covers every other file in the zip, and an independent MD5 agrees.
  const md5 = (p) => require('crypto').createHash('md5').update(fs.readFileSync(p)).digest('hex'); const lines = fs.readFileSync(path.join(f, 'checksums.md5'), 'utf8').trim().split('\n').map((l) => l.split(/ {2}(.*)/));
  assert.equal(lines.length, 10); for (const [sum, n] of lines) { assert.equal(md5(path.join(f, n)), sum, n); assert.ok(n === 'delivery report.txt' || n === 'delivery.json' || text.includes(sum)); }
  if (process.platform === 'linux') execFileSync('md5sum', ['-c', 'checksums.md5'], { cwd: f });
  fs.appendFileSync(path.join(f, 'delivery report.txt'), 'x'); await assert.rejects(checkDelivery(f), /delivery report/);
  const rz = path.join(d, 'record.zip'); fs.copyFileSync(r.zip, rz); const rb = fs.readFileSync(rz); rb[rb.indexOf('"film"') + 9] ^= 1; fs.writeFileSync(rz, rb); await assert.rejects(checkDelivery(rz), /damaged on the way/);
  // damage a few bytes of the picture
  const fh = fs.openSync(r.zip, 'r+'); fs.writeSync(fh, Buffer.from([1, 2, 3, 4]), 0, 4, 20000); fs.closeSync(fh);
  const bad = await checkDelivery(r.zip); assert.equal(bad.ok, false); assert.equal(bad.files[0].reason, 'contents differ');
});

for (const [name, args, ext] of [
  ['ProRes', ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le'], 'mov'],
  ['ProRes 4444', ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuv444p10le'], 'mov'],
  ['8-bit full-range Motion JPEG', ['-vf', 'scale=out_color_matrix=bt709:out_range=pc', '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '2', '-colorspace', 'bt709'], 'mov'],
]) test(`${name} becomes one 10-bit Rec.709 H.265 with the same frames and colors`, async (t) => {
  const { d, out } = box(t); const png = path.join(d, 'p.png'); const exr = path.join(d, 'p.exr'); h.writeExr(exr, S, [0, 0.18, 0.5, 1]);
  ff('-i', exr, '-vf', picture.colorFilters({ kind: 'frames', ext: 'exr', width: S }, S).join(), '-c:v', 'png', '-pix_fmt', 'rgb48be', png);
  const src = path.join(d, `s.${ext}`); ff('-loop', '1', '-framerate', '60', '-i', png, '-t', '0.5', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', ...args, src);
  const got = await inspectVideo(src, small); assert.equal(got.verdict.decision, 'encode'); assert.equal(got.verdict.fps, 60);
  const r = await run(got, null, out); const made = path.join(r.folder, 'Test_Film_DFW2027_256x256_60fps.mp4'); const v = probe(made).streams[0];
  assert.equal(v.codec_name, 'hevc'); assert.equal(v.pix_fmt, 'yuv420p10le'); assert.equal(v.codec_tag_string, 'hvc1'); assert.equal(v.r_frame_rate, '60/1'); assert.equal(v.nb_frames, '30');
  assert.deepEqual([v.color_space, v.color_transfer, v.color_primaries, v.color_range], ['bt709', 'bt709', 'bt709', 'tv']);
  assert.ok(h.near(h.patches(made, S), EXPECT, 6), `${h.patches(made, S)}`);
});

test('EXR, 16-bit PNG and 8-bit PNG all give the same correct colors, and the preview matches', async (t) => {
  const { d, out } = box(t); const folders = {};
  for (const k of ['exr', 'png16', 'png8']) { folders[k] = path.join(d, `100% ${k} é`); fs.mkdirSync(folders[k]); }
  for (let i = 0; i < 12; i++) h.writeExr(path.join(folders.exr, `sh_${1001 + i}.exr`), S, [0, 0.18, 0.5, 1]);
  const f = picture.colorFilters({ kind: 'frames', ext: 'exr', width: S }, S).join();
  for (const [k, p] of [['png16', 'rgb48be'], ['png8', 'rgb24']]) { ff('-i', path.join(folders.exr, 'sh_1001.exr'), '-vf', `${f},scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int`, '-pix_fmt', p, path.join(folders[k], 'r_0000.png')); for (let i = 1; i < 12; i++) fs.copyFileSync(path.join(folders[k], 'r_0000.png'), path.join(folders[k], `r_${String(i).padStart(4, '0')}.png`)); }
  for (const [k, folder] of Object.entries(folders)) {
    const got = await inspectFrames(folder, small); assert.equal(got.verdict.decision, 'encode'); assert.equal(got.source.frames, 12); assert.equal(picture.needsApproval(got.source), k !== 'png8');
    const shot = Buffer.from((await picture.preview(got.source, S, 0.5)).split(',')[1], 'base64'); const pf = path.join(d, `${k}.png`); fs.writeFileSync(pf, shot);
    const rgb = ff('-i', pf, '-vf', `scale=${S}:${S}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'); const seen = [1, 3, 5, 7].map((n) => rgb[((S / 2) * S + (n * S) / 8) * 3]);
    assert.ok(h.near(seen, [0, 118, 188, 255], 2), `preview ${k} ${seen}`);
    const r = await run(got, null, out, { title: k, fps: 60 }); const made = path.join(r.folder, `${k}_DFW2027_256x256_60fps.mp4`);
    assert.equal(probe(made).streams[0].nb_frames, '12'); assert.ok(h.near(h.patches(made, S), EXPECT), `${k} ${h.patches(made, S)}`);
  }
});

test('missing, empty, damaged and wrong-size frames stop the delivery', async (t) => {
  const { d } = box(t); const f = path.join(d, 'f'); fs.mkdirSync(f); ff(...pic(0.4), path.join(f, 'a_%04d.png'));
  assert.equal((await inspectFrames(f, small)).verdict.decision, 'encode');
  fs.writeFileSync(path.join(f, 'a_0003.png'), ''); fs.writeFileSync(path.join(f, 'a_0004.png'), 'not a picture'); ff(...pic(0.03, 30, 128), '-frames:v', '1', path.join(f, 'a_0005.png'));
  let v = (await inspectFrames(f, small)).verdict; assert.equal(v.problems[0].code, 'bad-frames'); assert.match(v.problems[0].message, /^3 frames.*a_0003/);
  fs.unlinkSync(path.join(f, 'a_0007.png')); v = (await inspectFrames(f, small)).verdict; assert.equal(v.problems[0].code, 'missing-frames');
  await assert.rejects(inspectFrames(d, small), /No numbered/);
});

test('real files at the wrong frame rate stop', async (t) => {
  const { d } = box(t);
  for (const r of ['30000/1001', '60000/1001', '24', '25']) { const f = path.join(d, 'x.mp4'); ff(...pic(1, r), '-pix_fmt', 'yuv420p10le', ...X265, f); const v = (await inspectVideo(f, small)).verdict; assert.equal(v.decision, 'stop', r); assert.equal(v.problems[0].code, 'frame-rate'); }
});

test('sound: every way in puts each channel in the right place', async (t) => {
  const { d, out } = box(t); const six = h.tones(d, { rate: 44100 });
  const J = '[0:a][1:a][2:a][3:a][4:a][5:a]join=inputs=6:channel_layout=5.1:map=0.0-FL|1.0-FR|2.0-FC|3.0-LFE|4.0-BL|5.0-BR';
  const ins = six.flatMap((f) => ['-i', f]); const one = path.join(d, 'one.wav'); ff(...ins, '-filter_complex', J, '-c:a', 'pcm_s24le', one);
  const tracks = path.join(d, 'tracks.mov'); ff(...ins, ...six.flatMap((_, i) => ['-map', `${i}:a`]), '-c:a', 'pcm_s24le', tracks);
  const flac = path.join(d, 'f.mka.wav'); ff('-i', one, '-c:a', 'pcm_f32le', flac);
  const aac = path.join(d, 'a.mov'); ff('-i', one, '-c:a', 'aac', '-b:a', '512k', aac);
  const v = path.join(d, 'v.mp4'); ff(...pic(2), '-pix_fmt', 'yuv420p10le', ...X265, v); const got = await inspectVideo(v, small);
  const ways = { six: { kind: 'six', files: six }, one: { kind: 'file', file: one }, tracks: { kind: 'file', file: tracks }, float: { kind: 'file', file: flac }, aac: { kind: 'file', file: aac } };
  for (const [k, w] of Object.entries(ways)) {
    const s = await inspectSound(w, small); assert.ok(s.ok, s.message); assert.ok(h.inOrder(s.levels), `${k} ${JSON.stringify(s.levels.channels)}`);
    const r = await run(got, s, out, { title: k }); const wav = path.join(r.folder, `${k}_DFW2027_5.1.wav`);
    const back = await inspectSound({ kind: 'file', file: wav }, small); assert.ok(h.inOrder(back.levels), k); assert.equal(back.warnings.filter((x) => /labelled/.test(x)).length, 0);
    const parts = await inspectSound({ kind: 'six', files: ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'].map((c) => path.join(r.folder, 'backup channels', `${k}_DFW2027_${c}.wav`)) }, small); assert.ok(h.inOrder(parts.levels), `${k} backup`);
  }
  assert.match((await inspectSound({ kind: 'six', files: [six[0], six[1], six[2], six[4], six[3], six[5]] }, small)).warnings.join(), /different order/, 'LFE in the wrong place is noticed');
});

test('48 kHz 24-bit sound is not altered by a single bit; stereo and silent films work', async (t) => {
  const { d, out } = box(t); const w = path.join(d, 's.wav'); ff('-f', 'lavfi', '-i', 'aevalsrc=0.4*sin(700*t)|0.3*random(0):s=48000:d=2', '-c:a', 'pcm_s24le', w);
  const v = path.join(d, 'v.mp4'); ff(...pic(1), '-pix_fmt', 'yuv420p10le', ...X265, v); const got = await inspectVideo(v, small);
  const r = await run(got, await inspectSound({ kind: 'file', file: w }, small), out); const pcm = (f) => ff('-i', f, '-c:a', 'pcm_s24le', '-f', 'hash', '-').toString();
  assert.equal(pcm(path.join(r.folder, 'Test_Film_DFW2027_stereo.wav')), pcm(w)); assert.match(r.notes.join(), /1\.0 seconds longer/);
  const again = await run(got, null, out); assert.match(again.zip, /_v2\.zip$/); assert.equal(again.manifest.sound, null);
});

test('cancelling leaves nothing behind and never touches the original', async (t) => {
  const { d, out } = box(t); const src = path.join(d, 's.mov'); ff(...pic(8, 60, 1024), '-c:v', 'prores_ks', src); const before = sha(src); const got = await inspectVideo(src, small);
  for (const phase of ['picture', 'package']) {
    const ac = new AbortController(); const spec = phase === 'picture' ? { ...small, preset: 'medium' } : small; const job = phase === 'picture' ? got : { source: got.source, verdict: got.verdict };
    await assert.rejects(run(job, null, out, {}, { spec, signal: ac.signal, onProgress: (p) => { if (p.phase === phase && p.fraction > 0) ac.abort(); } }), (e) => e.cancelled === true);
    assert.deepEqual(fs.readdirSync(out), [], phase);
  }
  assert.equal(sha(src), before);
});

test('a half-copied film is refused', async (t) => {
  const { d, out } = box(t); const f = path.join(d, 'v.mp4'); ff(...pic(6), '-pix_fmt', 'yuv420p10le', ...X265, '-movflags', '+faststart', f); fs.truncateSync(f, Math.floor(fs.statSync(f).size * 0.6));
  const got = await inspectVideo(f, small); await assert.rejects(run(got, null, out), /damaged|partly copied/); assert.deepEqual(fs.readdirSync(out), []);
});

test('hostile file names are only ever file names', { skip: process.platform === 'win32' }, async (t) => {
  const { d, out } = box(t); const ok = path.join(d, 'v.mp4'); ff(...pic(1), '-pix_fmt', 'yuv420p10le', ...X265, ok);
  for (const n of ['-y $(touch pwned) `id`;"q\'.mp4', 'concat:a|b.mp4', '%d %s.mp4']) { const f = path.join(d, n); fs.copyFileSync(ok, f); assert.ok((await run(await inspectVideo(f, small), null, out)).zip); }
  assert.ok(!fs.existsSync('pwned'));
});
