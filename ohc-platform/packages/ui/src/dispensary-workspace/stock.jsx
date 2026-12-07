import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Boxes, CalendarClock, ChevronRight, History, Package, Pill, RefreshCw, Search } from 'lucide-react';
import { Button, DataTable, FilterBar, InlineNotice, SelectField, StatusBadge, TextField } from '../components/ui/ohc';
import { Loading, Notice, Pagination, dateTime } from '../components.jsx';
import { RecordDialog } from '../record-dialog.jsx';
import { useResource } from '../hooks.js';
import { dateOnly } from '../worker-fields.jsx';
import { canAccess } from '../access.js';
import './stock.css';
import { SupplyIssueDialog, SupplyIssueHistory } from './supply-issue.jsx';
import { PrescriptionReturnDialog } from '../prescription-return.jsx';

const filters = [['available', 'In stock', Boxes], ['expiring', 'Expiring in 90 days', CalendarClock], ['out', 'Out of stock', Package], ['all', 'All catalogue items', Pill]];
const movementLabels = { RECEIPT: 'Goods received', SUPPLY_ISSUE: 'Supplies issued', SUPPLY_RETURN: 'Unused supplies returned', DISPENSE: 'Dispensed', PRESCRIPTION_RETURN: 'Unused medicine returned', EXPIRY: 'Expired stock removed', FAB_ALLOCATION: 'Sent to first aid box', FAB_RETURN: 'Returned from first aid box', CONSUMED_ADJUSTMENT: 'Stock adjustment' };
function useRefreshOnReturn(active, reload) {
  useEffect(() => { if (active) reload(); }, [active, reload]);
  useEffect(() => { if (!active) return; const refresh = () => { if (!document.hidden) reload(); }; window.addEventListener('focus', refresh); const timer = setInterval(refresh, 60000); return () => { window.removeEventListener('focus', refresh); clearInterval(timer); }; }, [active, reload]);
}

