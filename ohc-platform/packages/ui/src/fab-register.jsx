import { useEffect, useRef, useState } from 'react';
import { Download, Plus, RefreshCw, FileSpreadsheet, ArrowRight } from 'lucide-react';
import { Button, Empty, Field, Loading, Notice, StatusBadge, TableScroll } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { useOrganisationContext } from './access-context.jsx';
import { boxCode } from './fab-box-details.jsx';
import { dateOnly } from './worker-fields.jsx';
import { fetchRegisterHistory, registerRows, registerSheets, registerToday, reportPeriod } from './fab-register-data.js';
import './fab-register.css';

function ReplacementPreview({ data, onClose }) {
  const [quantities, setQuantities] = useState({});
  const [date, setDate] = useState(registerToday);
  const [confirmed, setConfirmed] = useState(false);
  const [different, setDifferent] = useState(false);
  return <RecordDialog title="Record replacement" description={`${boxCode(data.zone)} · ${data.zone.location || data.zone.zone_name}`} className="fab-register-dialog" wide trapFocus onClose={onClose}>
    <p className="fab-register-stage" role="note">Entry preview — saving will be available when OHC dispensary integration is connected. These entries do not change stock.</p>
    <div className="fab-register-date-fields"><Field label="Replacement date" type="date" max={registerToday()} value={date} onChange={event => setDate(event.target.value)} /><Field label="Supplied from" value="OHC dispensary" readOnly /></div>
    <TableScroll><table className="fab-register-entry-table"><caption className="sr-only">Replacement entry preview</caption><thead><tr><th>Item</th><th>Standard QTY</th><th>Quantity to supply</th></tr></thead><tbody>{data.inventory.map(row => <tr key={row.template_id}><td>{row.medicine_name}</td><td>{row.required_quantity}</td><td><input aria-label={`Replacement quantity for ${row.medicine_name}`} type="number" min="0" max="1000000000" step="1" value={quantities[row.template_id] ?? 0} onChange={event => { setConfirmed(false); setQuantities({ ...quantities, [row.template_id]: event.target.value }); }} /></td></tr>)}</tbody></table></TableScroll>
    <p className="fab-register-help">Routine refill will record confirmed consumption and replenishment together. A request alone will not count as received stock.</p>
    <details onToggle={event => setDifferent(event.currentTarget.open)}><summary>Different quantities / expiry / damage</summary><p className="fab-register-help">These cases will use separate consumption, removal and supply entries when stock integration is enabled.</p></details>
    <label className="fab-register-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I confirm the quantities used and the replacement supplies placed in this box.</span></label>
    {different && <p className="fab-register-help">Different quantities must be reviewed separately; they must not be assumed to be consumption.</p>}
    <div className="form-actions"><Button variant="secondary" onClick={onClose}>Close preview</Button><Button disabled>Save replacement · coming next</Button></div>
  </RecordDialog>;
}

