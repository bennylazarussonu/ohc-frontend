import { useEffect, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import { Button, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { WorkerFields, workerPayload } from './worker-fields.jsx';
import { clinicalDate } from './worker-age.js';
import './worker-create-compact.css';

export function CreateWorkerPanel({ api, onClose, onSaved }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [captureTarget, setCaptureTarget] = useState(null);
  const [newWorker] = useState(() => ({ date_of_joining: clinicalDate() }));
  const saving = useRef(false), mounted = useRef(true), errorRegion = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (error) errorRegion.current?.focus(); }, [error]);
  return <RecordDialog title="Add worker" description="Only Name is required." headerActions={<div className="worker-create-capture-action" ref={setCaptureTarget} />} className="worker-create-dialog worker-create-compact" trapFocus busy={busy} onClose={onClose}>
    <form onSubmit={async event => {
      event.preventDefault(); if (saving.current) return;
      const { version: _version, weight: _weight, blood: _blood, ...payload } = workerPayload(event.currentTarget);
      saving.current = true; setBusy(true); setError('');
      try { const worker = await api.post('/workers', payload); if (mounted.current) onSaved(worker); }
      catch (failure) { if (mounted.current) setError(`${failure.message}${!failure.status || failure.status >= 500 ? ' The save could not be confirmed. Your details are kept; check the register before trying again.' : ''}`); }
      finally { saving.current = false; if (mounted.current) setBusy(false); }
    }}><div className="worker-create-body"><fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">Worker registration</legend><WorkerFields api={api} worker={newWorker} includeClinical={false} registration captureTarget={captureTarget} captureDisabled={busy} /></fieldset><div ref={errorRegion} tabIndex={-1}><Notice>{error}</Notice></div></div><footer className="worker-create-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" busy={busy} disabled={busy}><Save size={16} aria-hidden="true" />Save worker</Button></footer></form>
  </RecordDialog>;
}
