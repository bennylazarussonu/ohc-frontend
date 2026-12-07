import { useRef, useState } from 'react';
import { Button, Field, Notice, StatusBadge, dateTime } from './components.jsx';

const waiting = row => row.exceptions?.find(entry => entry.status === 'Pending');
const balance = batch => batch.pending ?? batch.quantity - batch.received;
const kindName = kind => kind === 'Cancellation' ? 'cancellation' : kind === 'Damaged' ? 'damage' : 'loss';

export function FABReplenishmentExceptions({ api, root, row, zoneVersion, canReport, blocked, onEditing, onChanged }) {
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false);
  const report = waiting(row);
  const batches = (row.batches || []).filter(batch => balance(batch) > 0);
  const open = (operation, decision) => {
    setError('');
    setDraft({ operation, decision, reason: '', kind: 'Damaged', key: crypto.randomUUID(), version: row.version,
      zoneVersion, quantities: Object.fromEntries(batches.map(batch => [batch.source_id, '0'])) });
    onEditing(row.id);
  };
  const title = draft?.operation === 'request-cancellation' ? 'Request cancellation'
    : draft?.operation === 'report-problem' ? 'Report damaged or lost supplies'
    : `${draft?.decision === 'Approved' ? 'Approve' : 'Reject'} ${kindName(report?.kind)}`;

  return <div className="fab-replenishment-exceptions">
    {report && <div className="fab-replenishment-problem" role="note">
      <strong>{report.kind === 'Cancellation' ? 'Cancellation' : `${report.kind} supplies`} — awaiting Administrator approval</strong>
      <p>{report.reason}</p>
      {report.batches.map(batch => <p key={batch.source_id}>{batch.name} · Batch {batch.number}: {batch.quantity} units</p>)}
      <p className="section-note">Reported by {report.requester.name}. Issue and receipt are paused until review. Stock balances are unchanged.</p>
      {row.can_decide_exception ? <div className="form-actions">
        <Button disabled={blocked || busy || !!draft} onClick={() => open('exception-decision', 'Approved')}>Approve {kindName(report.kind)}</Button>
        <Button variant="secondary" disabled={blocked || busy || !!draft} onClick={() => open('exception-decision', 'Rejected')}>Reject {kindName(report.kind)}</Button>
      </div> : <p className="section-note">A different OHC Administrator must approve or reject this request.</p>}
    </div>}
    <Notice>{error}</Notice>
    {draft && <form aria-label={title} onSubmit={async event => {
      event.preventDefault(); if (lock.current) return;
      if (!draft.payload && draft.reason.trim().length < 10) {setError('Enter a reason with at least 10 characters.');return;}
      if (!draft.payload && draft.operation === 'report-problem' && !Object.values(draft.quantities).some(value => Number(value) > 0)) {
        setError('Enter the damaged or lost quantity for at least one batch.');return;
      }
      const payload = draft.payload || { request_key: draft.key, zone_version: draft.zoneVersion, version: draft.version,
        reason: draft.reason,
        ...(draft.operation === 'report-problem' ? {kind: draft.kind, batches: batches.map(batch => ({source_id: batch.source_id, quantity: Number(draft.quantities[batch.source_id] || 0)}))} : {}),
        ...(draft.operation === 'exception-decision' ? {exception_id: report.id, decision: draft.decision} : {}) };
      lock.current = true; setBusy(true); setError(''); setDraft({...draft, payload});
      try { await api.post(`${root}/${row.id}/${draft.operation}`, payload); setDraft(null); onEditing(null); onChanged(); }
      catch (failure) { setError(failure.message); if (failure.status === 422) setDraft(previous => ({...previous, payload: null})); }
      finally { lock.current = false; setBusy(false); }
    }}><fieldset className="worker-fieldset" disabled={busy}><legend>{title}</legend>
      {draft.operation === 'report-problem' && <>
        <Field label="What happened?" disabled={!!draft.payload} value={draft.kind} onChange={event => setDraft({...draft, kind: event.target.value})}><option>Damaged</option><option>Lost</option></Field>
        {batches.map(batch => <div className="form-grid" key={batch.source_id}><div><strong>{batch.name}</strong><p className="section-note">{batch.brand || 'Brand not recorded'} · Batch {batch.number} · {balance(batch)} in transit{batch.expiry_date && ` · Expiry ${batch.expiry_date}`}</p></div>
          <Field label={`Affected quantity — Batch ${batch.number}`} type="number" required min="0" max={balance(batch)} step="1" disabled={!!draft.payload} value={draft.quantities[batch.source_id]} onChange={event => setDraft({...draft, quantities: {...draft.quantities, [batch.source_id]: event.target.value}})} />
        </div>)}
      </>}
      <p className="section-note">{draft.operation === 'request-cancellation' || report?.kind === 'Cancellation'
        ? 'Cancellation closes this unissued request after approval. No stock will be added or deducted.'
        : 'Approved damage or loss closes only the affected in-transit quantities. No usable box stock is added and central stock is not deducted again.'}</p>
      <Field label="Reason" multiline rows={2} required minLength={10} maxLength={1000} disabled={!!draft.payload} value={draft.reason} onChange={event => setDraft({...draft, reason: event.target.value})} />
      {draft.payload && error && <p>Retry the same save safely. To change details, go back and refresh the box first.</p>}
      <div className="form-actions"><Button variant="secondary" onClick={() => {setDraft(null); onEditing(null); if (draft.payload) onChanged();}}>Back</Button>
        <Button type="submit" busy={busy}>{draft.payload && error ? 'Retry save' : draft.operation === 'exception-decision' ? `Confirm ${draft.decision === 'Approved' ? 'approval' : 'rejection'}` : 'Send for approval'}</Button></div>
    </fieldset></form>}
    {!report && canReport && <div className="form-actions">
      {row.status === 'Approved' && <Button variant="secondary" disabled={blocked || busy || !!draft} onClick={() => open('request-cancellation')}>Request cancellation</Button>}
      {['Issued', 'Partially received'].includes(row.status) && <Button variant="secondary" disabled={blocked || busy || !!draft} onClick={() => open('report-problem')}>Report damaged/lost supplies</Button>}
    </div>}
    {row.exceptions?.some(entry => entry.status !== 'Pending') && <details><summary>Cancellation and problem history</summary>
      {row.exceptions.filter(entry => entry.status !== 'Pending').map(entry => <div className="fab-replenishment-problem" key={entry.id}>
        <strong>{entry.kind}</strong> <StatusBadge tone={entry.status === 'Approved' ? 'success' : 'neutral'}>{entry.status}</StatusBadge>
        <p>{entry.reason} · {entry.requester.name} · {dateTime(entry.requested_at)}</p>
        {entry.batches.map(batch => <p key={batch.source_id}>{batch.name} · Batch {batch.number}: {batch.quantity} units</p>)}
        <p>{entry.approver.name} · {entry.decision_reason} · {dateTime(entry.decided_at)}</p>
      </div>)}
    </details>}
  </div>;
}
