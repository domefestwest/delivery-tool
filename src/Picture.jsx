import { useEffect, useRef, useState } from 'react';
import { bytes, clock } from './format.js';

const api = window.delivery;

export default function Picture({ info, picture, onPicture, fps, onFps, approved, onApproved }) {
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(0);
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => api.onScan(setScan), []);

  const take = async (promise) => {
    setError(''); setScan(0); setBusy(true);
    const r = await promise;
    setBusy(false);
    if (!r) return;
    if (r.error) { if (!r.cancelled) { setError(r.error); onPicture(null); } } else onPicture(r);
  };
  const pick = (kind) => take(api.pickPicture(kind));
  const drop = (e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !busy) take(api.dropPicture(f)); };

  return (
    <section>
      <h2>Picture</h2>
      <div className={`drop${over ? ' over' : ''}${picture ? ' small' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop} aria-busy={busy}>
        {busy ? <p role="status">Looking at your film…{scan > 0 && ` ${Math.round(scan * 100)}%`}</p> : (
          <>
            {!picture && <p>Drop your finished film here, or a folder of frames.</p>}
            <div className="row center">
              <button type="button" onClick={() => pick('video')}>{picture ? 'Choose another video…' : 'Choose a video…'}</button>
              <button type="button" onClick={() => pick('frames')}>Choose a folder of frames…</button>
            </div>
            {!picture && <p className="hint">Square, {info.minSize} to {info.maxSize} pixels, {info.frameRates.join(' or ')} frames per second. H.265, ProRes, H.264, or PNG, EXR and TIFF frames.</p>}
          </>
        )}
      </div>
      {error && <div className="note bad" role="alert"><p>{error}</p></div>}
      {picture && !busy && <Verdict picture={picture} info={info} />}
      {picture && !busy && picture.decision !== 'stop' && picture.kind === 'frames' && (
        <fieldset>
          <legend>Frame rate you rendered at</legend>
          {info.frameRates.map((r) => <label key={r} className="choice"><input type="radio" name="fps" checked={fps === r} onChange={() => onFps(r)} />{r} fps<small>{clock(picture.frames / r)} long</small></label>)}
          <p className="hint">Rendered at another rate? Stop here and <button type="button" className="link" onClick={api.contact}>contact us</button>.</p>
        </fieldset>
      )}
      {picture && !busy && picture.decision === 'encode' && <Preview key={`${picture.name}${picture.frames}`} picture={picture} approved={approved} onApproved={onApproved} />}
    </section>
  );
}

function Verdict({ picture: p, info }) {
  const facts = [`${p.width} x ${p.height}`, p.label, `${p.bitDepth}-bit`, p.fps && `${p.fps} fps`, p.seconds > 0 ? clock(p.seconds) : `${p.frames} frames`, p.bytes > 0 && bytes(p.bytes)].filter(Boolean);
  return (
    <div className={`note ${p.decision === 'stop' ? 'bad' : 'good'}`} role="status">
      <strong>{p.name}</strong>
      <p className="facts">{facts.join(', ')}</p>
      {p.decision === 'pass' && <p>This file is ready for the dome. It will be delivered exactly as it is, with no loss of quality.</p>}
      {p.decision === 'encode' && <p>This will be made into one high-quality H.265 file for the dome.</p>}
      {p.decision === 'stop' && (
        <>
          <p>This cannot be delivered yet:</p>
          <ul>{p.problems.map((x) => <li key={x.code}>{x.message}</li>)}</ul>
          <p>Not sure what to do? <button type="button" className="link" onClick={api.contact}>Write to {info.contact}</button> before you change anything.</p>
        </>
      )}
      {p.decision !== 'stop' && p.warnings.length > 0 && <ul>{p.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
    </div>
  );
}

function Preview({ picture, approved, onApproved }) {
  const [at, setAt] = useState(0.5);
  const [shot, setShot] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const latest = useRef(0);
  useEffect(() => {
    const mine = ++latest.current;
    setBusy(true);
    const t = setTimeout(async () => {
      const r = await api.preview(at);
      if (mine !== latest.current) return;
      setBusy(false);
      if (r.error) { setShot(null); setError(r.error); onApproved(false); } else { setError(''); setShot(r.image); }
    }, 250);
    return () => clearTimeout(t);
  }, [at]); // eslint-disable-line

  return (
    <div className="preview">
      <h3>How it will look</h3>
      <div className="frame">{shot && <img src={shot} alt="A frame of your film with the final colors" className={busy ? 'dim' : ''} />}{busy && !shot && <p role="status">Preparing a preview…</p>}{error && <p role="alert">{error}</p>}</div>
      <label className="slide">Move through the film<input type="range" min="0" max="1" step="0.01" value={at} onChange={(e) => setAt(Number(e.target.value))} /></label>
      {picture.needsApproval && (
        <>
          <p>{picture.label.startsWith('EXR') ? 'EXR frames store light, not finished colors, so they are converted to standard color (Rec.709).' : 'Your frames are treated as finished standard color (Rec.709).'} Compare this with your own version. If it looks too dark, too bright or washed out, do not continue. Contact us first.</p>
          <label className="tick strong"><input type="checkbox" checked={approved} disabled={!shot} onChange={(e) => onApproved(e.target.checked)} /><span>The colors look right to me</span></label>
        </>
      )}
    </div>
  );
}
