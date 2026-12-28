import { useEffect, useRef, useState } from 'react';
import { span } from './format.js';

const STEPS = [['sound', 'Preparing the sound'], ['picture', 'Preparing the picture'], ['package', 'Packing the zip'], ['check', 'Checking the zip']];

export default function Working({ progress, picture, onCancel }) {
  const [asking, setAsking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const began = useRef({});
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const phase = progress?.phase || 'sound';
  const now = Date.now();
  if (!began.current[phase]) began.current[phase] = now;
  const f = progress?.fraction || 0;
  const spent = (now - began.current[phase]) / 1000;
  const left = f > 0.005 && spent > 10 ? (spent / f) * (1 - f) : null;
  const at = STEPS.findIndex(([k]) => k === phase);

  return (
    <section className="working">
      <h2 tabIndex={-1} ref={heading}>Preparing your film</h2>
      <ol>{STEPS.map(([k, text], i) => (
        <li key={k} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span>{k === 'picture' && picture?.decision === 'pass' ? 'Checking the picture' : text}</span>
          {i === at && <><progress max="1" value={f} aria-label={text} /><small>{Math.floor(f * 100)}%{progress.frames ? `, frame ${progress.frame} of ${progress.frames}` : ''}{left != null && `, about ${span(left)} left`}</small></>}
          {i < at && <small>Done</small>}
        </li>
      ))}</ol>
      <p className="hint">You can use your computer for other things. Do not close this window or let the computer sleep.</p>
      {!asking && <button type="button" onClick={() => setAsking(true)}>Cancel…</button>}
      {asking && !stopping && <div className="note" role="alertdialog" aria-label="Stop this delivery?"><p>Stop now? The unfinished files are removed. Your original film stays as it is.</p><div className="row"><button type="button" autoFocus onClick={() => setAsking(false)}>Keep going</button><button type="button" onClick={() => { setStopping(true); onCancel(); }}>Stop the delivery</button></div></div>}
      {stopping && <p role="status">Stopping…</p>}
    </section>
  );
}
