import { useEffect, useState } from 'react';
import { bytes, clock } from './format.js';

const api = window.delivery;

/** For the festival team: confirm that what arrived is what the artist packed. */
export default function Check({ onBack }) {
  const [r, setR] = useState(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState(0);
  useEffect(() => api.onCheck(setF), []);
  const go = async (kind) => { setR(null); setF(0); setBusy(true); const x = await api.check(kind); setBusy(false); setR(x); };
  return (
    <section>
      <h2>Check a received delivery</h2>
      <p>Confirms that every file arrived complete and unchanged.</p>
      <div className="row"><button type="button" disabled={busy} onClick={() => go('zip')}>Choose a zip…</button><button type="button" disabled={busy} onClick={() => go('folder')}>Choose an unzipped folder…</button><button type="button" disabled={busy} onClick={onBack}>Back</button></div>
      {busy && <p role="status">Reading… <progress max="1" value={f} aria-label="Checking" /> {Math.floor(f * 100)}%</p>}
      {r?.error && <div className="note bad" role="alert"><p>{r.error}</p></div>}
      {r && !r.error && (
        <div className={`note ${r.ok ? 'good' : 'bad'}`} role="status">
          <strong>{r.ok ? 'Complete and unchanged' : 'Something is wrong with this delivery'}</strong>
          <p className="facts">{[r.film, r.artist, r.contact, r.created].filter(Boolean).join(', ')}</p>
          {r.picture && <p className="facts">{r.picture.size} x {r.picture.size}, {r.picture.fps} fps, {clock(r.picture.seconds)}, {r.picture.format}{r.sound ? `. Sound: ${r.sound.layout}` : '. No sound'}</p>}
          <ul>{r.files.map((x) => <li key={x.name}>{x.name} ({bytes(x.bytes)}): {x.ok ? `OK, MD5 ${x.md5}` : x.reason}</li>)}</ul>
          {r.notes.length > 0 && <><strong>Notes from the artist's side</strong><ul>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul></>}
        </div>
      )}
    </section>
  );
}
