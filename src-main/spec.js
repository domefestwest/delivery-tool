/** spec.js: the delivery rules for this edition of the festival (one bundled file). */
const preset = require('../presets/dfw-2027.json');

module.exports = Object.freeze({
  festival: preset.festival_name,
  code: `${preset.festival_short}${preset.version}`,
  contact: preset.contact_email,
  frameRates: preset.video.allowed_framerates,
  minSize: preset.video.min_size,
  maxSize: preset.video.max_size,
  crf: preset.video.crf,
  preset: preset.video.preset,
  x265Params: preset.video.x265_params,
  vbv: preset.video.high_res_high_fps_vbv,
  sampleRate: preset.audio.sample_rate_khz * 1000,
  targetLufs: preset.audio_target_lufs,
  maxBytes: preset.delivery.max_file_size_gb * 1e9,
});
