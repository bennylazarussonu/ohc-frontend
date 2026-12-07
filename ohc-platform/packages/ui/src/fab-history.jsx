import { useEffect, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, Pagination, TableScroll } from './components.jsx';
import { dateOnly } from './worker-fields.jsx';

export function FABHistoryPanel({ api, zoneId, onBusyChange }) {
  const [kind, setKind] = useState('all'); const [visit, setVisit] = useState(null); const [dates, setDates] = useState({ date_from: '', date_to: '' }); const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0); const [state, setState] = useState({ key: null }); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const key = JSON.stringify([zoneId, kind, visit, dates, page, revision]);
  const body = { kind, visit_id: visit?.id || null, date_from: dates.date_from || null, date_to: dates.date_to || null, page, page_size: 20 };
  useEffect(() => {
    let active = true;
    const payload = { kind, visit_id: visit?.id || null, date_from: dates.date_from || null, date_to: dates.date_to || null, page, page_size: 20 };
    api.post(`/fab/zones/${zoneId}/history/search`, payload).then(data => { if (active) setState({ key, data }); }).catch(e => { if (active) setState({ key, error: e.message }); });
    return () => { active = false; };
  }, [api, zoneId, kind, visit, dates, page, key]);
  const download = async () => {
    if (busy) return;
    setBusy(true); onBusyChange(true); setError('');
    try { const blob = await api.request(`/fab/zones/${zoneId}/history/export`, { method: 'POST', body: JSON.stringify(body), responseType: 'blob' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `fab-${kind}-history.xlsx`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e.message); } finally { setBusy(false); onBusyChange(false); }
  };
  const data = state.key === key ? state.data : null;
  return <><div className="form-grid"><Field label="FAB history type" value={kind} disabled={busy} onChange={event => { setKind(event.target.value); setPage(1); if (event.target.value === 'visits') setVisit(null); }}>{[['all', 'All stock activity'], ['allocations', 'Allocations'], ['consumption', 'Consumption'], ['adjustments', 'Adjustments and removals'], ['visits', 'Visits']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Field>{[['date_from', 'FAB history from'], ['date_to', 'FAB history to']].map(([field, label]) => <Field key={field} label={label} type="date" value={dates[field]} disabled={busy} onChange={event => { setDates({ ...dates, [field]: event.target.value }); setPage(1); }} />)}</div><div className="form-actions"><Button variant="secondary" disabled={busy} onClick={() => { setDates({ date_from: '', date_to: '' }); setPage(1); }}>Clear history dates</Button><Button disabled={busy || !data} busy={busy} onClick={download}>Download History Excel</Button></div><Notice>{error}</Notice>{visit && <div className="form-actions"><p className="section-note">Activity for visit {visit.number}</p><Button variant="secondary" disabled={busy} onClick={() => { setVisit(null); setKind('visits'); setPage(1); }}>Back to visits</Button></div>}
    {state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button onClick={() => setRevision(value => value+1)}>Retry FAB history</Button></> : data?.items.length ? <><p className="section-note">{data.zone_name}{data.zone_deleted ? ' · Deleted zone; historical records retained' : ''}</p><TableScroll><table><caption className="sr-only">FAB history</caption><thead><tr>{(kind === 'visits' ? ['Visit', 'Status', 'Opened', 'Opened By', 'Closed', 'Closed By'] : ['Date', 'Kind', 'Medicine', 'Brand', 'Previous', 'Change', 'Final', 'Handler', 'Reason']).map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.items.map(row => <tr key={row.id}>{kind === 'visits' ? <><td><Button variant="secondary" disabled={busy} onClick={() => { setVisit({ id: row.id, number: row.number }); setKind('all'); setDates({ date_from: '', date_to: '' }); setPage(1); }}>View visit {row.number}</Button></td><td>{row.status}</td><td>{row.started_at}</td><td>{row.started_by.name}</td><td>{row.closed_at || 'Open'}</td><td>{row.closed_by?.name || '–'}</td></> : <><td>{dateOnly(row.effective_date)}</td><td>{row.kind}</td><td>{row.stock.item_name}</td><td>{row.stock.brand || '–'}</td><td>{row.previous_quantity}</td><td>{row.signed_quantity}</td><td>{row.final_quantity}</td><td>{row.handler.name}</td><td>{row.reason}</td></>}</tr>)}</tbody></table></TableScroll><Pagination page={page} total={data.total} pageSize={20} onPage={setPage} /></> : <Empty title="No FAB history" description="Recorded visits and stock activity appear here." />}
  </>;
}
