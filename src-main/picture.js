/**
 * picture.js: colour handling, preview frames and the H.265 encode.
 * The preview runs through exactly the same colour steps as the encode, so what
 * the artist approves is what they get.
 */
const path = require('path');
const { ffmpeg, ffmpegWithProgress } = require('./engine');
const { fileArg } = require('./probe');

// Linear light to a normal display curve (sRGB), the way Blender "Standard" or After Effects saves a PNG.
const TO_DISPLAY = 'if(lte(val/maxval\\,0.0031308)\\,val*12.92\\,(1.055*pow(val/maxval\\,1/2.4)-0.055)*maxval)';

/** Colour steps from the source to 10-bit Rec.709. Pure. */
function colorFilters(source, outSize) {
  const f = [];
  if (source.kind === 'frames') {
    f.push('setparams=color_primaries=bt709:color_trc=bt709');
    if (source.ext === 'exr') f.push('format=gbrp16le', `lutrgb=r='${TO_DISPLAY}':g='${TO_DISPLAY}':b='${TO_DISPLAY}'`);
  }
  const opts = [];
  if (outSize !== source.width) opts.push(`w=${outSize}`, `h=${outSize}`);
  // An unlabelled video would otherwise be read with the old standard-definition colours.
  if (source.kind === 'video' && !isRgb(source.pixFmt) && !known(source.matrix)) opts.push('in_color_matrix=bt709');
  opts.push('out_color_matrix=bt709', 'out_range=tv', 'flags=lanczos+accurate_rnd+full_chroma_int');
  f.push(`scale=${opts.join(':')}`, 'format=yuv420p10le', 'setsar=1');
  return f;
}

const isRgb = (p) => /^(rgb|bgr|gbr|argb|abgr|x2rgb|pal8)/.test(p || '');
const known = (m) => Boolean(m && m !== 'unknown' && m !== 'reserved');

/** Colour choices a person should confirm by eye before a long encode. Pure. */
const needsApproval = (source) => source.kind === 'frames' && (source.ext === 'exr' || source.bitDepth > 8);

function inputArgs(source, fps) {
  return source.kind === 'frames'
    ? ['-f', 'image2', '-framerate', String(fps), '-start_number', String(source.start), '-i', source.pattern]
    : ['-i', fileArg(source.file)];
}

/** @param at position in the film, 0 to 1 */
function previewArgs(source, outSize, at) {
  let input;
  if (source.kind === 'frames') {
    const i = Math.min(source.files.length - 1, Math.max(0, Math.round(at * (source.files.length - 1))));
    input = ['-f', 'image2', '-pattern_type', 'none', '-i', path.join(source.folder, source.files[i])];
  } else {
    input = ['-ss', String(Math.max(0, Math.min(source.duration - 0.2, at * source.duration)).toFixed(3)), '-i', fileArg(source.file), '-map', '0:v:0'];
  }
  const show = ['scale=w=1000:h=1000:force_original_aspect_ratio=decrease:in_color_matrix=bt709:in_range=tv:flags=area+accurate_rnd+full_chroma_int', 'format=rgb24'];
  return ['-v', 'error', ...input, '-frames:v', '1', '-vf', [...colorFilters(source, outSize), ...show].join(','), '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'];
}

async function preview(source, outSize, at, opts) {
  const { stdout } = await ffmpeg(previewArgs(source, outSize, at), { ...opts, collect: true });
  if (!stdout.length) throw new Error('That moment could not be shown. Try another part of the film.');
  return `data:image/png;base64,${stdout.toString('base64')}`;
}

/** Encoder settings. 'cpu' is the reference quality. Pure. */
function encoderArgs(encoder, spec, size, fps) {
  if (encoder === 'hevc_videotoolbox') return ['-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-q:v', '75', '-allow_sw', '0'];
  if (encoder === 'hevc_nvenc') return ['-c:v', 'hevc_nvenc', '-profile:v', 'main10', '-preset', 'p7', '-rc', 'constqp', '-qp', '18'];
  const heavy = size >= 8192 && fps >= spec.vbv.trigger_framerate;
  const vbv = heavy ? `:vbv-maxrate=${spec.vbv.vbv_maxrate}:vbv-bufsize=${spec.vbv.vbv_bufsize}` : '';
  return ['-c:v', 'libx265', '-preset', spec.preset, '-crf', String(spec.crf), '-x265-params',
    `${spec.x265Params}${vbv}:colorprim=bt709:transfer=bt709:colormatrix=bt709:range=limited:log-level=error`];
}

function encodeArgs({ source, fps, size, encoder, spec, out }) {
  // Every source frame becomes exactly one output frame at the exact rate.
  const filters = [...colorFilters(source, size), `setpts=N/(${fps}*TB)`].join(',');
  return ['-v', 'error', '-n', ...inputArgs(source, fps), '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
    '-vf', filters, '-r', String(fps), ...encoderArgs(encoder, spec, size, fps),
    '-pix_fmt', encoder === 'cpu' ? 'yuv420p10le' : 'p010le',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-tag:v', 'hvc1', '-f', 'mp4', fileArg(out)];
}

async function encode(job, onProgress, opts) {
  return ffmpegWithProgress(encodeArgs(job), { ...opts, onProgress });
}

/** Try the graphics card for real, at the real size. Returns the encoder name or null. */
async function findGraphicsEncoder(size, fps, spec, opts) {
  const tries = { darwin: ['hevc_videotoolbox'], win32: ['hevc_nvenc'] }[process.platform] || [];
  for (const enc of tries) {
    try {
      await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `color=c=gray:s=${size}x${size}:r=${fps}:d=0.2,format=yuv420p10le`, '-frames:v', '4',
        ...encoderArgs(enc, spec, size, fps), '-pix_fmt', 'p010le', '-f', 'null', '-'], opts);
      return enc;
    } catch (err) { if (err.cancelled) throw err; }
  }
  return null;
}

/** Decode short pieces at the start, middle and end. A cut-off copy fails at the end. */
async function decodeSamples(file, duration, opts) {
  const points = [0, duration / 2, Math.max(0, duration - 0.4)];
  for (const at of points) {
    let frames = 0;
    const { stderr } = await ffmpegWithProgress(['-v', 'error', '-ss', at.toFixed(3), '-i', fileArg(file), '-map', '0:v:0', '-frames:v', '6', '-f', 'null', '-'],
      { ...opts, onProgress: (p) => { frames = p.frame; } });
    if (!frames || stderr.trim()) {
      const err = new Error('The video could not be played back all the way through. It may be damaged or only partly copied.');
      err.detail = stderr.trim().slice(-600);
      throw err;
    }
  }
}

module.exports = { colorFilters, needsApproval, previewArgs, preview, encoderArgs, encodeArgs, encode, findGraphicsEncoder, decodeSamples };
