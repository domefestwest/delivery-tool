/** probe.js: reads what is really inside a video or audio file. */
const path = require('path');
const { ffprobeJson } = require('./engine');
const { bitDepth, rational } = require('./classify');

const LOSSY = new Set(['h264', 'hevc', 'vp9', 'mpeg4', 'mpeg2video', 'mjpeg']);

/** 'file:' stops a name such as "concat:x" or "http:x" being read as anything but a file. */
const fileArg = (p) => `file:${p}`;

function normaliseVideo(json, file) {
  const streams = json.streams || [];
  const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  if (!v) throw new Error('There is no picture in this file.');
  const rotate = (v.side_data_list || []).map((s) => Number(s.rotation) || 0).find(Boolean) || 0;
  const duration = Number(v.duration) || Number(json.format && json.format.duration) || 0;
  const fps = rational(v.avg_frame_rate) || rational(v.r_frame_rate);
  return {
    file, ext: path.extname(file).toLowerCase(), bytes: Number(json.format && json.format.size) || 0,
    index: v.index,
    codec: v.codec_name || 'unknown', codecLabel: codecLabel(v),
    lossy: LOSSY.has(v.codec_name),
    width: v.width, height: v.height, sar: v.sample_aspect_ratio,
    pixFmt: v.pix_fmt, bitDepth: bitDepth(v.pix_fmt),
    alpha: /^(yuva|gbrap|rgba|bgra|argb|abgr|ya)/.test(v.pix_fmt || ''),
    realRate: v.r_frame_rate, avgRate: v.avg_frame_rate,
    duration, frames: Number(v.nb_frames) || Math.round(duration * fps),
    interlaced: Boolean(v.field_order && !['progressive', 'unknown'].includes(v.field_order)),
    rotation: rotate,
    range: v.color_range, matrix: v.color_space, transfer: v.color_transfer, primaries: v.color_primaries,
    audio: streams.filter((s) => s.codec_type === 'audio').map(normaliseAudioStream),
  };
}

function normaliseAudioStream(s, n) {
  return {
    stream: n, codec: s.codec_name, channels: s.channels, layout: s.channel_layout || '',
    sampleRate: Number(s.sample_rate) || 0,
    bits: Number(s.bits_per_raw_sample) || Number(s.bits_per_sample) || 0,
    duration: Number(s.duration) || 0,
  };
}

function codecLabel(v) {
  if (v.codec_name === 'hevc') return 'H.265';
  if (v.codec_name === 'h264') return 'H.264';
  if (v.codec_name === 'prores') return `ProRes${v.profile && v.profile !== 'unknown' ? ` ${v.profile}` : ''}`;
  if (v.codec_name === 'dnxhd') return v.profile || 'DNxHR';
  return (v.codec_name || 'Unknown').toUpperCase();
}

async function readVideo(file, opts) {
  return normaliseVideo(await ffprobeJson(['-show_streams', '-show_format', fileArg(file)], opts), file);
}

async function readAudio(file, opts) {
  const json = await ffprobeJson(['-select_streams', 'a', '-show_streams', '-show_format', fileArg(file)], opts);
  const streams = (json.streams || []).map(normaliseAudioStream);
  if (!streams.length) throw new Error(`There is no sound in ${path.basename(file)}.`);
  const total = Number(json.format && json.format.duration) || 0;
  streams.forEach((s) => { if (!s.duration) s.duration = total; });
  return streams;
}

/** Counts every video packet, which also proves the file can be read to the end. */
async function countFrames(file, opts) {
  const json = await ffprobeJson(['-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', fileArg(file)], opts);
  return Number(json.streams && json.streams[0] && json.streams[0].nb_read_packets) || 0;
}

module.exports = { fileArg, normaliseVideo, readVideo, readAudio, countFrames };
