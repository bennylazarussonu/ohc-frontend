import { useState } from 'react';
import { Button, Empty, Field, Loading, Notice, PageTitle, Pagination, SurfacePanel, TableScroll, dateTime } from './components.jsx';
import { useResource } from './hooks.js';
import { dateOnly } from './worker-fields.jsx';

function WarningList({ api, source, revision }) {
  const [page, setPage] = useState(1);
  const resource = useResource(api, `/medicine-expiry/warnings?source=${source}&page=${page}&page_size=20&revision=${revision}`);
  const data = resource.data;
  const title = source === 'central' ? 'Central Stock Expiring Within 30 Days' : 'Zone Medicines Expiring Within 30 Days';
  return <SurfacePanel title={title}>
    {resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry {source} expiry alerts</Button></> : data && <>
      <p className="section-note">{dateOnly(data.date_from)} – {dateOnly(data.date_to)} · {data.total} {data.total === 1 ? 'batch' : 'batches'}</p>
      {data.overdue_total > 0 && <Notice>{data.overdue_total} {data.overdue_total === 1 ? 'batch has' : 'batches have'} already expired and {data.overdue_total === 1 ? 'awaits' : 'await'} recorded cleanup. Expired stock remains unavailable for use.</Notice>}
      {data.unknown_expiry > 0 && <p className="section-note">{data.unknown_expiry} {data.unknown_expiry === 1 ? 'batch has' : 'batches have'} no recorded expiry date and {data.unknown_expiry === 1 ? 'is' : 'are'} not included in these warnings.</p>}
      {data.items.length ? <><TableScroll><table><caption className="sr-only">{source === 'central' ? 'Central expiry warnings' : 'Zone expiry warnings'}</caption><thead><tr>{[...(source === 'zone' ? ['Zone'] : []), 'Medicine', 'Batch', 'Brand', 'Quantity', 'Expiry'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.items.map(row => <tr key={row.id}>{source === 'zone' && <td>{row.zone.name}<span className="cell-subtitle">{row.zone.location}</span></td>}<td>{row.item_name}</td><td>{row.number}</td><td>{row.brand || '–'}</td><td>{row.quantity}</td><td>{dateOnly(row.expiry_date)}</td></tr>)}</tbody></table></TableScroll><Pagination page={page} total={data.total} pageSize={20} onPage={setPage} /></> : page > 1 ? <><p className="section-note">Expiry stock changed while paging.</p><Button variant="secondary" onClick={() => setPage(1)}>Show first {source} expiry page</Button></> : <Empty title={source === 'central' ? 'No central stock nearing expiry' : 'No zone medicines nearing expiry'} description="No available stock with a recorded expiry date is due to expire during these dates." />}
    </>}
  </SurfacePanel>;
}

function RemovalHistory({ api, revision }) {
  const [page, setPage] = useState(1); const [source, setSource] = useState('all');
  const resource = useResource(api, `/medicine-expiry/history?source=${source}&page=${page}&page_size=20&revision=${revision}`);
  return <SurfacePanel title="Expiry removal history">
    <Field label="Stock location" value={source} onChange={event => { setSource(event.target.value); setPage(1); }}><option value="all">All locations</option><option value="central">Central stock</option><option value="zone">Zones</option></Field>
    {resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry expiry history</Button></> : resource.data?.items.length ? <><TableScroll><table><caption className="sr-only">Expiry removal history</caption><thead><tr>{['Location', 'Medicine', 'Batch', 'Brand', 'Removed quantity', 'Expiry', 'Effective date', 'Recorded', 'Reason'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{resource.data.items.map(row => <tr key={row.id}><td>{row.source === 'central' ? 'Central stock' : row.zone.name}</td><td>{row.stock.item_name}</td><td>{row.stock.number}</td><td>{row.stock.brand || '–'}</td><td>{row.quantity}</td><td>{dateOnly(row.expiry_date)}</td><td>{dateOnly(row.effective_date)}</td><td>{dateTime(row.recorded_at)}<span className="cell-subtitle">{row.handler.name}</span></td><td>{row.reason === 'RECEIPT_PAST_EXPIRY' ? 'Entered after expiry' : row.reason === 'SETUP_PAST_EXPIRY' ? 'Imported after expiry' : 'Scheduled expiry cleanup'}</td></tr>)}</tbody></table></TableScroll><Pagination page={page} total={resource.data.total} pageSize={20} onPage={setPage} /></> : <Empty title="No expiry removals recorded" description="Recorded central and FAB expiry removals appear here." />}
  </SurfacePanel>;
}

export function ExpiryAlerts({ api, embedded = false }) {
  const [revision, setRevision] = useState(0); const [history, setHistory] = useState(false);
  return <>{!embedded && <PageTitle title="Expiry Alerts" description="Review central stock and first-aid-box medicines approaching expiry." />}<div className="form-actions"><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Refresh expiry alerts</Button><Button variant="secondary" aria-expanded={history} onClick={() => setHistory(!history)}>{history ? 'Back to expiry alerts' : 'Removal history'}</Button></div>{history ? <RemovalHistory api={api} revision={revision} /> : <><WarningList key={`central:${revision}`} api={api} source="central" revision={revision} /><WarningList key={`zone:${revision}`} api={api} source="zone" revision={revision} /></>}</>;
}
