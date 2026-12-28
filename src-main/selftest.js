/**
 * selftest.js: makes a tiny film, delivers it and checks the result, using the
 * engine inside this copy of the app. Run from the Help menu, or with --self-test.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ffmpeg } = require('./engine');
const { inspectVideo, inspectSound } = require('./inspect');
const { deliver } = require('./deliver');
const { checkDelivery } = require('./check');

async function selfTest(spec, toolVersion) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dome delivery test '));
  const steps = [];
  try {
    const film = path.join(dir, 'test film.mov');
    const tones = [0, 1, 2, 3, 4, 5].map((i) => `0.2*sin(2*PI*${i === 3 ? 50 : 300 + i * 100}*t)`).join('|');
    await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=512x512:r=30:d=1', '-f', 'lavfi', '-i', `aevalsrc=${tones}:s=48000:d=1:c=5.1`,
      '-pix_fmt', 'yuv422p10le', '-c:v', 'prores_ks', '-c:a', 'pcm_s24le', film]);
    steps.push('engine');
    const small = { ...spec, minSize: 256 };
    const { source, verdict } = await inspectVideo(film, small);
    if (verdict.decision !== 'encode') throw new Error('The test film was not recognised.');
    const sound = await inspectSound({ kind: 'embedded', source }, small);
    if (!sound.ok) throw new Error(sound.message);
    const base = { title: 'Self test', artist: '', source, decision: 'encode', fps: 30, size: verdict.size, sound, outputDir: dir };
    const one = await deliver(base, { spec: small, toolVersion });
    if (!(await checkDelivery(one.zip)).ok) throw new Error('The encoded delivery did not check out.');
    steps.push('encode');
    const made = path.join(one.folder, one.manifest.picture.file);
    const again = await inspectVideo(made, small);
    const two = await deliver({ ...base, title: 'Self test 2', source: again.source, decision: again.verdict.decision, sound: null }, { spec: small, toolVersion });
    if (!two.manifest.picture.passed || !(await checkDelivery(two.zip)).ok) throw new Error('The pass-through delivery did not check out.');
    steps.push('pass-through');
    return { ok: true, steps };
  } catch (err) {
    return { ok: false, steps, error: err.message, detail: err.detail || '' };
  } finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
module.exports = { selfTest };
