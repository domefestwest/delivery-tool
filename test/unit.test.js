/** Rules and formats, without FFmpeg. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const spec = require('../src-main/spec');
const names = require('../src-main/names');
const { bitDepth, matchFrameRate, classifyVideo, classifyFrames } = require('../src-main/classify');
const seq = require('../src-main/sequence');
const audio = require('../src-main/audio');
const picture = require('../src-main/picture');
const { normaliseVideo } = require('../src-main/probe');
const { explain, engineFolder, plainError } = require('../src-main/engine');
const { safeName, parseManifest, checkDelivery } = require('../src-main/check');
const { ZipWriter, listZip } = require('../src-main/zip');

const good = { codec: 'hevc', ext: '.mp4', width: 4096, height: 4096, sar: '1:1', bitDepth: 10, realRate: '30/1', avgRate: '30/1', duration: 60, lossy: true };
const codes = (r) => r.problems.map((p) => p.code);

test('spec matches what the theater asked for', () => {
  assert.equal(spec.code, 'DFW2027'); assert.deepEqual([...spec.frameRates], [30, 60]);
  assert.equal(spec.sampleRate, 48000); assert.equal(spec.minSize, 3840); assert.equal(spec.maxSize, 8192);
});

test('good H.265 passes untouched at every size from 4K to 8K', () => {
  for (const s of [3840, 4096, 5000, 6144, 8192]) for (const r of ['30/1', '60/1']) for (const ext of ['.mp4', '.mov', '.m4v']) {
    const v = classifyVideo({ ...good, width: s, height: s, realRate: r, avgRate: r, ext }, spec);
    assert.equal(v.decision, 'pass'); assert.equal(v.size, s); assert.equal(v.fps, parseInt(r, 10));
  }
});

test('every other frame rate stops, and says what it found', () => {
  for (const [r, seen] of [['30000/1001', '29.97'], ['60000/1001', '59.94'], ['24/1', '24'], ['24000/1001', '23.976'], ['25/1', '25'], ['50/1', '50'], ['120/1', '120']]) {
    const v = classifyVideo({ ...good, realRate: r, avgRate: r }, spec);
    assert.equal(v.decision, 'stop'); assert.deepEqual(codes(v), ['frame-rate']); assert.match(v.problems[0].message, new RegExp(`${seen.replace('.', '\\.')} frames`));
  }
  assert.equal(matchFrameRate('30/1', '29/1', [30, 60]), null, 'variable frame rate');
  assert.equal(matchFrameRate('30/1', '27000/901', [30, 60]), null);
  assert.equal(matchFrameRate('0/0', '0/0', [30, 60]), null);
});

test('other codecs and 8-bit or 12-bit H.265 are encoded', () => {
  for (const c of [{ codec: 'prores', lossy: false }, { codec: 'h264' }, { bitDepth: 8 }, { bitDepth: 12 }]) assert.equal(classifyVideo({ ...good, ...c }, spec).decision, 'encode');
  const big = classifyVideo({ ...good, width: 10240, height: 10240 }, spec);
  assert.equal(big.decision, 'encode'); assert.equal(big.size, 8192); assert.match(big.warnings[0], /reduced/);
});

test('pictures a person must look at stop with a reason', () => {
  const t = (o) => codes(classifyVideo({ ...good, ...o }, spec));
  assert.deepEqual(t({ width: 4096, height: 2048 }), ['not-square']);
  assert.deepEqual(t({ width: 2048, height: 2048 }), ['too-small']);
  assert.deepEqual(t({ width: 4097, height: 4097 }), ['odd-size']);
  assert.deepEqual(t({ interlaced: true }), ['interlaced']);
  assert.deepEqual(t({ rotation: 90 }), ['rotated']);
  assert.deepEqual(t({ sar: '4:3' }), ['pixel-shape']);
  assert.deepEqual(t({ duration: 0 }), ['no-duration']);
  assert.deepEqual(t({ transfer: 'smpte2084' }), ['color']);
  assert.deepEqual(t({ codec: 'prores', primaries: 'smpte432' }), ['color']);
  assert.deepEqual(t({ ext: '.mkv' }), ['container']);
});

test('bit depth is read from pixel formats', () => {
  for (const [f, d] of Object.entries({ yuv420p: 8, yuvj420p: 8, nv12: 8, yuv420p10le: 10, p010le: 10, p210le: 10, p012le: 12, p016le: 16, yuv422p10le: 10, yuva444p12le: 12, gbrp10le: 10, gray16be: 16, rgb24: 8, rgb48be: 16, rgba64le: 16, gbrpf32le: 32, gbrpf16le: 32, x2rgb10le: 10, undefined: 8 })) assert.equal(bitDepth(f), d, f);
});

test('names are safe everywhere and carry size and frame rate', () => {
  assert.equal(names.videoName('Été à la mer!', 'DFW2027', 8192, 60), 'Ete_a_la_mer_DFW2027_8192x8192_60fps.mp4');
  assert.equal(names.videoName('X', 'DFW2027', 4096, 30, '.MOV'), 'X_DFW2027_4096x4096_30fps.mov');
  assert.equal(names.safeTitle('../../etc/passwd'), 'etc_passwd'); assert.equal(names.safeTitle('a"&|%$`;b'), 'a_b');
  assert.equal(names.safeTitle("Don't"), 'Dont'); assert.equal(names.safeTitle('星の旅'), ''); assert.ok(names.safeTitle('a'.repeat(300)).length <= 60);
});

test('frame folders: grouping, padding, gaps and odd names', () => {
  const g = seq.groupFrames(['a_0001.png', 'a_0002.png', 'a_0003.png', '._a_0001.png', 'b_01.exr', 'notes.txt']);
  assert.equal(g[0].prefix, 'a_'); assert.equal(g[0].frames.length, 3); assert.equal(seq.paddingOf(g[0].frames), 4);
  assert.equal(seq.paddingOf(seq.groupFrames(['x_0098.png', 'x_9999.png', 'x_10000.png'])[0].frames), 4);
  assert.equal(seq.paddingOf(seq.groupFrames(['x_001.png', 'x_0002.png'])[0].frames), null);
  assert.match(seq.framePattern('/a/100% final', 'f_', 4, 'png'), /100%% final.f_%04d\.png$/);
});

test('frame headers', () => {
  const png = Buffer.alloc(64); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(8192, 16); png.writeUInt32BE(4096, 20); png[24] = 16; png[25] = 6;
  assert.deepEqual(seq.readHeader(png, 'png'), { width: 8192, height: 4096, bitDepth: 16, alpha: true });
  assert.equal(seq.readHeader(Buffer.alloc(64), 'png'), null); assert.equal(seq.readHeader(Buffer.from('v/1\x01'), 'exr'), null);
  assert.equal(classifyFrames({ width: 4096, height: 4096, gapText: '1 missing', badFrames: [], otherSequences: [] }, spec).decision, 'stop');
});

test('sound: 5.1, six tracks, stereo, and everything we cannot use', () => {
  const s = (channels, layout = '', n = 0) => ({ stream: n, channels, layout, duration: 10, sampleRate: 48000 });
  const p = (l) => audio.planFromStreams('f.wav', l);
  assert.equal(p([s(6, '5.1')]).layout, '5.1'); assert.equal(p([s(6, '5.1(side)')]).warnings.length, 0); assert.equal(p([s(6)]).warnings.length, 1);
  assert.deepEqual(p([s(6, '6 channels (FL+FC+FR+SL+SR+LFE)')]).order, [0, 2, 1, 5, 3, 4]);
  assert.equal(p([s(6, 'hexagonal')]).ok, false); assert.equal(p([s(8, '7.1')]).ok, false); assert.match(p([s(4)]).message, /Ambisonic/);
  assert.equal(p([s(1)]).ok, false); assert.equal(p([s(2, 'stereo')]).layout, 'stereo');
  assert.equal(p([s(2, 'stereo', 0), s(6, '5.1', 1)]).inputs[0].stream, 1);
  assert.equal(p(Array.from({ length: 6 }, (_, i) => s(1, 'mono', i))).kind, 'six');
  const six = (d = [10, 10, 10, 10, 10, 10]) => d.map((x, i) => ({ file: `${i}.wav`, streams: [{ channels: 1, duration: x }] }));
  assert.equal(audio.planFromSix(six()).ok, true); assert.match(audio.planFromSix(six([10, 10, 10, 10, 10, 9])).message, /same length/);
  assert.match(audio.planFromSix(six().map((f) => ({ ...f, file: 'a.wav' }))).message, /more than one/); assert.match(audio.planFromSix([]).message, /L file is missing/);
});

test('channel names are recognised from file names', () => {
  for (const [f, c] of Object.entries({ 'Film_L.wav': 'L', 'Film_R.wav': 'R', 'film-C.wav': 'C', 'film.LFE.wav': 'LFE', 'Film_Ls.wav': 'Ls', 'Film_Rs.wav': 'Rs', 'mix left.wav': 'L', 'mix Left Surround.wav': 'Ls', 'MixRightSurround.wav': 'Rs', 'x_Center.wav': 'C', 'x_SL.wav': 'Ls', 'x_BR.wav': 'Rs', 'Sub.wav': 'LFE', 'music.wav': null })) assert.equal(audio.guessChannel(f), c, f);
});

test('level warnings', () => {
  const lv = (peaks) => ({ channels: peaks.map((p, i) => ({ name: audio.CHANNELS[i], peak: p, rms: p - 10 })), lufs: -23 });
  assert.deepEqual(audio.levelWarnings(lv([-6, -6, -6, -6, -6, -6]), {}, -23, -90), []);
  assert.match(audio.levelWarnings(lv([-6, -6, -6, -6, -6, -6]), {}, -23, -17)[0], /different order/);
  assert.match(audio.levelWarnings(lv([-6, -6, -6, -Infinity, -6, -6]), {}, -23, null)[0], /LFE/);
  assert.match(audio.levelWarnings(lv([-Infinity, -Infinity]), {}, -23, null)[0], /silent/);
});

test('approval is asked for only where color is interpreted', () => {
  assert.equal(picture.needsApproval({ kind: 'frames', ext: 'exr', bitDepth: 32 }), true); assert.equal(picture.needsApproval({ kind: 'frames', ext: 'png', bitDepth: 16 }), true);
  assert.equal(picture.needsApproval({ kind: 'frames', ext: 'png', bitDepth: 8 }), false); assert.equal(picture.needsApproval({ kind: 'video' }), false);
  assert.match(picture.colorFilters({ kind: 'video', pixFmt: 'yuv422p10le', width: 4096 }, 4096).join(), /in_color_matrix=bt709/);
  assert.doesNotMatch(picture.colorFilters({ kind: 'video', pixFmt: 'yuv422p10le', matrix: 'smpte170m', width: 4096 }, 4096).join(), /in_color_matrix/);
});

test('probe: cover art is not the film, and errors read plainly', () => {
  const v = normaliseVideo({ streams: [{ codec_type: 'video', index: 0, disposition: { attached_pic: 1 } }, { codec_type: 'video', index: 1, codec_name: 'hevc', width: 4096, height: 4096, pix_fmt: 'yuv420p10le', r_frame_rate: '30/1', avg_frame_rate: '30/1', side_data_list: [{ rotation: -90 }] }], format: { duration: '2' } }, 'A.MOV');
  assert.equal(v.index, 1); assert.equal(v.ext, '.mov'); assert.equal(v.rotation, -90); assert.equal(v.frames, 60);
  assert.throws(() => normaliseVideo({ streams: [] }, 'x'), /no picture/);
  assert.match(explain('', 0xC0000135), /fault in the app/); assert.match(explain('', -1073741515), /fault in the app/); assert.doesNotMatch(explain('', 1), /fault in the app/);
  assert.match(explain('av_interleaved_write_frame(): No space left on device'), /space/);
  assert.match(plainError({ code: 'EFBIG', message: 'x' }), /FAT32/); assert.equal(plainError(new Error('Own words')), 'Own words');
  assert.equal(engineFolder('win32', 'arm64'), 'win-x64'); assert.equal(engineFolder('darwin', 'arm64'), 'mac-arm64');
});

test('a hostile delivery record cannot point outside its folder', () => {
  for (const n of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a\\b', 'a//b', './a', '', 5]) assert.equal(safeName(n), false, String(n));
  assert.equal(safeName('backup channels/Film_L.wav'), true);
  assert.throws(() => parseManifest('{'), /damaged/); assert.throws(() => parseManifest('{"format":"dome-delivery","files":[]}'), /damaged/);
});

test('zip: checksums, no overwriting, cut-off files are noticed', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-zip-')); const f = path.join(d, 'a.bin'); fs.writeFileSync(f, Buffer.alloc(5_000_000, 7));
  const out = path.join(d, 'o.zip'); const z = await ZipWriter.create(out); await z.addFile('dir/ä.bin', f); await z.addBuffer('dir/t.txt', Buffer.from('hi')); await z.finish();
  const fh = await fs.promises.open(out); const l = await listZip(fh); await fh.close();
  assert.deepEqual(l.map((e) => [e.name, e.size]), [['dir/ä.bin', 5_000_000], ['dir/t.txt', 2]]);
  await assert.rejects(ZipWriter.create(out), /EEXIST/);
  fs.truncateSync(out, 3_000_000); await assert.rejects(checkDelivery(out), /incomplete/);
  fs.rmSync(d, { recursive: true });
});
