/** Full-size checks with the real delivery settings: node test/big.js [8k|zip|full] */
const fs = require('fs'); const path = require('path'); const assert = require('node:assert/strict'); const { execFileSync } = require('child_process');
const h = require('./helpers'); const { ff, probe, real } = h; const { inspectVideo } = require('../src-main/inspect'); const { deliver } = require('../src-main/deliver'); const { checkDelivery } = require('../src-main/check'); const { ZipWriter } = require('../src-main/zip'); const picture = require('../src-main/picture');
const go = (g, out, more = {}) => deliver({ title: 'Big', artist: '', source: g.source, decision: g.verdict.decision, fps: g.verdict.fps, size: g.verdict.size, sound: null, outputDir: out, ...more }, { spec: real, toolVersion: 'test' });
const tests = {
  async '8k'(d) {
    const src = path.join(d, 's.mov'); ff('-f', 'lavfi', '-i', 'testsrc2=s=8192x8192:r=60:d=0.2', '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', src);
    const g = await inspectVideo(src, real); assert.equal(g.verdict.decision, 'encode'); const t = Date.now(); const r = await go(g, d); const f = path.join(r.folder, r.manifest.picture.file);
    const v = probe(f).streams[0]; console.log(`8192 at 60 fps, final quality: ${(12 / ((Date.now() - t) / 1000)).toFixed(2)} frames a second, level ${v.level}, ${v.profile}, ${v.width}x${v.height}`);
    const again = await inspectVideo(f, real); assert.equal(again.verdict.decision, 'pass'); const p = await go(again, d); assert.ok(p.manifest.picture.passed && (await checkDelivery(p.zip)).ok);
    const enc = await picture.findGraphicsEncoder(8192, 60, real); console.log('graphics encoder at 8192:', enc);
    if (enc) { const q = await go(g, d, { encoder: enc, title: 'Gpu' }); assert.equal(q.manifest.picture.frames, 12); }
  },
  async zip(d) {
    const big = path.join(d, 'big.bin'); const fh = fs.openSync(big, 'w'); fs.ftruncateSync(fh, 4.6e9); for (const at of [0, 2 ** 31, 2 ** 32 + 5, 4.6e9 - 9]) fs.writeSync(fh, Buffer.from('dome mark'), 0, 9, at); fs.closeSync(fh);
    const small = path.join(d, 'after.txt'); fs.writeFileSync(small, 'after the big one'); const out = path.join(d, 'big.zip'); const z = await ZipWriter.create(out); const t = Date.now(); const { sha256: sum } = await z.addFile('d/big.bin', big); await z.addFile('d/after.txt', small); await z.finish(); console.log(`4.6 GB zipped in ${((Date.now() - t) / 1000).toFixed(1)} s`);
    fs.unlinkSync(big); const to = path.join(d, 'un'); fs.mkdirSync(to);
    if (process.platform === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:Z -DestinationPath $env:T'], { env: { ...process.env, Z: out, T: to }, stdio: 'inherit' });
    else execFileSync(process.platform === 'darwin' ? 'ditto' : 'unzip', process.platform === 'darwin' ? ['-xk', out, to] : ['-q', out, '-d', to], { stdio: 'inherit' });
    const hash = await new Promise((ok) => { const c = require('crypto').createHash('sha256'); fs.createReadStream(path.join(to, 'd', 'big.bin')).on('data', (b) => c.update(b)).on('end', () => ok(c.digest('hex'))); });
    assert.equal(hash, sum); assert.equal(fs.readFileSync(path.join(to, 'd', 'after.txt'), 'utf8'), 'after the big one'); fs.rmSync(to, { recursive: true });
    if (process.platform === 'darwin') execFileSync('unzip', ['-tq', out], { stdio: 'inherit' });
  },
  async full(d) { // macOS only: a real 260 MB drive that runs out part way through
    if (process.platform !== 'darwin') return; const img = path.join(d, 'x.dmg'); const vol = path.join(d, 'vol'); execFileSync('hdiutil', ['create', '-size', '260m', '-fs', 'HFS+', '-volname', 'x', img]); execFileSync('hdiutil', ['attach', img, '-mountpoint', vol, '-nobrowse']);
    try {
      const src = path.join(d, 's.mov'); ff('-f', 'lavfi', '-i', 'testsrc2=s=4096x4096:r=30:d=1', '-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le', src);
      const g = await inspectVideo(src, real); g.source.bytes = 0; fs.writeFileSync(path.join(vol, 'fill'), Buffer.alloc(210e6)); const before = fs.readdirSync(vol).sort();
      await assert.rejects(go(g, vol), /free space/); // seen in advance
      const sd = require('../src-main/disk-space'); assert.ok((await sd.getDiskSpace(vol)).freeBytes < 60e6);
      const z = await ZipWriter.create(path.join(vol, 'z.zip')); const blob = path.join(d, 'blob'); fs.writeFileSync(blob, Buffer.alloc(120e6)); await assert.rejects(z.addFile('a', blob), /ENOSPC/); await z.close(); fs.unlinkSync(path.join(vol, 'z.zip'));
      await assert.rejects(require('../src-main/engine').ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=4096x4096:r=30:d=3', '-c:v', 'rawvideo', '-f', 'rawvideo', path.join(vol, 'r')]), /ran out of space/); fs.unlinkSync(path.join(vol, 'r'));
      assert.deepEqual(fs.readdirSync(vol).sort(), before);
    } finally { execFileSync('hdiutil', ['detach', vol, '-force']); }
  },
};
(async () => { const which = process.argv[2] ? [process.argv[2]] : Object.keys(tests); for (const k of which) { const d = h.temp(); try { await tests[k](d); console.log(`ok ${k}`); } catch (e) { console.error(`FAILED ${k}`, e, e.detail || ''); process.exitCode = 1; } finally { fs.rmSync(d, { recursive: true, force: true }); } } })();
