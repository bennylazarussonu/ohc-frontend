import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, Pagination, StatusBadge, SurfacePanel, TableScroll, dateTime } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';

const base = '/dispensing/verification';
const labels = { UNVERIFIED: 'Unverified', VERIFIED: 'Verified', DISPUTE: 'Disputes' };

export function StockVerification({ api, active, onBusyChange, historyOnly = false }) {
  const [tab, setTab] = useState(historyOnly ? 'VERIFIED' : 'UNVERIFIED'); const [page, setPage] = useState(1); const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null }); const [draft, setDraft] = useState(null); const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false); const lock = useRef(false); const [message, setMessage] = useState('');
  const key = JSON.stringify([tab, page, revision, active]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    api.request(`${base}?status=${tab}&page=${page}&page_size=20`).then(data => {
      if (!current) return;
      setState({ key, data });
      if (page > 1 && (page - 1) * 20 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 20)));
    }).catch(e => { if (current) setState({ key, error: e.message }); });
    return () => { current = false; };
  }, [api, active, tab, page, key]);
  const launch = row => {
    setDraft(current => current?.uncertain ? current : { row, day: state.data.verification_date, units: '', requestKey: crypto.randomUUID(), error: '', uncertain: false, lastAttempt: null });
    setOpen(true);
  };
  const verify = async recover => {
    if (lock.current) return;
    const payload = recover ? draft.lastAttempt : { request_key: draft.requestKey, verification_date: draft.day, batch_version: draft.row.batch_version, physical_units: Number(draft.units) };
    if (!recover && (draft.units === '' || !Number.isInteger(payload.physical_units) || payload.physical_units < 0)) { setDraft(value => ({ ...value, error: 'Enter a non-negative whole physical quantity.' })); return; }
    lock.current = true; setBusy(true); onBusyChange?.(true); setDraft(value => ({ ...value, error: '' }));
    try {
      const saved = await api.post(`${base}/${draft.row.id}`, payload);
      setMessage(saved.status === 'VERIFIED' ? 'Stock verified successfully' : 'Stock moved to disputes');
      setDraft(null); setOpen(false); setRevision(value => value + 1);
    } catch (e) { setDraft(value => ({ ...value, error: e.message, uncertain: !e.status || e.status >= 500, lastAttempt: payload })); }
    finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  const data = state.key === key ? state.data : null;
  return <SurfacePanel title={historyOnly ? "Earlier daily checks" : "Check quantities"} action={<Button variant="secondary" disabled={busy} onClick={() => setRevision(value => value + 1)}>Refresh counts</Button>}>
    <p className="section-note">Verify today's dispensed stock by counting the physical remaining quantity. This records a count; it does not adjust stock. {data && `Date: ${dateOnly(data.verification_date)}.`}</p>
    <Notice success>{message}</Notice>
    {draft?.uncertain && !open && <Button variant="secondary" onClick={() => setOpen(true)}>Resume verification</Button>}
    <div className="balance-summary verification-summary" aria-label="Stock verification totals">{Object.entries(labels).filter(([status]) => !historyOnly || status !== 'UNVERIFIED').map(([status, label]) => <div key={status}><span>{label}</span><strong>{data ? data.counts[status].toLocaleString() : '–'}</strong></div>)}</div>
    <div className="clinical-tabs" role="group" aria-label="Stock verification categories">{Object.entries(labels).filter(([status]) => !historyOnly || status !== 'UNVERIFIED').map(([status, label]) => <Button key={status} disabled={busy} variant={tab === status ? 'primary' : 'secondary'} aria-pressed={tab === status} onClick={() => { setTab(status); setPage(1); }}>{label} ({data?.counts[status] ?? '–'})</Button>)}</div>
    {state.key !== key ? <Loading /> : state.error ? <Notice>{state.error}</Notice> : data?.items.length ? <><TableScroll><table className={`verification-table${tab !== 'UNVERIFIED' ? ' verification-recorded' : ''}`}><caption className="sr-only">Today's stock verification</caption><thead><tr>{['Stock ID', 'Medicine', 'Brand', 'Expiry Date', 'Dispensed Units', 'Expected Remaining', ...(tab !== 'UNVERIFIED' ? ['Physical Remaining', 'Difference'] : []), 'Status', ...(tab === 'UNVERIFIED' ? ['Action'] : [])].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.items.map(row => { const details = row.verification?.stock || row; return <tr key={row.id}>
      <td>{details.number}</td><td>{details.item_name}</td><td>{details.brand || '–'}</td><td>{details.expiry_date ? dateOnly(details.expiry_date) : 'Not recorded'}</td><td>{row.dispensed_units}</td><td>{row.verification?.expected_units ?? row.current_units}{row.changed_since_verification && <span className="cell-subtitle">Current stock: {row.current_units}</span>}</td>
      {tab !== 'UNVERIFIED' && <><td>{row.verification?.physical_units}</td><td>{row.verification?.difference}</td></>}
      <td>{labels[row.status]}{row.changed_since_verification && <div><StatusBadge tone="warning">Changed since verification</StatusBadge></div>}{row.verification && <span className="cell-subtitle">{row.verification.handler.name} · {dateTime(row.verification.verified_on)}</span>}</td>
      {tab === 'UNVERIFIED' && <td><Button permission="stock:verify" variant="secondary" aria-label={`Verify batch ${row.number}`} disabled={busy || Boolean(draft?.uncertain && draft.row.id !== row.id)} onClick={() => launch(row)}>Verify</Button></td>}
    </tr>; })}</tbody></table></TableScroll><Pagination page={page} total={data.total} pageSize={20} onPage={setPage} /></> : <Empty title="No stock records found in this category" description="Only batches dispensed today through Regular or OPD prescription fills are eligible." />}
    {open && draft && active && <RecordDialog title="Verify Stock" busy={busy} onClose={() => setOpen(false)}>
      <p><strong>{draft.row.item_name}</strong> · Stock {draft.row.number}</p><p>Expected remaining: {draft.row.current_units} · {dateOnly(draft.day)}</p>
      <form onSubmit={event => { event.preventDefault(); verify(false); }}><Field label="Physical remaining units" type="number" required min="0" max="1000000000" step="1" disabled={busy || draft.uncertain} value={draft.units} onChange={event => setDraft(value => ({ ...value, units: event.target.value }))} />
        <Notice>{draft.error}</Notice>{draft.uncertain && <p className="section-note">We couldn’t confirm the stock check was saved. Select Confirm stock check save before recording another check. Your counts are kept.</p>}
        <div className="form-actions">{draft.uncertain ? <Button permission="stock:verify" disabled={busy} busy={busy} onClick={() => verify(true)}>Confirm stock check save</Button> : <><Button permission="stock:verify" type="submit" disabled={busy} busy={busy}>Verify</Button>{draft.error && <Button variant="secondary" disabled={busy} onClick={() => { setDraft(null); setOpen(false); setRevision(value => value + 1); }}>Reload today's stock</Button>}</>}<Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Close</Button></div>
      </form>
    </RecordDialog>}
  </SurfacePanel>;
}
