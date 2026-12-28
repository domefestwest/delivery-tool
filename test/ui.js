/**
 * Drives the real screens in the real app: `electron test/ui.js <screenshots folder>`.
 * Only the system file dialogs are replaced. Uses full-size (4096) pictures.
 */
const { app, dialog, shell } = require('electron');
const fs = require('fs'); const path = require('path'); const assert = require('node:assert/strict');
const h = require('./helpers'); const { ff } = h;
const shots = process.argv.at(-1).endsWith('ui.js') ? null : path.resolve(process.argv.at(-1));
const d = h.temp(); const out = path.join(d, 'Deliveries'); fs.mkdirSync(out); if (shots) fs.mkdirSync(shots, { recursive: true });
app.setPath('userData', path.join(d, 'settings'));

const answers = []; const opened = []; const revealed = [];
dialog.showOpenDialog = async () => { assert.ok(answers.length, 'unexpected dialog'); const a = answers.shift(); return { canceled: !a, filePaths: [a].flat().filter(Boolean) }; };
shell.openExternal = async (u) => { opened.push(u); }; shell.showItemInFolder = (p) => { revealed.push(p); };

const X = ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le'];
const pic = (r, t) => ['-f', 'lavfi', '-i', `testsrc2=s=4096x4096:r=${r}:d=${t}`];
const tones = h.tones(d, { seconds: 1 }); const ready = path.join(d, 'Night Sky 8 final.mov');
ff(...pic(30, 1), ...X, ready); const slow = path.join(d, 'Old export.mp4'); ff(...pic('30000/1001', 0.3), ...X, slow);
const frames = path.join(d, 'EXR render'); fs.mkdirSync(frames); for (let i = 0; i < 3; i++) h.writeExr(path.join(frames, `sky_${String(i).padStart(4, '0')}.exr`), 4096, [0.02, 0.18, 0.5, 1]);

require('../main.js');
const { BrowserWindow } = require('electron');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  let code = 0;
  try {
    await wait(800); const w = BrowserWindow.getAllWindows()[0]; const js = (s) => w.webContents.executeJavaScript(s, true);
    const errors = []; w.webContents.on('console-message', (e) => { if (['error', 'warning'].includes(e.level)) !e.message.includes("example.com") && !e.message.startsWith("Fetch API") && errors.push(e.message); });
    const text = () => js('document.body.innerText');
    const until = async (re, s = 60) => { for (let i = 0; i < s * 10; i++) { if (re.test(await text())) return; await wait(100); } throw new Error(`never saw ${re} in:\n${await text()}`); };
    const click = (label) => js(`(()=>{const e=[...document.querySelectorAll('button,label')].find(x=>x.innerText.trim().startsWith(${JSON.stringify(label)}));if(!e)throw new Error('no '+${JSON.stringify(label)});if(e.disabled)throw new Error('disabled: '+${JSON.stringify(label)});e.click()})()`);
    const type = (label, v) => js(`(()=>{const e=[...document.querySelectorAll('label')].find(x=>x.innerText.startsWith(${JSON.stringify(label)})).querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    const shot = async (n) => { if (!shots) return; await wait(250); const [cw] = w.getContentSize(); const full = await js('document.documentElement.scrollHeight'); w.setContentSize(cw, Math.min(1500, Math.max(600, full))); await wait(300); fs.writeFileSync(path.join(shots, `${n}.png`), (await w.webContents.capturePage()).toPNG()); };
    const primaryOff = () => js("document.querySelector('button.primary').disabled");

    assert.equal(await js('typeof require + typeof process'), 'undefinedundefined');
    assert.match(await js("fetch('https://example.com').then(()=>'open',()=>'blocked')"), /blocked/);
    await until(/Drop your finished film/); await shot('1-start');

    answers.push(slow); await click('Choose a video'); await until(/cannot be delivered/); assert.match(await text(), /29\.97 frames per second/); assert.ok(await primaryOff()); await shot('2-stopped');

    answers.push(ready); await click('Choose another video'); await until(/delivered exactly as it is/);
    await click('Six mono files'); await until(/Choose all six/); answers.push([...tones].reverse()); await click('Choose all six'); await until(/5\.1 surround/); assert.match(await text(), /tone_Ls\.wav/);
    assert.ok(await primaryOff(), 'a title is still needed'); await type('Film title', 'Night Sky'); await type('Your name', 'Test Artist'); answers.push(out); await click('Change'); await until(/Deliveries/); await shot('3-ready');
    await click('Prepare my film'); await until(/ready to send/, 120); await shot('4-done'); await click('Show the zip'); await wait(200); assert.match(revealed[0], /Night_Sky_DFW2027\.zip$/);

    await click('Prepare another'); await until(/Drop your finished film/); answers.push(frames); await click('Choose a folder of frames'); await until(/one high-quality H\.265/); await until(/colors look right/); await wait(3000);
    await type('Film title', 'EXR Sky'); await click('60 fps'); await click('My film has no sound'); assert.ok(await primaryOff(), 'colors not approved yet'); await shot('5-colors'); await click('The colors look right'); await wait(100); assert.ok(!(await primaryOff()));
    await click('Prepare my film'); await wait(700); await shot('6-working'); await until(/ready to send/, 180);
    const made = path.join(out, 'EXR_Sky_DFW2027', 'EXR_Sky_DFW2027_4096x4096_60fps.mp4'); assert.ok(h.near(h.patches(made, 4096), [198, 468, 708, 940].map((v, i) => (i ? v : h.patches(made, 4096)[0]))));

    w.webContents.send('menu', 'check'); await until(/Check a received/); answers.push(path.join(out, 'Night_Sky_DFW2027.zip')); await click('Choose a zip'); await until(/Complete and unchanged/); await shot('7-check');
    assert.deepEqual(errors, []); console.log('UI OK');
  } catch (e) { console.error('UI FAILED', e); code = 1; }
  // Windows keeps the settings folder locked while the app is open, so a failed clean-up must not stop the exit.
  try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* the system clears its temp folder */ }
  app.exit(code);
});