function DownloadRegister({ data, history, organisation, onClose }) {
  const today = registerToday();
  const [mode, setMode] = useState('month'), [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState(today.slice(0, 7) + '-01'), [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false);
  let period;
  try { period = reportPeriod(mode, month, from, to); } catch { /* Validation is presented on submit. */ }
  const suffix = mode === 'month' ? month : `${from}_to_${to}`;
  const filename = `First_Aid_Box_${boxCode(data.zone).replace(/[^a-zA-Z0-9_-]/g, '_')}_${suffix}.xlsx`;
  return <RecordDialog title="Download Excel" className="fab-register-dialog fab-register-download" trapFocus busy={busy} onClose={onClose}>
    <p className="fab-register-download-context"><strong>{data.zone.zone_name}</strong> · {boxCode(data.zone)}<br />{data.zone.location || 'Location not recorded'}</p>
    <form onSubmit={async event => {
      event.preventDefault(); if (lock.current) return;
      lock.current = true; setBusy(true); setError('');
      try {
        const selected = reportPeriod(mode, month, from, to);
        if (selected.to < data.zone.created_at?.slice(0, 10)) throw Error('This period is before the box was created.');
        const { registerWorkbook } = await import('./fab-register-workbook.js');
        const sheets = registerSheets({ inventory: data.inventory, history, zone: data.zone, organisation, period: selected, generated: new Date().toISOString() });
        const url = URL.createObjectURL(registerWorkbook(sheets));
        const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (failure) { setError(failure.message); }
      finally { lock.current = false; setBusy(false); }
    }}><fieldset disabled={busy}><legend className="sr-only">Register report period</legend>
      <Field label="Report period" value={mode} onChange={event => { setMode(event.target.value); setError(''); }}><option value="month">Month</option><option value="range">Date range / fortnight</option></Field>
      {mode === 'month' ? <Field label="Month" type="month" required min="1900-01" max={today.slice(0, 7)} value={month} onChange={event => { setMonth(event.target.value); setError(''); }} /> : <div className="fab-register-date-fields"><Field label="From date" type="date" required min="1900-01-01" max={to || today} value={from} onChange={event => { setFrom(event.target.value); setError(''); }} /><Field label="To date" type="date" required min={from || '1900-01-01'} max={today} value={to} onChange={event => { setTo(event.target.value); setError(''); }} /></div>}
      {period && <p className="fab-register-help">Activity from {dateOnly(period.from)} to {dateOnly(period.to)}{mode === 'month' && month === today.slice(0, 7) ? ' · current month to date' : ''}</p>}
      <div className="fab-register-workbook-list"><strong>Included in one workbook</strong><p><FileSpreadsheet size={18} aria-hidden="true" /><span>Box contents<small>Standard quantities, recorded balance, usable stock, expiry and refill shortfall</small></span></p><p><FileSpreadsheet size={18} aria-hidden="true" /><span>Replacement register<small>Dated completed supplies and period totals</small></span></p></div>
      <p className="fab-register-help">Balances use recorded movements through the period end. Project, holder and standard quantities use current saved details; historical versions are not available.</p>
      <p className="fab-register-filename">{filename}</p>
    </fieldset><Notice>{error}</Notice><div className="form-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button permission="fab:export" type="submit" disabled={busy} busy={busy}><Download size={16} aria-hidden="true" />Download .xlsx</Button></div></form>
  </RecordDialog>;
}

export function FABRegister({ api, data, blocked, onContents, onRefresh }) {
  const { session } = useOrganisationContext();
  const [state, setState] = useState({}), [exportOpen, setExportOpen] = useState(false), [preview, setPreview] = useState(false);
  const identity = JSON.stringify([session.organisation.id, session.user.id, api.sessionVersion, data.zone.id, data.zone.version]);
  useEffect(() => {
    let active = true;
    fetchRegisterHistory(api, data.zone.id, () => !active).then(async history => {
      if (!active || !history) return;
      const current = await api.request(`/fab/zones/${data.zone.id}/inventory`);
      if (!active) return;
      if (current.zone.version !== data.zone.version) throw Error('Stock changed while loading. Refresh the register before using these figures.');
      setState({ key: identity, history });
    }).catch(error => { if (active) setState({ key: identity, error: error.message }); });
    return () => { active = false; };
  }, [api, data.zone.id, data.zone.version, identity]);
  const loaded = state.key === identity;
  const rows = loaded && state.history ? registerRows(data.inventory, state.history) : null;
  return <section className="fab-register" aria-label="First Aid Box register">
    <div className="fab-register-toolbar"><div><h3>Register <small>{data.inventory.length} items</small></h3><p>Latest recorded supply for each item · current usable balance</p></div><div className="form-actions"><Button variant="secondary" aria-label="Refresh register" disabled={blocked} onClick={onRefresh}><RefreshCw size={16} aria-hidden="true" /></Button><Button permission="fab:export" variant="secondary" disabled={blocked || !rows} onClick={() => setExportOpen(true)}><Download size={16} aria-hidden="true" />Download Excel</Button><Button permission="fab:manage" disabled={blocked || !data.inventory.length} onClick={() => setPreview(true)}><Plus size={16} aria-hidden="true" />Record replacement</Button></div></div>
    <Notice>{loaded && state.error}</Notice>
    {(!loaded || !state.error) && !rows ? <Loading /> : rows && (rows.length ? <><TableScroll><table className="fab-register-table"><caption className="sr-only">First Aid Box register</caption><thead><tr>{['Item', 'Unit', 'Standard QTY', 'Available in box', 'Last supplied', 'Supply date', 'Pending refill', 'Status'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.template_id}><td data-label="Item"><Button variant="ghost" onClick={onContents}>{row.medicine_name}</Button>{row.expired_quantity > 0 && <small>{row.expired_quantity} expired units excluded from usable balance</small>}</td><td data-label="Unit">{row.unit}</td><td data-label="Standard QTY">{row.required_quantity}</td><td data-label="Available in box">{row.available_quantity}</td><td data-label="Last supplied">{row.lastQuantity ?? '—'}</td><td data-label="Supply date">{row.lastDate ? dateOnly(row.lastDate) : 'Not recorded'}</td><td data-label="Pending refill">{row.pending}</td><td data-label="Status"><StatusBadge tone={row.expired_quantity ? 'warning' : row.pending ? 'warning' : 'success'}>{row.pending ? 'Needs refill' : row.expired_quantity ? 'Check expiry' : row.available_quantity > row.required_quantity ? 'Above target' : 'At target'}</StatusBadge></td></tr>)}</tbody></table></TableScroll><p className="fab-register-help">Standard QTY is the required quantity. Last supplied totals completed supplies on the latest supply date. Pending refill is the shortfall against usable stock; it does not create a supply request.</p></> : <Empty title="No box items" description="Add the required items under Box contents to start this register." />)}
    <div className="fab-register-footer"><span>Earlier entries remain in Box history.</span><Button variant="ghost" disabled={blocked} onClick={onContents}>View detailed stock / expiry<ArrowRight size={16} aria-hidden="true" /></Button></div>
    {exportOpen && loaded && state.history && <DownloadRegister key={identity} data={data} history={state.history} organisation={session.organisation} onClose={() => setExportOpen(false)} />}
    {preview && <ReplacementPreview data={data} onClose={() => setPreview(false)} />}
  </section>;
}
