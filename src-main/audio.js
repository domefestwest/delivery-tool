/**
 * audio.js: turns whatever sound the artist has into what the theater plays:
 * one 48 kHz 24-bit WAV (5.1 in the order L R C LFE Ls Rs, or stereo), kept
 * separate from the picture. 5.1 films also get six mono files as a backup.
 *
 * Levels are never changed. They are measured and reported.
 */
const path = require('path');
const { ffmpeg, ffmpegWithProgress } = require('./engine');
const { fileArg } = require('./probe');

const CHANNELS = ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'];
const FF = ['FL', 'FR', 'FC', 'LFE', 'BL', 'BR'];
const SAME = { SL: 'BL', SR: 'BR' };

/** Where each of L R C LFE Ls Rs sits in a six-channel stream, and whether the file said so. Pure. */
function channelOrder(layout) {
  if (/^5\.1(\(side\))?$/.test(layout)) return { order: [0, 1, 2, 3, 4, 5], known: true };
  const names = (layout.match(/\(([A-Z+]+)\)/) || [])[1];
  if (names) {
    const list = names.split('+').map((n) => SAME[n] || n);
    const order = FF.map((n) => list.indexOf(n));
    if (list.length === 6 && !order.includes(-1)) return { order, known: true };
    return null;
  }
  return /^6\.0|hexagonal/.test(layout) ? null : { order: [0, 1, 2, 3, 4, 5], known: false };
}

const problem = (message) => ({ ok: false, message });

/** Decide how to use the streams of one file. Pure. */
function planFromStreams(file, streams, { embedded = false } = {}) {
  const where = embedded ? 'The sound inside this video' : 'This file';
  const six = streams.find((s) => s.channels === 6);
  if (six) {
    const o = channelOrder(six.layout);
    if (!o) return problem(`${where} has six channels, but they are not labelled as 5.1. Please export standard 5.1 (L R C LFE Ls Rs).`);
    return {
      ok: true, layout: '5.1', kind: 'one', inputs: [{ file, stream: six.stream }], order: o.order, duration: six.duration,
      warnings: o.known ? [] : ['The channels in this file are not labelled. They will be read as L, R, C, LFE, Ls, Rs. Check the levels below.'],
    };
  }
  if (streams.length === 6 && streams.every((s) => s.channels === 1)) {
    return {
      ok: true, layout: '5.1', kind: 'six', inputs: streams.map((s) => ({ file, stream: s.stream })), duration: streams[0].duration,
      warnings: ['The sound is six separate mono tracks. They will be read as L, R, C, LFE, Ls, Rs. Check the levels below.'],
    };
  }
  const big = streams.find((s) => s.channels > 2);
  if (big) return problem(`${where} has ${big.channels} channels. The theater plays 5.1 or stereo. Please export one of those${[4, 9, 16].includes(big.channels) ? ' (Ambisonic sound cannot be used directly)' : ''}.`);
  const two = streams.find((s) => s.channels === 2);
  if (two) {
    return { ok: true, layout: 'stereo', kind: 'one', inputs: [{ file, stream: two.stream }], order: [0, 1], duration: two.duration, warnings: ['This is stereo. If you have a 5.1 mix, please use that instead.'] };
  }
  if (streams.length === 2 && streams.every((s) => s.channels === 1)) {
    return { ok: true, layout: 'stereo', kind: 'pair', inputs: streams.map((s) => ({ file, stream: s.stream })), duration: streams[0].duration, warnings: ['The sound is two mono tracks. They will be used as left and right.'] };
  }
  return problem(`${where} is mono. The theater plays 5.1 or stereo. Please export one of those, or contact us.`);
}

/** @param files six {file, streams} in the order L R C LFE Ls Rs. Pure. */
function planFromSix(files) {
  for (let i = 0; i < 6; i++) {
    const f = files[i];
    if (!f) return problem(`The ${CHANNELS[i]} file is missing.`);
    if (f.streams.length !== 1 || f.streams[0].channels !== 1) return problem(`${path.basename(f.file)} is not mono. Each of the six files must hold one channel.`);
  }
  if (new Set(files.map((f) => f.file)).size !== 6) return problem('The same file was chosen for more than one channel.');
  const lengths = files.map((f) => f.streams[0].duration);
  if (Math.max(...lengths) - Math.min(...lengths) > 0.05) return problem('The six files are not the same length. Please export them again from the same start to the same end.');
  return { ok: true, layout: '5.1', kind: 'six', inputs: files.map((f) => ({ file: f.file, stream: 0 })), duration: lengths[0], warnings: [] };
}

