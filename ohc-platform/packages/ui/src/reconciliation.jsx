import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, Pagination, SurfacePanel, TableScroll } from './components.jsx';
import { dateOnly } from './worker-fields.jsx';

const base = '/dispensing/reconciliation';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export function StockReconciliation({ api, active, onBusyChange, onSaved }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [dates, setDates] = useState(() => ({ from_date: today(), to_date: today() }));
  const [drafts, setDrafts] = useState({});
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null });
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  const lock = useRef(false);
  const key = JSON.stringify([search, page, active, revision]);
  const frozen = busy || Boolean(attempt);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const timer = setTimeout(() => api.request(`${base}/stock?page=${page}&page_size=20&search=${encodeURIComponent(search)}`)
      .then(data => {
        if (!current) return;
        setState({ key, data });
        if (page > 1 && (page - 1) * 20 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 20)));
      }).catch(e => { if (current) setState({ key, error: e.message }); }), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [api, active, search, page, key]);

  const edit = (row, changes) => {
    setDrafts(current => ({ ...current, [row.id]: { row, units: '', classification: 'Consumed', ...current[row.id], ...changes } }));
    setError('');
  };
  const save = async recover => {
    if (lock.current) return;
    const entered = Object.values(drafts).filter(row => row.units !== '');
    if (!recover) {
      if (!entered.length) { setError('Enter a physical balance for at least one batch. Blank counts stay unchanged.'); return; }
      if (entered.length > 1000) { setError('Save up to 1000 batch counts at a time.'); return; }
      if (!dates.from_date || !dates.to_date || dates.from_date > dates.to_date || dates.to_date > today()) {
        setError('Enter an ordered period ending today or earlier.'); return;
      }
      const invalid = entered.find(({ row, units }) => !Number.isInteger(Number(units)) || Number(units) < 0 || Number(units) > row.units);
      if (invalid) { setError(`Enter a whole physical balance from 0 to ${invalid.row.units} for batch ${invalid.row.number}.`); return; }
    }
    const payload = recover ? attempt : {
      request_key: crypto.randomUUID(), ...dates,
      items: entered.map(({ row, units, classification }) => ({ batch_id: row.id, batch_version: row.version, remaining_units: Number(units), classification })),
    };
    lock.current = true; setBusy(true); onBusyChange?.(true); setError('');
    try {
      const result = await api.post(base, payload);
      setSaved(result); setDrafts({}); setAttempt(null); setRevision(value => value + 1); onSaved?.();
    } catch (e) {
      setError(e.message);
      setAttempt(!e.status || e.status >= 500 ? payload : null);
    } finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  const data = state.key === key ? state.data : null;
  const count = Object.values(drafts).filter(row => row.units !== '').length;
  return <SurfacePanel title="Correct stock count">
    <p className="section-note">Count physical remaining units for each real batch. Blank counts stay unchanged. Consumed reductions create one labelled adjustment on the period end date, without a patient. Lost reductions are recorded separately.</p>
    <Notice success>{saved && `Stock adjustment ${saved.number} saved successfully`}</Notice>
    {saved && <div className="balance-summary reconciliation-summary" aria-label="Saved reconciliation totals">
      <div><span>Period</span><strong>{dateOnly(saved.from_date)} – {dateOnly(saved.to_date)}</strong></div>
      <div><span>Consumed adjustment</span><strong>{saved.items.filter(row => row.classification === 'Consumed').reduce((sum, row) => sum + row.reduction, 0)} units</strong></div>
      <div><span>Lost</span><strong>{saved.items.filter(row => row.classification === 'Lost').reduce((sum, row) => sum + row.reduction, 0)} units</strong></div>
    </div>}
    <Notice>{error}</Notice>
    {attempt && <><p className="section-note">We couldn’t confirm the stock count was saved. Select Confirm stock count save before entering another count. Your entries are kept.</p><Button permission="stock:reconcile" disabled={busy} busy={busy} onClick={() => save(true)}>Confirm stock count save</Button></>}
    <form onSubmit={event => { event.preventDefault(); save(false); }}>
      <fieldset className="worker-fieldset" disabled={frozen}>
        <legend className="sr-only">Reconciliation counts</legend>
        <div className="form-grid reconciliation-controls">
          <Field label="Search reconciliation stock" type="search" maxLength={250} value={search} placeholder="Medicine, brand or supplier" onChange={event => { setSearch(event.target.value); setPage(1); }} />
          <Field label="Adjustment from date" type="date" required max={today()} value={dates.from_date} onChange={event => setDates({ ...dates, from_date: event.target.value })} />
          <Field label="Adjustment to date" type="date" required max={today()} value={dates.to_date} onChange={event => setDates({ ...dates, to_date: event.target.value })} />
        </div>
        <div className="form-actions"><Button permission="stock:reconcile" type="submit" disabled={busy || !count} busy={busy}>Save corrected count</Button><Button variant="secondary" onClick={() => { setDrafts({}); setSaved(null); setError(''); setRevision(value => value + 1); }}>Refresh stock and clear counts</Button></div>
        <p className="section-note">{count} batch counts entered, including other pages and searches. If stock changes while you count, refresh the balances and count again.</p>
        {state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Retry reconciliation stock</Button></> : data?.items.length ? <>
          <TableScroll><table className="reconciliation-table"><caption className="sr-only">Reconciliation stock batches</caption><thead><tr>{['Medicine', 'Batch', 'Brand', 'Expiry', 'Cost per Unit', 'Balance', 'Physical Balance', 'Classification'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.items.map(live => {
            const draft = drafts[live.id]; const row = draft?.row || live;
            return <tr key={row.id}><td>{row.item_name}<span className="cell-subtitle">{row.vendor}</span></td><td>{row.number}</td><td>{row.brand || '–'}</td><td>{row.expiry_date ? dateOnly(row.expiry_date) : 'Not recorded'}{row.is_expired && <span className="cell-subtitle">Expired</span>}</td><td>₹{row.per_unit_cost}</td><td>{row.units}</td>
              <td><input aria-label={`Physical balance for batch ${row.number}`} type="number" min="0" max={Math.min(row.units, 1000000000)} step="1" value={draft?.units ?? ''} onChange={event => edit(row, { units: event.target.value })} /></td>
              <td><select aria-label={`Classification for batch ${row.number}`} value={draft?.classification || 'Consumed'} onChange={event => edit(row, { classification: event.target.value })}><option>Consumed</option><option>Lost</option></select></td></tr>;
          })}</tbody></table></TableScroll><Pagination page={page} total={data.total} pageSize={20} onPage={setPage} />
        </> : <Empty title="No stock batches found" description="Try a different medicine or receive stock through Procurement." />}
      </fieldset>
    </form>
  </SurfacePanel>;
}
