import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, Pagination, SurfacePanel, TableScroll, dateTime } from '../components.jsx';
import { canAccess } from '../access.js';
import { StockVerification } from '../verifications.jsx';
import { ExcessStockPage } from './excess-stock.jsx';
import './stock-counting.css';

const base = '/dispensing/reconciliation';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const outcomes = { matched: 'Matches the record', adjusted: 'Stock updated', awaiting_approval: 'Awaiting Administrator approval', review_required: 'Awaiting authorised review' };

export function StockCounting({ api, session, active, initialTab = 'count' }) {
  const canAdjust = canAccess(session, 'stock:reconcile'), canCount = canAdjust || canAccess(session, 'stock:verify');
  const [tab, setTab] = useState(initialTab), [search, setSearch] = useState(''), [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [drafts, setDrafts] = useState({}), [source, setSource] = useState(null), [state, setState] = useState({}), [history, setHistory] = useState({});
  const [selectedOnly, setSelectedOnly] = useState(false), [refreshed, setRefreshed] = useState({});
  const [historyPage, setHistoryPage] = useState(1), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(null), [error, setError] = useState(''), [saved, setSaved] = useState(null);
  const lock = useRef(false), summary = useRef(null);
  const frozen = busy || !!attempt, key = JSON.stringify([search, page, revision]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const timer = setTimeout(() => api.request(`${base}/stock?page=${page}&page_size=20&search=${encodeURIComponent(search)}`)
      .then(data => { if (current) { setState({ key, data }); if (page > 1 && (page-1)*20 >= data.total) setPage(Math.max(1, Math.ceil(data.total/20))); } })
      .catch(e => { if (current) setState({ key, error: e.message }); }), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [api, active, key, search, page]);
  useEffect(() => {
    if (!active || tab !== 'history') return;
    let current = true;
    api.request(`${base}/counts?page=${historyPage}&revision=${revision}`).then(data => { if (current) setHistory({ data }); }).catch(e => { if (current) setHistory({ error: e.message }); });
    return () => { current = false; };
  }, [api, active, tab, historyPage, revision]);
  useEffect(() => { if (saved) summary.current?.focus({ preventScroll: false }); }, [saved]);
  const edit = (row, changes) => {
    setDrafts(current => ({ ...current, [row.id]: { row, units: '', classification: '', reason: '', ...current[row.id], ...changes } }));
    if ('units' in changes) setSource(null);
    setError('');
  };
  const entered = Object.values(drafts).filter(x => x.units !== '');
  const save = async recover => {
    if (lock.current) return;
    if (!recover) {
      if (!entered.length || entered.length > 1000) { setError('Enter between 1 and 1,000 actual batch counts. Blank fields stay unchanged.'); return; }
      for (const x of entered) {
        const units = Number(x.units), difference = units - x.row.units;
        if (!Number.isInteger(units) || units < 0 || units > 1000000000) { setError(`Enter a whole count of 0 or more for batch ${x.row.number}.`); return; }
        if (difference && x.reason.trim().length < 10) { setError(`Explain the difference for batch ${x.row.number} using at least 10 characters.`); return; }
        if (difference < 0 && canAdjust && !x.classification) { setError(`Choose used stock or missing stock for batch ${x.row.number}.`); return; }
      }
    }
    const payload = recover ? attempt : { request_key: crypto.randomUUID(), count_date: today(), ...(source ? { source_count_id: source.id } : {}), items: entered.map(x => ({ batch_id: x.row.id, batch_version: x.row.version, physical_units: Number(x.units), classification: Number(x.units) < x.row.units ? x.classification || null : null, reason: x.reason.trim() })) };
    lock.current = true; setBusy(true); setError('');
    try { const result = await api.post(`${base}/counts`, payload); setSaved(result); setDrafts({}); setSource(null); setSelectedOnly(false); setRefreshed({}); setAttempt(null); setRevision(x => x+1); }
    catch (e) { setError(e.message); setAttempt(!e.status || e.status >= 500 ? payload : null); }
    finally { lock.current = false; setBusy(false); }
  };
  const loadSavedCount = async record => {
    if (lock.current || entered.length) return;
    lock.current = true; setBusy(true);
    setError('');
    let live;
    try { live = await api.request(`${base}/counts/${record.id}`); } catch (e) { setError(e.message); return; }
    finally { lock.current = false; setBusy(false); }
    setRefreshed(Object.fromEntries((live.live_batches || []).map(x => [x.id, x])));
    const next = Object.fromEntries(record.items.filter(x => x.outcome === 'review_required').map(x => [x.batch_id, { row: { id: x.batch_id, version: x.batch_version, number: x.number, units: x.recorded_units, item_name: x.item_name, brand: x.brand, expiry_date: x.expiry_date }, units: String(x.physical_units), classification: x.classification || '', reason: x.reason }]));
    setDrafts(next); setSource(record); setSelectedOnly(true); setTab('count'); setSaved(null); setError('');
  };
  const displayedRows = selectedOnly ? Object.values(drafts).map(x => refreshed[x.row.id] || state.data?.items.find(row => row.id === x.row.id) || x.row) : state.data?.items;
  return <div className="stock-counting-workspace">
    {tab !== 'count' && <Notice>{error}</Notice>}
    <nav className="stock-count-tabs" aria-label="Stock counting views">{[['count', 'Count stock'], ['history', 'Count history'], ['approvals', 'Approvals'], ['earlier', 'Earlier daily checks']].map(([id, label]) => <Button key={id} variant={tab === id ? 'primary' : 'secondary'} aria-pressed={tab === id} disabled={frozen} onClick={() => setTab(id)}>{label}</Button>)}</nav>
    <div hidden={tab !== 'count'}><SurfacePanel title="Count stock"><p className="section-note">Medicine batches · enter the actual quantity once. Blank fields stay unchanged. {canAdjust ? 'Extra stock needs approval from a different Administrator.' : 'Your checks are recorded for authorised staff to review; stock quantities stay unchanged.'}</p>
      {saved && <section className="stock-count-result" tabIndex={-1} ref={summary} aria-label="Saved stock count" role="status"><strong>Count saved</strong>{saved.items.map(x => <span key={x.batch_id}>{x.item_name} · Batch {x.number}: {x.recorded_units} recorded → {x.physical_units} counted · {outcomes[x.outcome]}{x.excess_request_number ? ` · Request ${x.excess_request_number}` : ''}</span>)}</section>}
      <Notice>{error}</Notice>{attempt && <div className="form-actions"><p>Save was not confirmed. Your counts are kept. Confirm the same save before editing.</p><Button disabled={busy} busy={busy} onClick={() => save(true)}>Confirm count save</Button></div>}
      {source && <p className="section-note">Using the count recorded by {source.handler.name} on {dateTime(source.recorded_at)}. Review the difference and reason before saving.</p>}
      <form onSubmit={e => { e.preventDefault(); save(false); }}><fieldset className="worker-fieldset" disabled={frozen || !canCount}><legend className="sr-only">Actual stock counts</legend>
        <div className="stock-count-toolbar"><Field label="Find stock to count" type="search" placeholder="Medicine, brand or supplier" maxLength={250} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /><Button type="submit" disabled={!entered.length || !canCount} busy={busy}>Save counts{entered.length ? ` (${entered.length})` : ''}</Button><Button variant="secondary" onClick={async () => { if (source) { try { const live = await api.request(`${base}/counts/${source.id}`); setRefreshed(Object.fromEntries(live.live_batches.map(x => [x.id, x]))); } catch (e) { setError(e.message); } } setRevision(x => x+1); }}>Refresh stock</Button>{Object.keys(drafts).length > 0 && <Button variant="secondary" aria-pressed={selectedOnly} onClick={() => setSelectedOnly(x => !x)}>{selectedOnly ? 'Show all batches' : 'Show entered batches'}</Button>}</div>
        <p className="section-note">{entered.length} counts entered, including other pages. Differences are calculated from the recorded balance.</p>
        {state.key !== key ? <Loading /> : state.error ? <Notice>{state.error}</Notice> : displayedRows?.length ? <><TableScroll><table className="stock-count-table"><caption className="sr-only">Actual stock counts and differences</caption><thead><tr>{['Medicine / batch', 'Recorded', 'Actual count', 'Difference', 'Reason for difference'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{displayedRows.map(live => {
          const d = drafts[live.id], row = d?.row || live, entered = d?.units !== undefined && d.units !== '', difference = entered ? Number(d.units)-row.units : null, stale = !!d && d.row.version !== live.version;
          return <tr key={live.id}><td><strong>{row.item_name}</strong><span className="cell-subtitle">Batch {row.number}{row.brand ? ` · ${row.brand}` : ''}{row.expiry_date ? ` · Expiry ${row.expiry_date}` : ''}</span>{stale && <div className="stock-count-stale">Stock changed: now {live.units}. Your count {d.units || '—'} is kept.<Button variant="secondary" onClick={() => { setDrafts(current => ({ ...current, [row.id]: { row: live, units: '', classification: '', reason: d.reason } })); setSource(null); }}>Recount batch {row.number}</Button></div>}</td><td data-label="Recorded">{row.units}</td><td data-label="Actual count"><input aria-label={`Actual count for batch ${row.number}`} type="number" min="0" max="1000000000" step="1" value={d?.units ?? ''} onChange={e => edit(row, { units: e.target.value })} /></td><td data-label="Difference"><strong>{difference === null ? '—' : difference === 0 ? 'Matches' : `${difference > 0 ? '+' : ''}${difference}`}</strong>{difference > 0 && <span className="cell-subtitle">{canAdjust ? 'Approval required' : 'Review required'}</span>}</td><td data-label="Reason">{difference !== null && difference !== 0 && <div className="stock-count-reason">{difference < 0 && canAdjust && <select aria-label={`Shortage type for batch ${row.number}`} required value={d.classification} onChange={e => edit(row, { classification: e.target.value })}><option value="">Choose what happened</option><option value="Consumed">Used but not recorded</option><option value="Lost">Missing stock</option></select>}<input aria-label={`Reason for batch ${row.number}`} required minLength={10} maxLength={1000} placeholder="Explain the difference" value={d.reason} onChange={e => edit(row, { reason: e.target.value })} /></div>}</td></tr>;
        })}</tbody></table></TableScroll>{!selectedOnly && <Pagination page={page} total={state.data.total} pageSize={20} onPage={setPage} />}</> : <Empty title="No matching medicine batches" description="Search by medicine, brand or supplier. New deliveries are recorded in Orders & receipts." />}
      </fieldset></form>
    </SurfacePanel></div>
    <div hidden={tab !== 'history'}><SurfacePanel title="Count history"><Notice>{history.error}</Notice>{!history.data ? <Loading /> : history.data.items.length ? <>{history.data.items.map(record => <article className="stock-count-history" key={record.id}><strong>{dateTime(record.recorded_at)} · {record.handler.name}</strong>{record.items.map(x => <p key={x.batch_id}><strong>{x.item_name} · Batch {x.number}</strong><br />Recorded {x.recorded_units} · Counted {x.physical_units} · Difference {x.difference > 0 ? '+' : ''}{x.difference} · {x.approval_status ? `Excess request ${x.approval_status.toLowerCase()}` : record.resolved && x.outcome === 'review_required' ? 'Reviewed in a later count' : outcomes[x.outcome]}{x.reason && <><br />{x.reason}</>}</p>)}{canAdjust && !record.resolved && record.items.some(x => x.outcome === 'review_required') && <Button variant="secondary" disabled={frozen || !!entered.length} onClick={() => loadSavedCount(record)}>Review this count</Button>}</article>)}<Pagination page={historyPage} total={history.data.total} pageSize={20} onPage={setHistoryPage} /></> : <Empty title="No counts recorded yet" />}</SurfacePanel></div>
    <div hidden={tab !== 'approvals'}><ExcessStockPage api={api} session={session} active={active && tab === 'approvals'} requestsOnly onChanged={() => setRevision(x => x+1)} /></div>
    <div hidden={tab !== 'earlier'}><StockVerification api={api} active={active && tab === 'earlier'} historyOnly /></div>
  </div>;
}
