import { useEffect, useRef } from 'react';
import { bytes } from './format.js';

export default function Done({ result, contact, onNew }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <section>
      <h2 tabIndex={-1} ref={heading}>Your film is ready to send</h2>
      <div className="note good">
        <strong>{result.zip}</strong>
        <p>{bytes(result.bytes)}, saved in "{result.folder}". Every file inside was read back and checked.</p>
        <p>{result.passed ? 'Your video was packed exactly as you made it.' : 'Your film was made into one H.265 file. Please watch it once before you send it. It is in the folder next to the zip.'}</p>
      </div>
      {result.notes.length > 0 && <div className="note"><strong>Worth checking</strong><ul>{result.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
      <h3>What to do next</h3>
      <p>Send us the zip file using the upload instructions in your email from Dome Fest West. If you do not have them, write to {contact}.</p>
      <p>Keep your original film and project files until after the festival.</p>
      <div className="row"><button type="button" className="primary" onClick={() => window.delivery.reveal()}>Show the zip file</button><button type="button" onClick={onNew}>Prepare another film</button></div>
    </section>
  );
}
