/**
 * classify.js: decides what happens to a picture source. Pure, no I/O.
 *
 *   pass    already right for the dome: deliver the artist's own file, bit for bit
 *   encode  make one high-quality H.265 file from it
 *   stop    a person has to decide: explain, and point to the festival
 *
 * Nothing is ever silently corrected.
 */

function bitDepth(pixFmt) {
  const f = pixFmt || '';
  if (/f(16|32)(le|be)$/.test(f)) return 32;
  if (/^(rgb|bgr)48|^(rgba|bgra)64/.test(f)) return 16;
  if (/^p[024]10(le|be)$|^x2(rgb|bgr)10/.test(f)) return 10;
  if (/^p[024]1[26](le|be)$/.test(f)) return Number(f.slice(2, 4));
  const m = f.match(/(?:p|gray|ya)(9|10|12|14|16)(le|be)$/);
  return m ? Number(m[1]) : 8;
}

function rational(r) {
  const [n, d] = String(r || '').split('/').map(Number);
  return n > 0 && d > 0 ? n / d : 0;
}

/** 'exact' rate from the allowed list, or null. 29.97 is not 30. */
function matchFrameRate(real, average, allowed) {
  const r = rational(real);
  const a = rational(average);
  const hit = allowed.find((f) => Math.abs(r - f) < 0.0005);
  if (!hit) return null;
  if (a && Math.abs(a - hit) > 0.01) return null;
  return hit;
}

function describeFps(real, average) {
  const v = rational(average) || rational(real);
  return v ? String(Number(v.toFixed(3))) : 'unknown';
}

const stop = (code, message) => ({ code, message });

function checkSize(width, height, spec) {
  if (width !== height) {
    return stop('not-square', `The picture is ${width} x ${height}. A dome master must be square (the same width and height).`);
  }
  if (width < spec.minSize) {
    return stop('too-small', `The picture is ${width} x ${height}. The smallest size we can show is ${spec.minSize} x ${spec.minSize}, and enlarging it here would only soften it.`);
  }
  if (width % 2) return stop('odd-size', `The picture is ${width} x ${height}. The size must be an even number of pixels.`);
  return null;
}

/** @param info normalised output of probe.readVideo */
function classifyVideo(info, spec) {
  const problems = [];
  const warnings = [];
  const rates = spec.frameRates.join(' or ');

  const size = checkSize(info.width, info.height, spec);
  if (size) problems.push(size);

  const fps = matchFrameRate(info.realRate, info.avgRate, spec.frameRates);
  if (!fps) {
    const seen = describeFps(info.realRate, info.avgRate);
    problems.push(stop('frame-rate',
      `This video runs at ${seen} frames per second. It needs to be exactly ${rates}. Please export it again at ${rates} from your editing software. If that is not possible, contact us before converting it.`));
  }
  if (info.interlaced) problems.push(stop('interlaced', 'This video is interlaced. Please export it again as progressive.'));
  if (info.rotation) problems.push(stop('rotated', 'This video has a rotation flag, so it may show turned on some systems. Please export it again without rotation.'));
  if (info.sar && info.sar !== '1:1' && info.sar !== '0:1') {
    problems.push(stop('pixel-shape', 'This video uses non-square pixels. Please export it again with square pixels.'));
  }
  if (!(info.duration > 0)) problems.push(stop('no-duration', 'The length of this video could not be read. The file may be incomplete.'));

  const hdr = ['smpte2084', 'arib-std-b67'].includes(info.transfer);
  const wide = ['bt2020', 'smpte431', 'smpte432'].includes(info.primaries);
  if (hdr || wide) {
    problems.push(stop('color', `This video is marked as ${hdr ? 'HDR' : 'wide color'}. The dome uses standard color (Rec.709). Please export a Rec.709 version, or contact us.`));
  }

  const isHevc = info.codec === 'hevc';
  const goodDepth = info.bitDepth === 10;
  const goodBox = ['.mp4', '.mov', '.m4v'].includes(info.ext);
  let decision = 'encode';
  if (isHevc && goodDepth && info.width <= spec.maxSize) {
    if (goodBox) decision = 'pass';
    else problems.push(stop('container', 'This is good H.265 video, but in a file type the theater cannot use. Please save it as an MP4 or MOV without re-encoding.'));
  }
  if (decision === 'encode') {
    if (info.width > spec.maxSize) warnings.push(`The picture will be reduced from ${info.width} to ${spec.maxSize} pixels, the largest size the dome can use.`);
    if (info.lossy) warnings.push('This video is already compressed, so it will be compressed a second time. If you can export ProRes, or H.265 10-bit directly, that will look better.');
    if (info.alpha) warnings.push('This video has transparency. The dome cannot show it, so check the preview.');
  }
  return finish(problems, warnings, { decision, fps, size: Math.min(info.width, spec.maxSize) });
}

/** @param seq result of sequence.scanFrames; fps chosen by the artist */
function classifyFrames(seq, spec) {
  const problems = [];
  const warnings = [];
  const size = checkSize(seq.width, seq.height, spec);
  if (size) problems.push(size);
  if (seq.gapText) problems.push(stop('missing-frames', `Some frames are missing: ${seq.gapText}. Please render them, then choose the folder again.`));
  if (seq.badFrames.length) {
    problems.push(stop('bad-frames', `${seq.badTotal} frame${seq.badTotal === 1 ? ' is' : 's are'} empty, damaged or a different size, starting with ${seq.badFrames[0]}. Please render ${seq.badTotal === 1 ? 'it' : 'them'} again.`));
  }
  if (seq.width > spec.maxSize) warnings.push(`The picture will be reduced from ${seq.width} to ${spec.maxSize} pixels, the largest size the dome can use.`);
  if (seq.otherSequences.length) {
    warnings.push(`This folder also holds other numbered images (${seq.otherSequences.slice(0, 3).join(', ')}). Only ${seq.label} will be used.`);
  }
  return finish(problems, warnings, { decision: 'encode', fps: null, size: Math.min(seq.width, spec.maxSize) });
}

function finish(problems, warnings, rest) {
  return { ...rest, decision: problems.length ? 'stop' : rest.decision, problems, warnings };
}

module.exports = { bitDepth, rational, matchFrameRate, describeFps, classifyVideo, classifyFrames };
