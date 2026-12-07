import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Package } from 'lucide-react';
import { Button, Field, Notice, dateTime } from '../components.jsx';
import { RecordDialog } from '../record-dialog.jsx';
import { dateOnly } from '../worker-fields.jsx';

export function SupplyIssueDialog({ api, item, organisationName = '', onClose, onSaved }) {
  const [units, setUnits] = useState(''), [destination, setDestination] = useState(organisationName);
  const [preview, setPreview] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false), [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false);
  const requestKey = useRef(crypto.randomUUID()), lastAttempt = useRef(null), lock = useRef(false);
  const signature = JSON.stringify([units, destination]);
  useEffect(() => {
    if (busy || uncertain) return;
    let current = true;
    if (!Number.isInteger(Number(units)) || Number(units) < 1 || !destination.trim()) return;
    const timer = setTimeout(() => {
      setPreview(null); setError(''); setLoading(true);
      api.post('/dispensing/supplies/preview', { request_key: requestKey.current, supply_id: item.id, units: Number(units), destination: destination.trim() })
        .then(data => { if (current) setPreview({ ...data, signature }); })
        .catch(failure => { if (current) setError(failure.message); })
        .finally(() => { if (current) setLoading(false); });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
    // A save freezes its reviewed allocation until success or an explicit reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, item.id, signature, revision]);
  const close = () => { if (!lock.current && !uncertain) onClose(); };
  const save = async recover => {
    if (lock.current || (!recover && (!preview || preview.signature !== signature))) return;
    const body = recover ? lastAttempt.current : { request_key: requestKey.current, supply_id: item.id, units: Number(units), destination: destination.trim(), preview_token: preview.preview_token };
    lock.current = true; setBusy(true); setError(''); lastAttempt.current = body;
    try { const result = await api.post('/dispensing/supplies', body); onSaved(result); }
    catch (failure) { setError(failure.message); setUncertain(!failure.status || failure.status >= 500); if (failure.status && failure.status < 500) setPreview(null); }
    finally { lock.current = false; setBusy(false); }
  };
  return <RecordDialog title="Issue supplies" description={item.name} className="supply-issue-dialog" trapFocus onClose={close} busy={busy || uncertain}>
    <p className="section-note"><Package size={16} aria-hidden="true" /> Existing item, brand and batch details are used automatically. Expired stock is excluded.</p>
    <form onSubmit={event => { event.preventDefault(); save(false); }}>
      <fieldset className="worker-fieldset supply-issue-fields" disabled={busy || uncertain}>
        <legend className="sr-only">Supply issue details</legend>
        <Field label={`Quantity (${item.unit})`} type="number" min="1" max="1000000" step="1" required value={units} onChange={event => { setUnits(event.target.value); setPreview(null); setError(''); setLoading(false); }} data-autofocus />
        <Field label="Used by / location" required maxLength={200} value={destination} onChange={event => { setDestination(event.target.value); setPreview(null); setError(''); setLoading(false); }} />
      </fieldset>
      <div className="supply-allocation" aria-live="polite">
        {loading ? <p>Checking usable batches…</p> : preview && <><h3>Batch allocation</h3><p className="section-note">Earliest valid expiry first · {preview.units} {preview.unit}</p>{preview.items.map(line => <article key={line.batch_id}><div><strong>{line.manufacturer_batch || 'Recorded batch'}</strong><span>{line.brand || 'Brand not recorded'} · Expiry {dateOnly(line.expiry_date)}</span></div><strong>{line.units} {preview.unit}</strong></article>)}<p className="supply-issue-value">Stock value <strong>₹{preview.total_cost}</strong></p></>}
      </div>
      <Notice>{error}</Notice>
      {uncertain && <p className="section-note">The connection ended before we could confirm the save. Confirm this same issue before entering another; your entries are kept.</p>}
      <div className="form-actions">{uncertain ? <Button busy={busy} onClick={() => save(true)}>Confirm issue save</Button> : <><Button type="submit" busy={busy} disabled={busy || loading || !preview || preview.signature !== signature}><ArrowUpRight size={16} aria-hidden="true" />Save issue</Button>{error && <Button variant="secondary" disabled={busy || loading} onClick={() => { requestKey.current = crypto.randomUUID(); setRevision(value => value + 1); }}>Refresh allocation</Button>}</>}<Button variant="secondary" disabled={busy || uncertain} onClick={close}>Cancel</Button></div>
    </form>
  </RecordDialog>;
}

export function SupplyIssueHistory({ records, unit, canReturn, onReturn }) {
  return <div className="supply-issue-history">{!records.length && <p className="section-note">No supply issues recorded yet. Issue stock to record its use or location.</p>}{records.map(record => <article className="stock-batch-card" key={record.id}><header><div><strong>{record.code} · {record.destination}</strong><span>{record.handler.name} · {dateTime(record.created_at)}</span></div>{canReturn && record.net_units > 0 && <Button variant="secondary" onClick={() => onReturn(record)}>Return unused</Button>}</header><dl><div><dt>Issued</dt><dd>{record.units} {unit}</dd></div><div><dt>Returned</dt><dd>{record.returned_units} {unit}</dd></div><div><dt>Net used / held</dt><dd>{record.net_units} {unit}</dd></div></dl><p className="section-note">{record.items.map(line => `${line.manufacturer_batch || 'Recorded batch'}: ${line.units} ${unit}`).join(' · ')}</p></article>)}</div>;
}
