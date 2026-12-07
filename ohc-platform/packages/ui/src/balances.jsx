import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, Pagination, SurfacePanel, TableScroll, dateTime } from './components.jsx';
import { dateOnly } from './worker-fields.jsx';

const base = '/dispensing/balance-sheet';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const initial = () => ({ mode: 'date', date_from: today(), date_to: today(), search: '', page: 1, page_size: 50 });

export function BalanceSheet({ api, active, onBusyChange }) {
  const [mode, setMode] = useState('date');
  const [drafts, setDrafts] = useState(() => ({ date: initial(), range: { ...initial(), mode: 'range' } }));
  const [queries, setQueries] = useState(() => ({ date: initial(), range: null }));
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null });
  const [exporting, setExporting] = useState(false); const exportLock = useRef(false);
  const [exportError, setExportError] = useState('');
  const query = queries[mode], draft = drafts[mode];
  const key = JSON.stringify([mode, query, revision, active]);
  useEffect(() => {
    if (!active || !query) return;
    let current = true;
    const timer = setTimeout(() => api.post(base, query).then(data => {
      if (!current) return;
      setState({ key, data });
      if (data.page > 1 && (data.page - 1) * data.page_size >= data.total) {
        setQueries(values => ({ ...values, [mode]: { ...values[mode], page: Math.max(1, Math.ceil(data.total / data.page_size)) } }));
      }
    }).catch(e => { if (current) setState({ key, error: e.message }); }), 200);
    return () => { current = false; clearTimeout(timer); };
  }, [api, active, mode, query, key]);
  const change = (field, value) => setDrafts(values => ({ ...values, [mode]: { ...values[mode], [field]: value, ...(mode === 'date' ? { date_from: value, date_to: value } : {}) } }));
  const generate = event => {
    event.preventDefault(); setExportError('');
    setQueries(values => ({ ...values, [mode]: { ...draft, search: '', page: 1 } }));
    setRevision(value => value + 1);
  };
  const download = async () => {
    if (exportLock.current || !query) return;
    exportLock.current = true; setExporting(true); onBusyChange?.(true); setExportError('');
    try {
      const blob = await api.request(base + '/export', { method: 'POST', body: JSON.stringify(query), responseType: 'blob' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = mode === 'date' ? `Balance_Sheet_${query.date_from}.xlsx` : `Balance_Range_${query.date_from}_to_${query.date_to}.xlsx`;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setExportError(e.message); }
    finally { exportLock.current = false; setExporting(false); onBusyChange?.(false); }
  };
  const data = state.key === key ? state.data : null;
  const columns = ['Item Name', 'Opening Balance', 'Procured Units', ...(mode === 'range' && data ? data.dates.map(dateOnly) : []), 'Dispensed Units', ...(data?.totals.consumed_adjustment_units ? ['Consumed adjustments (included)'] : []), ...(data?.has_other_movements ? ['Other movements'] : []), 'Closing Balance'];
  return <SurfacePanel title="Balance Sheet">
    <div className="clinical-tabs" role="group" aria-label="Balance filter mode">{['date', 'range'].map(value => <Button key={value} variant={mode === value ? 'primary' : 'secondary'} disabled={exporting} aria-pressed={mode === value} onClick={() => { setMode(value); setExportError(''); }}>{value === 'date' ? 'Date' : 'Range'}</Button>)}</div>
    <form onSubmit={generate}><fieldset className="worker-fieldset" disabled={exporting}><legend className="sr-only">Balance period</legend><div className="form-grid">
      <Field label={mode === 'date' ? 'Balance date' : 'Balance from date'} type="date" required max={today()} value={draft.date_from} onChange={event => change('date_from', event.target.value)} />
      {mode === 'range' && <Field label="Balance to date" type="date" required min={draft.date_from} max={today()} value={draft.date_to} onChange={event => change('date_to', event.target.value)} />}
    </div><div className="form-actions"><Button permission="reports:read" type="submit">Generate</Button><Button permission="reports:export" variant="secondary" disabled={!data} busy={exporting} onClick={download}>Download Excel</Button></div></fieldset></form>
    <Notice>{exportError}</Notice>
    {mode === 'range' && query && <Field label="Search balance medicine" type="search" maxLength={250} value={query.search} onChange={event => setQueries(values => ({ ...values, range: { ...values.range, search: event.target.value, page: 1 } }))} />}
    {!query ? <Empty title="Select a range" description="Choose dates and Generate to view daily dispensing and balances. The maximum span is 90 days." /> : state.key !== key ? <Loading /> : state.error ? <Notice>{state.error}</Notice> : data && <>
      <p className="section-note">{dateOnly(data.date_from)}{mode === 'range' ? ` – ${dateOnly(data.date_to)}` : ''} · Generated {dateTime(data.generated_at)}. Excel uses the latest recorded activity for these dates.</p>
      <div className="balance-summary" aria-label="Balance totals">{[['Medicines', 'medicines'], ['Opening', 'opening_units'], ['Procured', 'procured_units'], ['Dispensed', 'dispensed_units'], ['Closing', 'closing_units']].map(([label, field]) => <div key={field}><span>{label}</span><strong>{data.totals[field].toLocaleString()}</strong></div>)}</div>
      {data.has_other_movements && <p className="section-note">Other movements: {data.totals.other_units.toLocaleString()} units net. Opening + procurement − dispensing + other movements = closing. These movements include transfers, losses, returns and expiry when recorded.</p>}
      {Boolean(data.totals.consumed_adjustment_units) && <p className="section-note">Dispensed totals and daily columns include {data.totals.consumed_adjustment_units} units recorded as labelled period-end consumed adjustments. These are not patient dispensing; the included subset is shown separately.</p>}{data.items.length ? <><TableScroll><table className="balance-table"><caption className="sr-only">Central stock balance sheet</caption><thead><tr>{columns.map((label, index) => <th key={`${index}-${label}`}>{label}</th>)}</tr></thead><tbody>{data.items.map(row => <tr key={row.id}><td>{row.medicine_name}</td><td>{row.opening_units}</td><td>{row.procured_units}</td>{mode === 'range' && data.dates.map(day => <td key={day}>{row.daily[day] || '–'}</td>)}<td>{row.dispensed_units}</td>{Boolean(data.totals.consumed_adjustment_units) && <td>{row.consumed_adjustment_units || 0}</td>}{data.has_other_movements && <td>{row.other_units}</td>}<td>{row.closing_units}</td></tr>)}</tbody></table></TableScroll><Pagination page={query.page} total={data.total} pageSize={query.page_size} onPage={page => setQueries(values => ({ ...values, [mode]: { ...values[mode], page } }))} /></> : <Empty title="No stock activity" description="No recorded central stock matches this period and medicine search." />}
    </>}
  </SurfacePanel>;
}
