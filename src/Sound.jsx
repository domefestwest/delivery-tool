import { useState } from 'react';
import { clock } from './format.js';

const api = window.delivery;
const WAYS = [
  ['embedded', 'Use the sound in my video'],
  ['file', 'One sound file (5.1 or stereo)'],
  ['six', 'Six mono files (L, R, C, LFE, Ls, Rs)'],
  ['none', 'My film has no sound'],
];

export default function Sound({ info, picture, sound, onSound }) {
  const [busy, setBusy] = useState(false);
  const way = sound?.kind === 'embedded-offer' ? null : sound?.kind;
  const ways = WAYS.filter(([k]) => k !== 'embedded' || picture.hasSound);

  const run = async (kind, promise) => {
    setBusy(true);
    const r = await promise;
    setBusy(false);
    if (!r) return;
    onSound(r.error ? { kind, ok: false, message: r.error } : { kind, ...r });
  };
  const choose = (kind) => {
    if (kind === 'six') run(kind, api.pickSound('six-reset'));
    else if (kind === 'file') onSound({ kind });
    else run(kind, api.pickSound(kind));
  };
  const length = picture.seconds;
  const off = sound?.ok && !sound.none && length > 0 ? Math.abs(sound.seconds - length) : 0;

  return (
    <section>
      <h2>Sound</h2>
      <fieldset disabled={busy}>
        <legend className="hidden">Where is your sound?</legend>
        {ways.map(([k, text]) => <label key={k} className="choice"><input type="radio" name="sound" checked={way === k} onChange={() => choose(k)} />{text}</label>)}
      </fieldset>
      {way === 'file' && <div className="row"><button type="button" disabled={busy} onClick={() => run('file', api.pickSound('file'))}>{sound.name ? 'Choose another…' : 'Choose the sound file…'}</button>{sound.name && <span className="path">{sound.name}</span>}</div>}
      {way === 'six' && (
        <>
          <div className="row"><button type="button" disabled={busy} onClick={() => run('six', api.pickSound('six'))}>Choose all six at once…</button></div>
          <ul className="six">{info.channels.map((c, i) => <li key={c}><b>{c}</b><span className="path">{sound.channels?.[i] || 'Not chosen'}</span><button type="button" disabled={busy} aria-label={`Choose the ${c} file`} onClick={() => run('six', api.pickChannel(i))}>Choose…</button></li>)}</ul>
        </>
      )}
      {busy && <p role="status">Listening to the whole film to measure the levels…</p>}
      {!busy && sound && sound.message && <div className="note bad" role="alert"><p>{sound.message}</p></div>}
      {!busy && sound?.ok && !sound.none && (
        <div className="note good" role="status">
          <strong>{sound.layout === '5.1' ? '5.1 surround' : 'Stereo'}, {clock(sound.seconds)}</strong>
          <ul className="levels">{sound.levels.channels.map((c) => (
            <li key={c.name}><b>{c.name}</b><meter min={-60} max={0} value={Math.max(-60, c.peak ?? -60)}>{c.peak}</meter><span>{c.peak === null || c.peak < -70 ? 'silent' : `${c.peak.toFixed(1)} dB peak`}</span></li>
          ))}</ul>
          {sound.levels.lufs !== null && <p>Overall loudness {sound.levels.lufs.toFixed(1)} LUFS. Your levels are not changed.</p>}
          {(sound.warnings.length > 0 || off > 0.5) && <ul className="warn">{off > 0.5 && <li>The sound is {off.toFixed(1)} seconds {sound.seconds > length ? 'longer' : 'shorter'} than the picture. They play separately in the theater, so please check that they start together.</li>}{sound.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        </div>
      )}
      {sound?.none && <div className="note" role="status"><p>The delivery record will say that this film is silent.</p></div>}
    </section>
  );
}
