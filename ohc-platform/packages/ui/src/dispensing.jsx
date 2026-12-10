import { useEffect, useRef, useState } from 'react';
import { usePermission } from './access-context.jsx';
import { Button, Empty, Field, Loading, Notice, Pagination, SurfacePanel, TableScroll, dateTime } from './components.jsx';
import { ClinicalWorkerPicker } from './clinical-worker-picker.jsx';
import { dateOnly } from './worker-fields.jsx';
import { PrescriptionQueue } from './prescription-fills.jsx';
import { BalanceSheet } from './balances.jsx';
import { StockVerification } from './verifications.jsx';
import { StockReconciliation } from './reconciliation.jsx';
import { PrescriptionReturnDialog } from './prescription-return.jsx';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const kindLabel = { REGULAR: 'Regular', OPD_PRESCRIPTION: 'OPD Prescription Fill', ADJUSTMENT: 'Adjustment' };

export function StockPicker({ api, disabled, selected, onSelect, initialSearch = '', stockPath = '/dispensing/stock' }) {
  const [search, setSearch] = useState(() => initialSearch.slice(0, 250)); const [page, setPage] = useState(1); const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ key: null }); const key = JSON.stringify([search, page, retry]);
  useEffect(() => {
    if (!search.trim()) return;
    let active = true;
    const timer = setTimeout(() => api.request(`${stockPath}?page=${page}&page_size=10&search=${encodeURIComponent(search)}`)
      .then(data => { if (active) setState({ key, data }); }).catch(e => { if (active) setState({ key, error: e.message }); }), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, search, page, key, stockPath]);
  return <><Field label="Search medicine stock" type="search" placeholder="Medicine, brand or supplier" maxLength={250} value={search} disabled={disabled} onChange={event => { setSearch(event.target.value); setPage(1); }} />
    {search.trim() && (state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Retry stock search</Button></> : state.data?.items.length ? <><TableScroll><table className="dispensary-compact-table dispensing-stock-table"><caption className="sr-only">Available medicine batches</caption><thead><tr>{['Medicine', 'Batch', 'Brand', 'Available units', 'Cost per unit', 'Expiry', 'Action'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{state.data.items.map(batch => <tr key={batch.id}><td><strong>{batch.item_name}</strong><span className="cell-subtitle">{batch.vendor}</span></td><td>{batch.number}</td><td>{batch.brand || '—'}</td><td>{batch.available_units}</td><td>₹{batch.per_unit_cost}</td><td>{batch.expiry_date ? dateOnly(batch.expiry_date) : 'Not recorded'}</td><td><Button variant="secondary" disabled={disabled || selected.some(item => item.id === batch.id)} onClick={() => { onSelect(batch); setSearch(''); }}>Add batch {batch.number}</Button></td></tr>)}</tbody></table></TableScroll><Pagination page={page} total={state.data.total} pageSize={10} onPage={setPage} /></> : <Empty title="No available medicine batches" description="Try a different medicine or check central inventory." />)}
  </>;
}

function DispenseHistory({ api, active, revision, canReturn, onBusyChange, onStockChanged }) {
  const [search, setSearch] = useState(''); const [dates, setDates] = useState(() => ({ date_from: today(), date_to: today() }));
  const [page, setPage] = useState(1); const [retry, setRetry] = useState(0); const [state, setState] = useState({ key: null });
  const [returnDraft, setReturnDraft] = useState(null); const [returnOpen, setReturnOpen] = useState(false); const [returned, setReturned] = useState(null);
  const launchReturn = record => {
    setReturnDraft(current => current?.uncertain ? current : { id: record.id, requestKey: crypto.randomUUID(), quantities: {}, reason: '', checked: false, busy: false });
    setReturnOpen(true);
  };
  const key = JSON.stringify([search, dates, page, retry, revision, active]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const timer = setTimeout(() => api.post('/dispensing/history/search', { search, ...dates, page, page_size: 10 })
      .then(data => { if (current) { setState({ key, data }); if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10))); } })
      .catch(e => { if (current) setState({ key, error: e.message }); }), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [api, active, search, dates, page, key]);
  return <SurfacePanel title="Dispense history"><Notice success>{returned && `Return ${returned.number} saved. Stock restored to the original batch.`}</Notice>{returnDraft?.uncertain && !returnOpen && <Button variant="secondary" onClick={() => setReturnOpen(true)}>Resume last return</Button>}<div className="form-grid"><Field label="Search dispensing history" type="search" placeholder="Worker, medicine or dispenser" value={search} maxLength={250} onChange={event => { setSearch(event.target.value); setPage(1); }} />{[['date_from', 'History from date'], ['date_to', 'History to date']].map(([name, label]) => <Field key={name} label={label} type="date" value={dates[name] || ''} onChange={event => { setDates({ ...dates, [name]: event.target.value || null }); setPage(1); }} />)}</div><div className="form-actions"><Button variant="secondary" onClick={() => { setDates({ date_from: null, date_to: null }); setPage(1); }}>Clear Dates</Button><Button variant="secondary" onClick={() => { setSearch(''); setDates({ date_from: today(), date_to: today() }); setPage(1); setRetry(value => value + 1); }}>Reset</Button></div>
    {state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Retry dispensing history</Button></> : state.data?.items.length ? <><TableScroll><table><caption className="sr-only">Dispense history</caption><thead><tr>{['Dispensed to', 'Items dispensed', 'Dispensed quantity', 'Dispensed on', 'Dispensed by', 'Type', 'Return'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{state.data.items.map(record => <tr key={record.id}><td><strong>{record.worker?.name || 'Stock adjustment · No patient'}</strong><span className="cell-subtitle">{record.worker ? (record.worker.employee_id || 'No employee ID') : 'Consumed period-end adjustment'} · Entry {record.number}</span>{record.adjustment_period && <span className="cell-subtitle">Period {dateOnly(record.adjustment_period.from_date)} – {dateOnly(record.adjustment_period.to_date)}</span>}</td><td>{record.items.map((item, index) => <div className="dispense-history-line" key={index}><strong>{item.item_name}</strong><span className="cell-subtitle">{item.brand || 'No brand recorded'} · Batch {item.batch_number} · Expiry {item.expiry_date ? dateOnly(item.expiry_date) : 'not recorded'}</span></div>)}</td><td>{record.items.map((item, index) => <div className="dispense-history-line" key={index}>{item.units} units<span className="cell-subtitle">₹{item.per_unit_cost} per unit</span>{record.kind === 'OPD_PRESCRIPTION' && <span className="cell-subtitle">Returned {item.returned_units || 0} · Net kept {item.net_units ?? item.units}</span>}</div>)}</td><td>{record.kind === 'ADJUSTMENT' ? <>{dateOnly(record.dispensing_date)}<span className="cell-subtitle">Recorded {dateTime(record.created_at)}</span></> : dateTime(record.created_at)}</td><td>{record.handler.name}<span className="cell-subtitle">{record.handler.username}</span></td><td>{kindLabel[record.kind] || record.kind}</td><td>{canReturn && record.kind === 'OPD_PRESCRIPTION' ? <Button permission="dispense:return" variant="secondary" onClick={() => launchReturn(record)}>Return unused · Entry {record.number}</Button> : '—'}</td></tr>)}</tbody></table></TableScroll><Pagination page={page} total={state.data.total} pageSize={10} onPage={setPage} /></> : <Empty title="No dispensing history found" description="Try clearing the dates or changing your search." />}
    {returnOpen && returnDraft && <PrescriptionReturnDialog api={api} draft={returnDraft} setDraft={setReturnDraft} onClose={() => setReturnOpen(false)} onBusyChange={onBusyChange} onSaved={result => { setReturned(result); setReturnOpen(false); setReturnDraft(null); setRetry(value => value + 1); onStockChanged?.(); }} />}
  </SurfacePanel>;
}

export function DispensingPage({ api, onStockChanged, onBusyChange, active = true, canReturn = false, view, showNavigation = true, initialRecordId }) {
  const canDirect = usePermission('dispense:create'), canSupply = usePermission('dispense:read'), canStock = usePermission('stock:read'), canReport = usePermission('reports:read');
  const allowedTab = label => ({ Dispense: canDirect, 'Fill Prescription': canSupply, History: canSupply, 'Verify Stock': canStock, 'Stock Reconciliation': canStock, 'Balance Sheet': canReport })[label];
  const [localTab, setTab] = useState(canSupply ? 'Fill Prescription' : 'Dispense'); const tab = view || localTab; const [worker, setWorker] = useState(null); const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(null);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID()); const [revision, setRevision] = useState(0); const lock = useRef(false);
  const working = value => { setBusy(value); onBusyChange?.(value); };
  const refresh = async () => {
    if (lock.current) return; lock.current = true; working(true); setError('');
    try { const fresh = await Promise.all(items.map(item => api.request(`/dispensing/stock/${item.id}`))); setItems(current => current.map(item => ({ ...item, ...fresh.find(row => row.id === item.id), requested: item.requested }))); }
    catch (e) { setError(e.message); } finally { lock.current = false; working(false); }
  };
  return <>{showNavigation && <div className="clinical-tabs" role="group" aria-label="Dispensing sections">{['Fill Prescription', 'Dispense', 'History', 'Verify Stock', 'Balance Sheet', 'Stock Reconciliation'].filter(allowedTab).map(label => <Button key={label} variant={tab === label ? 'primary' : 'secondary'} aria-pressed={tab === label} disabled={busy} onClick={() => setTab(label)}>{label}</Button>)}</div>}
    {canDirect && <div hidden={tab !== 'Dispense'}><SurfacePanel title="Dispense medicine"><Notice success>{saved && `Dispensing ${saved.number} saved`}</Notice>{saved && <p className="section-note">Stock updated. Continue with this worker, or choose Next worker.</p>}<Notice>{error}</Notice>
      {!worker ? <ClinicalWorkerPicker api={api} disabled={busy} onSelect={value => { setWorker(value); setSaved(null); setError(''); }} /> : <div className="dispensing-recipient"><div><strong>{worker.name}</strong><span className="cell-subtitle">{worker.employee_id || 'No employee ID'} · Worker {worker.number}</span>{saved && <div role="region" aria-label="Just supplied"><small>Just supplied</small>{saved.items.map(item => <span className="cell-subtitle" key={item.batch_id}>{item.item_name}{item.brand ? ` · ${item.brand}` : ''} · Batch {item.batch_number} · {item.units} unit{item.units === 1 ? '' : 's'}</span>)}</div>}</div><div className="form-actions"><Button disabled={busy} variant="secondary" onClick={async () => { if (lock.current) return; lock.current = true; working(true); setError(''); try { setWorker(await api.request(`/workers/${worker.id}`)); } catch (e) { setError(e.message); } finally { lock.current = false; working(false); } }}>Reload selected worker</Button><Button disabled={busy} variant="secondary" onClick={() => { setWorker(null); setSaved(null); setError(''); }}>{saved && !items.length ? 'Next worker' : 'Change worker'}</Button></div></div>}
      {worker && <><StockPicker key={`${worker.id}:${revision}`} api={api} selected={items} disabled={busy} onSelect={batch => setItems(current => current.some(item => item.id === batch.id) ? current : [...current, { ...batch, requested: '1' }])} />
        <form onSubmit={async event => {
          event.preventDefault(); if (lock.current) return;
          if (!items.length) { setError('Add at least one medicine batch.'); return; }
          const invalid = items.find(item => !Number.isInteger(Number(item.requested)) || Number(item.requested) < 1 || Number(item.requested) > item.available_units);
          if (invalid) { setError(`Enter a positive whole quantity within available stock for batch ${invalid.number}.`); return; }
          lock.current = true; working(true); setError('');
          const data = { request_key: requestKey, worker_id: worker.id, worker_version: worker.version, items: items.map(item => ({ batch_id: item.id, batch_version: item.version, units: Number(item.requested) })) };
          try { const result = await api.post('/dispensing', data); setSaved(result); setItems([]); setRequestKey(crypto.randomUUID()); setRevision(value => value + 1); onStockChanged?.(); }
          catch (e) { setError(e.message); } finally { lock.current = false; working(false); }
        }}><fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">Dispense items</legend>{items.length ? <><div className="form-actions"><Button variant="secondary" onClick={refresh}>Refresh selected stock</Button></div><TableScroll><table className="dispensary-compact-table dispensing-selected-table"><caption className="sr-only">Selected medicine batches</caption><thead><tr>{['Medicine', 'Batch', 'Brand', 'Available', 'Expiry', 'Quantity', 'Action'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{items.map(item => <tr key={item.id}><td><strong>{item.item_name}</strong><span className="cell-subtitle">₹{item.per_unit_cost} per unit</span></td><td>{item.number}</td><td>{item.brand || '—'}</td><td>{item.available_units}</td><td>{item.is_expired ? 'Expired' : item.expiry_date ? dateOnly(item.expiry_date) : 'Not recorded'}</td><td><input aria-label={`Units for batch ${item.number}`} type="number" required min="1" max={item.available_units} step="1" value={item.requested} onChange={event => setItems(current => current.map(row => row.id === item.id ? { ...row, requested: event.target.value } : row))} /></td><td><Button variant="secondary" onClick={() => setItems(current => current.filter(row => row.id !== item.id))}>Remove batch {item.number}</Button></td></tr>)}</tbody></table></TableScroll></> : <Empty title="No medicines selected" description="Search available stock and add the batches to dispense." />}<div className="form-actions"><Button permission="dispense:create" type="submit" disabled={busy || !items.length} busy={busy}>Dispense Medicine</Button></div></fieldset></form></>}
    </SurfacePanel></div>}{canSupply && <div hidden={tab !== 'Fill Prescription'}><PrescriptionQueue compact={!showNavigation} initialRecordId={initialRecordId} api={api} active={active && tab === 'Fill Prescription'} onBusyChange={working} onSaved={() => { setRevision(value => value + 1); onStockChanged?.(); }} /></div>}{canSupply && <div hidden={tab !== 'History'}><DispenseHistory api={api} active={active && tab === 'History'} revision={revision} canReturn={canReturn} onBusyChange={working} onStockChanged={onStockChanged} /></div>}{canStock && <div hidden={tab !== 'Verify Stock'}><StockVerification api={api} active={active && tab === 'Verify Stock'} onBusyChange={working} /></div>}{canStock && <div hidden={tab !== 'Stock Reconciliation'}><StockReconciliation api={api} active={active && tab === 'Stock Reconciliation'} onBusyChange={working} onSaved={() => { setRevision(value => value + 1); onStockChanged?.(); }} /></div>}{canReport && <div hidden={tab !== 'Balance Sheet'}><BalanceSheet api={api} active={active && tab === 'Balance Sheet'} onBusyChange={working} /></div>}</>;
}

