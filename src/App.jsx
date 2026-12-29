import { useCallback, useEffect, useRef, useState } from 'react';
import Picture from './Picture.jsx';
import Sound from './Sound.jsx';
import Working from './Working.jsx';
import Done from './Done.jsx';
import Check from './Check.jsx';

const api = window.delivery;

export default function App() {
  const [info, setInfo] = useState(null);
  const [view, setView] = useState('form'); // form | working | done | check
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [contact, setContact] = useState('');
  const [picture, setPicture] = useState(null);
  const [fps, setFps] = useState(null);
  const [approved, setApproved] = useState(false);
  const [sound, setSound] = useState(null);
  const [output, setOutput] = useState('');
  const [fast, setFast] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const errorRef = useRef(null);

  const reset = useCallback(() => {
    api.clearPicture();
    setPicture(null); setFps(null); setApproved(false); setSound(null); setTitle(''); setResult(null); setError(null); setFast(false); setView('form');
  }, []);

  useEffect(() => {
    api.info().then((i) => { setInfo(i); setArtist(i.settings.artist); setContact(i.settings.contact); setOutput(i.settings.output); });
    const off = [api.onProgress(setProgress), api.onMenu((m) => (m === 'new' ? reset() : setView('check')))];
    // A file dropped outside the drop area would otherwise do nothing, or navigate.
    const stop = (e) => e.preventDefault();
    window.addEventListener('dragover', stop); window.addEventListener('drop', stop);
    return () => { off.forEach((f) => f()); window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, [reset]);
  useEffect(() => { if (error && errorRef.current) errorRef.current.focus(); }, [error]);
  if (!info) return null;

  const choosePicture = (p) => { setPicture(p); setFps(p?.fps || null); setApproved(false); setSound(p?.hasSound ? { kind: 'embedded-offer' } : null); };
  const ready = picture && picture.decision !== 'stop';
  const soundReady = sound && (sound.none || sound.ok);
  const missing = [
    !title.trim() && 'the film title', !ready && 'your film', ready && !fps && 'the frame rate',
    ready && picture.needsApproval && !approved && 'your OK on the colors', !soundReady && 'the sound',
  ].filter(Boolean);

  const start = async () => {
    setError(null); setProgress({ phase: 'sound', fraction: 0 }); setView('working');
    const r = await api.start({ title, artist, contact, fps, approved, fast, noSound: Boolean(sound.none) });
    if (r.error) { setView('form'); if (!r.cancelled) setError(r); } else { setResult(r); setView('done'); }
  };

  return (
    <main>
      <header>
        <h1>Dome Fest West <span>Delivery Tool</span></h1>
        <p>Prepares your finished film for the dome. Your original files are never changed, and nothing is sent anywhere.</p>
      </header>

      {view === 'working' && <Working progress={progress} picture={picture} onCancel={() => api.cancel()} />}
      {view === 'done' && <Done result={result} contact={info.contact} onNew={reset} />}
      {view === 'check' && <Check onBack={() => setView('form')} />}

      {view === 'form' && (
        <form onSubmit={(e) => { e.preventDefault(); if (!missing.length) start(); }}>
          {error && (
            <div className="note bad" role="alert" tabIndex={-1} ref={errorRef}>
              <strong>The delivery was not finished.</strong>
              <p>{error.error}</p>
              {error.kept && <p>Your encoded video was kept in the folder "{error.kept}".</p>}
              {error.detail && <details><summary>Technical details</summary><pre>{error.detail}</pre></details>}
              <p>If this keeps happening, <button type="button" className="link" onClick={api.contact}>contact us</button>.</p>
            </div>
          )}

          <section>
            <h2>About the film</h2>
            <label>Film title<input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
            <div className="pair">
              <label>Your name<input value={artist} maxLength={200} onChange={(e) => setArtist(e.target.value)} /></label>
              <label>Email<input type="email" value={contact} maxLength={200} onChange={(e) => setContact(e.target.value)} /></label>
            </div>
          </section>

          <Picture info={info} picture={picture} onPicture={choosePicture} fps={fps} onFps={setFps} approved={approved} onApproved={setApproved} />
          {ready && <Sound info={info} picture={picture} sound={sound} onSound={setSound} />}

          {ready && (
            <section>
              <h2>Save the delivery</h2>
              <div className="row"><span className="path" title={output}>{output}</span><button type="button" onClick={async () => { const r = await api.pickOutput(); if (r.output) setOutput(r.output); }}>Change…</button></div>
              {picture.decision === 'encode' && (
                <label className="tick"><input type="checkbox" checked={fast} onChange={(e) => setFast(e.target.checked)} />
                  <span>Use the graphics card. Faster, but the standard method gives better quality.</span></label>
              )}
              {picture.decision === 'encode' && <p className="hint">Encoding a dome film can take many hours. Plug in your computer and leave it on. Keep your original film: this makes a separate copy.</p>}
            </section>
          )}

          <footer>
            <button type="submit" className="primary" disabled={missing.length > 0}>Prepare my film</button>
            {missing.length > 0 && <p className="hint">Still needed: {missing.join(', ')}.</p>}
          </footer>
        </form>
      )}
      <p className="version">Version {info.version}. Questions? <button type="button" className="link" onClick={api.contact}>{info.contact}</button></p>
    </main>
  );
}