/** Match file names such as "Film_Ls.wav" or "mix.left surround.wav" to a channel. Pure. */
function guessChannel(name) {
  const t = path.basename(name).replace(/\.[^.]+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const tail = t.slice(-2).join(' ');
  if (/^(ls|sl|bl|lsur|lsurr|lss|lrs)$/.test(t.at(-1)) || /left (surround|sur|rear|back)$|(surround|rear|back) left$/.test(tail)) return 'Ls';
  if (/^(rs|sr|br|rsur|rsurr|rss|rrs)$/.test(t.at(-1)) || /right (surround|sur|rear|back)$|(surround|rear|back) right$/.test(tail)) return 'Rs';
  for (const w of [...t].reverse()) {
    if (/^(lfe|sub|subwoofer)$/.test(w)) return 'LFE';
    if (/^(c|fc|ctr|center|centre)$/.test(w)) return 'C';
    if (/^(l|fl|lf|left)$/.test(w)) return 'L';
    if (/^(r|fr|rf|right)$/.test(w)) return 'R';
  }
  return null;
}

/** The one filter graph used for both measuring and writing, ending in [out]. Pure. */
function graph(plan, rate, tail = '') {
  const end = `aresample=${rate}${tail ? `,${tail}` : ''}[out]`;
  if (plan.kind === 'one') {
    const layout = plan.layout === '5.1' ? '5.1' : 'stereo';
    const map = plan.order.map((from, i) => `${from}-${FF[i]}`).join('|');
    return `[0:a:${plan.inputs[0].stream}]channelmap=map=${map}:channel_layout=${layout},${end}`;
  }
  const n = plan.inputs.length;
  const files = [...new Set(plan.inputs.map((i) => i.file))];
  const legs = plan.inputs.map((inp, i) => `[${files.indexOf(inp.file)}:a:${inp.stream}]aresample=${rate}[m${i}]`);
  const map = plan.inputs.map((_, i) => `${i}.0-${FF[i]}`).join('|');
  return `${legs.join(';')};${plan.inputs.map((_, i) => `[m${i}]`).join('')}join=inputs=${n}:channel_layout=${n === 6 ? '5.1' : 'stereo'}:map=${map},${end}`;
}

function inputArgs(plan) {
  return [...new Set(plan.inputs.map((i) => i.file))].flatMap((f) => ['-vn', '-i', fileArg(f)]);
}

function wavArgs(plan, rate, out) {
  return ['-v', 'error', '-n', ...inputArgs(plan), '-filter_complex', graph(plan, rate), '-map', '[out]',
    '-c:a', 'pcm_s24le', '-rf64', 'auto', '-map_metadata', '-1', '-f', 'wav', fileArg(out)];
}

function backupArgs(combined, outs) {
  const args = ['-v', 'error', '-n', '-i', fileArg(combined), '-filter_complex',
    `[0:a]channelsplit=channel_layout=5.1${FF.map((c) => `[${c}]`).join('')}`];
  outs.forEach((o, i) => args.push('-map', `[${FF[i]}]`, '-c:a', 'pcm_s24le', '-rf64', 'auto', '-map_metadata', '-1', '-f', 'wav', fileArg(o)));
  return args;
}

const num = (s) => { const v = parseFloat(s); return Number.isFinite(v) ? v : -Infinity; };

/** Read astats and ebur128 output. Pure. */
function parseLevels(stderr, layout) {
  const names = layout === '5.1' ? CHANNELS : ['L', 'R'];
  const body = stderr.split(/Overall/)[0];
  const channels = body.split(/Channel: \d+/).slice(1).map((b, i) => ({
    name: names[i],
    peak: num((b.match(/Peak level dB: (\S+)/) || [])[1]),
    rms: num((b.match(/RMS level dB: (\S+)/) || [])[1]),
  }));
  const summary = stderr.slice(stderr.lastIndexOf('Integrated loudness'));
  return { channels, lufs: num((summary.match(/I:\s+(\S+) LUFS/) || [])[1]), truePeak: num((summary.match(/Peak:\s+(\S+) dBFS/) || [])[1]) };
}

/** Pure. */
function levelWarnings(levels, plan, target, lfeHighDb) {
  const w = [];
  const loud = levels.channels.some((c) => c.peak > -70);
  if (!loud) return ['The sound is silent.'];
  const quiet = levels.channels.filter((c) => c.peak <= -70).map((c) => c.name);
  if (quiet.length) w.push(`Nothing can be heard in: ${quiet.join(', ')}. That is fine if you meant it.`);
  if (levels.channels.some((c) => c.peak >= 0)) w.push('The loudest moments reach the maximum level and may distort.');
  if (Number.isFinite(levels.lufs) && Math.abs(levels.lufs - target) > 6) {
    w.push(`The overall loudness is ${levels.lufs.toFixed(1)} LUFS. We suggest about ${target}. The tool does not change your levels.`);
  }
  if (lfeHighDb != null && levels.channels[3] && levels.channels[3].peak > -60 && lfeHighDb > levels.channels[3].rms - 10) {
    w.push('The LFE (subwoofer) channel holds a lot of high-pitched sound. The channels may be in a different order from L, R, C, LFE, Ls, Rs. Please check.');
  }
  return w;
}

async function measure(plan, spec, opts) {
  const base = ['-v', 'info', '-nostats', ...inputArgs(plan), '-filter_complex'];
  const all = await ffmpeg([...base, graph(plan, spec.sampleRate, 'astats=measure_overall=none,ebur128=peak=true:framelog=quiet'), '-map', '[out]', '-f', 'null', '-'], opts);
  const levels = parseLevels(all.stderr, plan.layout);
  let high = null;
  if (plan.layout === '5.1') {
    const r = await ffmpeg([...base, graph(plan, spec.sampleRate, 'pan=mono|c0=c3,highpass=f=500,highpass=f=500,astats=measure_overall=none'), '-map', '[out]', '-f', 'null', '-'], opts);
    high = num((r.stderr.match(/RMS level dB: (\S+)/) || [])[1]);
  }
  return { ...levels, warnings: levelWarnings(levels, plan, spec.targetLufs, high) };
}

async function writeWav(plan, spec, out, onProgress, opts) {
  await ffmpegWithProgress(wavArgs(plan, spec.sampleRate, out), { ...opts, onProgress: (p) => onProgress && plan.duration && onProgress(Math.min(1, p.seconds / plan.duration)) });
}

const writeBackup = (combined, outs, opts) => ffmpeg(backupArgs(combined, outs), opts);

module.exports = { CHANNELS, channelOrder, planFromStreams, planFromSix, guessChannel, graph, wavArgs, backupArgs, parseLevels, levelWarnings, measure, writeWav, writeBackup };
