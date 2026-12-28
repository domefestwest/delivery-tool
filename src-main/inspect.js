/** inspect.js: looks at what the artist chose and says what will happen to it. */
const path = require('path');
const { readVideo, readAudio } = require('./probe');
const { classifyVideo, classifyFrames } = require('./classify');
const { scanFrames } = require('./sequence');
const audio = require('./audio');

async function inspectVideo(file, spec, opts) {
  const info = await readVideo(file, opts);
  const source = { kind: 'video', name: path.basename(file), ...info };
  return { source, verdict: classifyVideo(info, spec) };
}

async function inspectFrames(folder, spec, opts = {}) {
  const seq = await scanFrames(folder, (f) => readVideo(f, opts), opts);
  const source = { kind: 'frames', name: path.basename(folder), bytes: 0, ...seq };
  return { source, verdict: classifyFrames(seq, spec) };
}

/** choice: { kind: 'embedded', source } | { kind: 'file', file } | { kind: 'six', files: [L,R,C,LFE,Ls,Rs] } */
async function inspectSound(choice, spec, opts) {
  let plan;
  if (choice.kind === 'embedded') {
    if (!choice.source.audio || !choice.source.audio.length) return { ok: false, message: 'There is no sound inside this video.' };
    plan = audio.planFromStreams(choice.source.file, choice.source.audio.map((s) => ({ ...s, duration: s.duration || choice.source.duration })), { embedded: true });
  } else if (choice.kind === 'file') plan = audio.planFromStreams(choice.file, await readAudio(choice.file, opts));
  else plan = audio.planFromSix(await Promise.all(choice.files.map(async (f) => f && { file: f, streams: await readAudio(f, opts) })));
  if (!plan.ok) return plan;
  const levels = await audio.measure(plan, spec, opts);
  return { ok: true, plan, levels, warnings: [...plan.warnings, ...levels.warnings] };
}

module.exports = { inspectVideo, inspectFrames, inspectSound };
