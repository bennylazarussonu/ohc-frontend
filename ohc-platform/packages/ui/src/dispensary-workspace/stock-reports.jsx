import { Fragment, useEffect, useState } from 'react';
import { EmptyState, ErrorState, LoadingState, Pagination, SelectField, TextField } from '../components/ui/ohc';
import { dispensaryHref, toolAllowed } from './navigation.js';
import './stock-reports.css';

const views = [['balance', 'Stock balances'], ['usage', 'Usage']];
const columns = {
  balance: [['opening_units', 'Opening'], ['stock_in_units', 'Stock in'], ['stock_out_units', 'Stock out'],
    ['adjustment_units', 'Adjustments'], ['closing_units', 'Closing']],
  usage: [['net_dispensed_units', 'Net dispensed'], ['site_used_units', 'Used on site'], ['total_used', 'Total used']],
};
const pageSize = 25;
const apiBase = '/dispensing/balance-sheet';
const central = { id: 'central', name: 'OHC Dispensary' };
const quantity = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
const displayDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const todayInOHC = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Kolkata' });

export function ReportsHeading({ session, tool }) {
  return <header className="stock-reports-heading">
    <h1>Reports</h1>
    <nav aria-label="Report views">
      {views.map(([key, label]) => <a key={key} href={dispensaryHref({ section: 'reports', tool: key })}
        aria-current={key === tool ? 'page' : undefined}>{label}</a>)}
    </nav>
    <details className="stock-reports-more" key={tool}>
      <summary>More reports</summary>
      <nav aria-label="Other reports">
        <a href={dispensaryHref({ section: 'reports', tool: 'legacy-balance' })}>Central balance &amp; Excel</a>
        {toolAllowed(session, 'history') && <a href={dispensaryHref({ section: 'reports', tool: 'history' })}>Dispensing history</a>}
      </nav>
    </details>
  </header>;
}

function useReportRequest(api, path, active) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!active || !path) return;
    let current = true;
    api.request(path).then(data => {
      if (current) setResult({ api, path, revision, data });
    }).catch(error => {
      if (current) setResult({ api, path, revision, error: error.message });
    });
    return () => { current = false; };
  }, [api, path, revision, active]);
  const latest = result?.api === api && result.path === path && result.revision === revision ? result : null;
  return { ...latest, loading: !latest, retry: () => setRevision(value => value + 1) };
}

export function StockReports({ api, active, report }) {
  const today = todayInOHC.format(new Date());
  const [filters, setFilters] = useState(() => ({ location: central.id, date_from: `${today.slice(0, 7)}-01`, date_to: today }));
  const [paging, setPaging] = useState(null);
  const filterKey = JSON.stringify([report, filters]);
  const page = paging?.key === filterKey ? paging.page : 1;
  const update = (key, value) => {
    setPaging(null);
    setFilters(previous => ({ ...previous, [key]: value }));
  };
  const dateError = !filters.date_from || !filters.date_to ? 'Choose both dates.'
    : filters.date_from > filters.date_to ? 'From must be on or before To.'
      : filters.date_to > today ? 'Choose an end date on or before today.' : '';
  const locationResource = useReportRequest(api, `${apiBase}/locations`, active);
  const locations = locationResource.data?.items || [central];
  const allLocations = filters.location === 'all';
  const locationName = id => locations.find(location => location.id === id)?.name || 'Stock location';
  const selectedView = report === 'usage' ? 'usage' : 'balance';
  const labels = columns[selectedView];
  const title = views.find(([id]) => id === selectedView)[1];
  const params = new URLSearchParams({ ...filters, report: selectedView, page, page_size: pageSize });
  const resource = useReportRequest(api, dateError ? null : `${apiBase}/location-report?${params}`, active);
  const rows = resource.data?.items || [];
  return <div className="stock-reports">
    <div className="stock-reports-filters">
      <SelectField label="Location" value={filters.location} onChange={event => update('location', event.target.value)}>
        {locations.map(({ id, name, inactive }) => <option key={id} value={id}>{name}{inactive ? ' (inactive)' : ''}</option>)}
        <option value="all">All locations</option>
      </SelectField>
      <TextField type="date" label="From" value={filters.date_from} max={today} onChange={event => update('date_from', event.target.value)} />
      <TextField type="date" label="To" value={filters.date_to} max={today} onChange={event => update('date_to', event.target.value)} />
    </div>
    {locationResource.error && <ErrorState message="Could not load the location list." onRetry={locationResource.retry} />}
    {dateError ? <p role="status" className="stock-reports-range">{dateError}</p> : <>
      <p className="stock-reports-range"><strong>{allLocations ? 'All locations' : locationName(filters.location)}</strong>
        <span>{displayDate.format(new Date(filters.date_from))} – {displayDate.format(new Date(filters.date_to))}</span></p>
      {resource.loading ? <LoadingState label={`Loading ${title.toLowerCase()}`} />
        : resource.error ? <ErrorState message={resource.error} onRetry={resource.retry} />
          : rows.length === 0 ? <EmptyState title={`No ${title.toLowerCase()} for this selection`} description="Choose another location or date range." />
            : <>
              <table className="stock-reports-table" aria-label={title} role="table">
                <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Item</th>
                  {labels.map(([key, label]) => <th key={key} scope="col" role="columnheader">{label}</th>)}</tr></thead>
                <tbody role="rowgroup">{rows.map((row, index) => <Fragment key={row.id}>
                  {allLocations && row.location_id !== rows[index - 1]?.location_id &&
                    <tr className="report-location-row" role="row"><th colSpan={labels.length + 1} role="cell">{locationName(row.location_id)}</th></tr>}
                  <tr className={`report-item-row report-${selectedView}`} role="row">
                    <th scope="row" role="rowheader">{row.item_name}{row.unit && <small>{row.unit}</small>}</th>
                    {labels.map(([key, label]) => <td key={key} role="cell"><span aria-hidden="true">{label}</span>
                      {quantity.format(key === 'total_used' ? row.net_dispensed_units + row.site_used_units : row[key])}</td>)}
                  </tr>
                </Fragment>)}</tbody>
              </table>
              {resource.data.total > pageSize && <Pagination page={page} total={resource.data.total} pageSize={pageSize}
                onPage={value => setPaging({ key: filterKey, page: value })} />}
            </>}
      <p className="stock-reports-note">{selectedView === 'usage'
        ? 'Total used combines dispensing after returns with recorded on-site use. A return can reduce usage for its date.'
        : 'Closing = opening + stock in − stock out + adjustments.'}</p>
    </>}
  </div>;
}