export function StockDetails({ api, kind, item, onClose, active = true, revision = 0, session, onStockChanged }) {
  const [tab, setTab] = useState(item.openIssues ? 'issues' : 'batches'), [page, setPage] = useState(1), [movementPage, setMovementPage] = useState(1), [issuePage, setIssuePage] = useState(1);
  const [issuing, setIssuing] = useState(false), [returnDraft, setReturnDraft] = useState(null), [message, setMessage] = useState('');
  const resource = useResource(api, `/inventory/workspace/${kind}/${item.id}?page=${page}&movement_page=${movementPage}&issue_page=${issuePage}&revision=${revision}`);
  useRefreshOnReturn(active, resource.reload);
  const data = resource.data;
  const unit = data?.unit || item.unit;
  const changed = text => { setMessage(text); resource.reload(); onStockChanged?.(); };
  const beginReturn = record => setReturnDraft({ id: record.id, requestKey: crypto.randomUUID(), quantities: {}, reason: 'Unused items checked and returned in usable condition', checked: false });
  return <><RecordDialog title={item.name} description="Recorded batches and stock movements" onClose={onClose} trapFocus className="stock-details-dialog" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <div className="stock-detail-balance"><Boxes size={20} aria-hidden="true" /><strong>{resource.loading ? 'Updating…' : data && Number.isFinite(data.available_units) ? `${data.available_units} ${unit}` : 'Unavailable'}</strong><span>Available now</span></div>
    {message && <InlineNotice>{message}</InlineNotice>}
    {kind !== 'medicine' && canAccess(session, 'dispense:create') && <div className="stock-supply-actions"><Button disabled={resource.loading || !data?.available_units} onClick={() => setIssuing(true)}><ArrowUpRight size={16} aria-hidden="true" />Issue supplies</Button><span>Record use or a device's location. Return unused items from Issue history.</span></div>}
    <div className="stock-detail-tabs" role="group" aria-label="Stock detail view"><Button variant={tab === 'batches' ? 'primary' : 'secondary'} aria-pressed={tab === 'batches'} onClick={() => setTab('batches')}><Package size={15} aria-hidden="true" />Batches & receipts</Button>{<Button variant={tab === 'movements' ? 'primary' : 'secondary'} aria-pressed={tab === 'movements'} onClick={() => setTab('movements')}><History size={15} aria-hidden="true" />Stock movements</Button>}{kind !== 'medicine' && <Button variant={tab === 'issues' ? 'primary' : 'secondary'} aria-pressed={tab === 'issues'} onClick={() => setTab('issues')}><ArrowUpRight size={15} aria-hidden="true" />Issue history</Button>}</div>
    {resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Try again</Button></> : data && (tab === 'batches' ? <>
      {!data.batches.length && <p className="section-note">No stock received yet. Delivery details will appear automatically after goods receipt.</p>}
      <div className="stock-batch-list">{data.batches.map(batch => <article key={batch.id} className="stock-batch-card"><header><div><strong>{batch.batch}</strong><span>{batch.brand || 'Brand not specified'}</span></div><StatusBadge tone={batch.expired ? 'warning' : batch.available ? 'success' : 'neutral'}>{batch.expired ? 'Expired · do not use' : batch.available ? `${batch.available} ${unit} available` : 'Used up'}</StatusBadge></header><dl><div><dt>Expiry</dt><dd>{dateOnly(batch.expiry_date)}</dd></div><div><dt>Originally received</dt><dd>{batch.received} {unit}</dd></div><div><dt>Supplier</dt><dd>{batch.supplier || 'Not recorded'}</dd></div><div><dt>Recorded unit cost</dt><dd>₹{batch.unit_cost}</dd></div><div><dt>Original invoice</dt><dd>{batch.invoice || 'Opening / earlier receipt'}</dd></div><div><dt>Received</dt><dd>{dateTime(batch.received_at)}</dd></div></dl></article>)}</div>
      {data.batch_total > 20 && <Pagination page={page} total={data.batch_total} pageSize={20} onPage={setPage} />}
    </> : tab === 'issues' ? <><SupplyIssueHistory records={data.issues || []} unit={unit} canReturn={canAccess(session, 'dispense:return') && canAccess(session, 'dispense:read')} onReturn={beginReturn} />{data.issue_total > 20 && <Pagination page={issuePage} total={data.issue_total} pageSize={20} onPage={setIssuePage} />}</> : <><p className="section-note">Recorded automatically when goods are received, supplied, returned or removed. Each quantity is tied to its batch.</p><div className="stock-movement-list">{data.movements.map(move => <article key={move.id}><span className={`stock-movement-icon ${move.quantity > 0 ? 'incoming' : ''}`}>{move.quantity > 0 ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}</span><div><strong>{movementLabels[move.kind] || move.kind.toLowerCase().replaceAll('_', ' ')}</strong><span>{move.batch} · {dateOnly(move.date)}</span><small>{move.recorded_by} · {dateTime(move.at)}</small></div><strong className={move.quantity > 0 ? 'stock-positive' : ''}>{move.quantity > 0 ? '+' : ''}{move.quantity} <small>{unit}</small></strong></article>)}</div>{!data.movements.length && <p>No recorded stock movements.</p>}{data.movement_total > 20 && <Pagination page={movementPage} total={data.movement_total} pageSize={20} onPage={setMovementPage} />}</>)}
  </RecordDialog>
    {issuing && <SupplyIssueDialog api={api} item={{ ...item, unit }} organisationName={session?.organisation?.name || ''} onClose={() => setIssuing(false)} onSaved={record => { setIssuing(false); setTab('issues'); setIssuePage(1); changed(`${record.code} saved. Stock updated.`); }} />}
    {returnDraft && <PrescriptionReturnDialog source="supply" api={api} draft={returnDraft} setDraft={setReturnDraft} onClose={() => { if (!returnDraft.busy && !returnDraft.uncertain) setReturnDraft(null); }} onSaved={record => { setReturnDraft(null); changed(`Return ${record.number} saved. Stock restored to the original batch.`); }} />}
  </>;
}

export function StockPage({ api, active = true, revision = 0, session }) {
  const [kind, setKind] = useState('medicine'), [status, setStatus] = useState('available'), [search, setSearch] = useState(''), [query, setQuery] = useState(''), [page, setPage] = useState(1), [selected, setSelected] = useState(null);
  useEffect(() => { const timer = setTimeout(() => { setQuery(search); setPage(1); }, 250); return () => clearTimeout(timer); }, [search]);
  const resource = useResource(api, `/inventory/workspace?kind=${kind}&status=${status}&search=${encodeURIComponent(query)}&page=${page}&page_size=20&revision=${revision}`);
  useRefreshOnReturn(active, resource.reload);
  const data = resource.data;
  const columns = [
    { id: 'medicine', header: kind === 'medicine' ? 'Medicine / brand' : 'Item / brand', cell: row => <button type="button" className="stock-item-link" onClick={() => setSelected(row)}><strong>{row.name}</strong>{row.archived && <StatusBadge tone="warning">Archived · history retained</StatusBadge>}<span>{row.brands.join(' · ') || 'Brand not specified'}</span>{row.next_expiry && <small className="stock-mobile-expiry">Expiry {dateOnly(row.next_expiry)}{row.expiring > 0 ? ' · within 90 days' : ''}</small>}</button> },
    { id: 'available', header: 'Available', cell: row => <><strong className="stock-quantity">{row.available} <small>{row.unit}</small></strong><span className="cell-subtitle">{row.batches} usable {row.batches === 1 ? 'batch' : 'batches'}</span></> },
    { id: 'expiry', header: 'Next expiry', cell: row => <>{dateOnly(row.next_expiry)}{row.expiring > 0 && <span className="cell-subtitle"><StatusBadge tone="warning">{row.expiring} {row.unit} within 90 days</StatusBadge></span>}</> },
    { id: 'action', header: 'Action', cell: row => <div className="stock-row-actions"><Button variant="secondary" aria-label={`View stock for ${row.name}`} onClick={() => setSelected(row)}>Batches & movements<ChevronRight size={15} aria-hidden="true" /></Button>{kind !== 'medicine' && canAccess(session, 'dispense:create') && <Button variant="secondary" onClick={() => setSelected({ ...row, openIssues: true })}>Issue / return</Button>}</div> },
  ];
  return <div className="stock-workspace"><div className="stock-workspace-intro"><div><p>Updated from receipts, dispensing and accepted returns.</p></div><Button variant="secondary" aria-label="Refresh stock" onClick={resource.reload} busy={resource.loading}><RefreshCw size={15} aria-hidden="true" />Refresh</Button></div>
    <div className="stock-metrics" aria-label="Stock filters">{filters.map(([key, label, Icon]) => <button type="button" key={key} aria-pressed={status === key} onClick={() => { setStatus(key); setPage(1); }}><Icon size={18} aria-hidden="true" /><span>{label}</span><strong>{resource.loading ? '—' : data?.summary[key] ?? '—'}</strong></button>)}</div>
    <DataTable title="Stock register" caption="OHC stock register" meta="Stock by item · expired batches excluded" columns={columns} rows={data?.items || []} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} tableClassName="stock-register-table" emptyTitle="No matching stock" emptyDescription="Try All catalogue items or clear your search. New receipts appear here automatically." toolbar={<FilterBar density="compact" className="stock-filter-bar"><div className="stock-search"><Search size={17} aria-hidden="true" /><TextField label="Find stock" type="search" placeholder="Medicine, brand or supplier" value={search} maxLength={250} onChange={event => setSearch(event.target.value)} /></div><SelectField label="Item type" value={kind} onChange={event => { setKind(event.target.value); setPage(1); }}><option value="medicine">Medicines</option><option value="consumable">Consumables</option><option value="device">Devices</option></SelectField>{search && <Button variant="ghost" onClick={() => setSearch('')}>Clear search</Button>}</FilterBar>} pagination={{ page, pageSize: 20, total: data?.total || 0, onPage: setPage }} />
    <div className="stock-workspace-footer"><span>Confirmed orders become stock only after goods receipt.</span>{canAccess(session, 'procurement:read') && <a href="?view=dispensary&section=orders">Receive an approved delivery<ChevronRight size={15} aria-hidden="true" /></a>}</div>
    {selected && <StockDetails key={`${kind}:${selected.id}`} api={api} kind={kind} item={selected} active={active} revision={revision} session={session} onStockChanged={resource.reload} onClose={() => setSelected(null)} />}
  </div>;
}
