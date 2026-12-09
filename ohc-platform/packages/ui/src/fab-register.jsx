import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Plus, RefreshCw, FileSpreadsheet, ArrowRight, ChevronDown, X } from 'lucide-react';
import { Button, Empty, Field, Loading, Notice, StatusBadge, TableScroll } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { useOrganisationContext } from './access-context.jsx';
import { canAccess } from './access.js';
import { boxCode } from './fab-box-details.jsx';
import { dateOnly } from './worker-fields.jsx';
import { registerDetails, registerHeaders, registerRows, registerSheets, registerToday, reportPeriod } from './fab-register-data.js';
import './fab-register.css';

const displayItem = name => name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
function ReplacementPreview({ data, onClose }) {
  const [quantities, setQuantities] = useState({});
  const [date, setDate] = useState(registerToday);
  const [confirmed, setConfirmed] = useState(false);
  const [different, setDifferent] = useState(false);
  const [docked, setDocked] = useState(() => matchMedia('(min-width:1440px)').matches);
  const headingId = useId(), panel = useRef(null);
  useEffect(() => { const query = matchMedia('(min-width:1440px)'); const update = () => setDocked(query.matches); query.addEventListener('change', update); return () => query.removeEventListener('change', update); }, []);
  useEffect(() => { if (!docked) return; const previous = document.activeElement; panel.current?.querySelector('input')?.focus(); return () => { if (previous?.isConnected) previous.focus(); }; }, [docked]);
  const content = <>
    <p className="fab-register-stage" role="note">Entry preview — saving will be available when OHC dispensary integration is connected. These entries do not change stock.</p>
    <div className="fab-register-date-fields"><Field label="Replacement date" type="date" max={registerToday()} value={date} onChange={event => setDate(event.target.value)} /><Field label="Supplied from" value="OHC dispensary" readOnly /></div>
    <TableScroll><table className="fab-register-entry-table"><caption className="sr-only">Replacement entry preview</caption><thead><tr><th>Item</th><th>Standard QTY</th><th>Quantity to supply</th></tr></thead><tbody>{data.inventory.map(row => <tr key={row.template_id}><td>{displayItem(row.medicine_name)}</td><td>{row.required_quantity}</td><td><input aria-label={`Replacement quantity for ${row.medicine_name}`} type="number" min="0" max="1000000000" step="1" value={quantities[row.template_id] ?? 0} onChange={event => { setConfirmed(false); setQuantities({ ...quantities, [row.template_id]: event.target.value }); }} /></td></tr>)}</tbody></table></TableScroll>
    <p className="fab-register-help">Routine refill will record confirmed consumption and replenishment together. A request alone will not count as received stock.</p>
    <details onToggle={event => setDifferent(event.currentTarget.open)}><summary>Different quantities / expiry / damage</summary><p className="fab-register-help">These cases will use separate consumption, removal and supply entries when stock integration is enabled.</p></details>
    <label className="fab-register-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I confirm the quantities used and the replacement supplies placed in this box.</span></label>
    {different && <p className="fab-register-help">Different quantities must be reviewed separately; they must not be assumed to be consumption.</p>}
    <div className="form-actions"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled>Save replacement</Button></div>
  </>;
  return docked ? <section ref={panel} role="dialog" aria-modal="false" aria-labelledby={headingId} className="fab-replacement-preview" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}}><div className="fab-replacement-heading"><div><h2 id={headingId}>Record replacement</h2><p>{boxCode(data.zone)} · {data.zone.location || data.zone.zone_name}</p></div><Button variant="ghost" aria-label="Dismiss Record replacement" onClick={onClose}><X size={20} aria-hidden="true" /></Button></div>{content}</section> : <RecordDialog title="Record replacement" description={`${boxCode(data.zone)} · ${data.zone.location || data.zone.zone_name}`} className="fab-register-dialog fab-replacement-mobile" wide trapFocus onClose={onClose}>{content}</RecordDialog>;
}

function DownloadRegister({ data, history, organisation, selection, onSelection, onClose }) {
  const today = registerToday();
  const { mode, month, from, to } = selection;
  const change = (field, value) => { onSelection({ ...selection, [field]: value }); setError(''); };
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false);
  let period;
  try { period = reportPeriod(mode, month, from, to); } catch { /* Validation is presented on submit. */ }
  const suffix = mode === 'month' ? month : `${from}_to_${to}`;
  const filename = `First_Aid_Box_${boxCode(data.zone).replace(/[^a-zA-Z0-9_-]/g, '_')}_${suffix}.xlsx`;
  return <RecordDialog title="Download Excel" className="fab-register-dialog fab-register-download" trapFocus busy={busy} onClose={onClose}>
    <p className="fab-register-download-context"><strong>{data.zone.zone_name}</strong> · {boxCode(data.zone)}<br />{data.zone.location || ''}</p>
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
      <Field label="Report period" value={mode} onChange={event => { change('mode', event.target.value); }}><option value="month">Month</option><option value="range">Date range / fortnight</option></Field>
      {mode === 'month' ? <Field label="Month" type="month" required min="1900-01" max={today.slice(0, 7)} value={month} onChange={event => { change('month', event.target.value); }} /> : <div className="fab-register-date-fields"><Field label="From date" type="date" required min="1900-01-01" max={to || today} value={from} onChange={event => { change('from', event.target.value); }} /><Field label="To date" type="date" required min={from || '1900-01-01'} max={today} value={to} onChange={event => { change('to', event.target.value); }} /></div>}
      {period && <p className="fab-register-help">Activity from {dateOnly(period.from)} to {dateOnly(period.to)}{mode === 'month' && month === today.slice(0, 7) ? ' · current month to date' : ''}</p>}
      <div className="fab-register-workbook-list"><strong>Included in one workbook</strong><p><FileSpreadsheet size={18} aria-hidden="true" /><span>Box contents<small>Items, category, expiry, unit, standard quantity and latest check / replacement date</small></span></p><p><FileSpreadsheet size={18} aria-hidden="true" /><span>Replacement register<small>Dated completed supplies and period totals</small></span></p></div>
      <p className="fab-register-help">QTY is the standard required quantity. Project, holder and standard quantities use current saved details. Check and replacement dates come from saved activity.</p>
      <p className="fab-register-filename">{filename}</p>
    </fieldset><Notice>{error}</Notice><div className="form-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button permission="fab:export" type="submit" disabled={busy} busy={busy}><Download size={16} aria-hidden="true" />Download .xlsx</Button></div></form>
  </RecordDialog>;
}

export function FABRegister({ api, data, blocked, onHistory, onEditQuantity, onRefresh, onChooseBox, actionsTarget, replacementTarget, onPreviewChange }) {
  const { session } = useOrganisationContext();
  const [state, setState] = useState({}), [exportOpen, setExportOpen] = useState(false), [preview, setPreview] = useState(false);
  const [selection, setSelection] = useState(() => { const today = registerToday(); return {mode:'month',month:today.slice(0,7),from:today.slice(0,7)+'-01',to:today}; });
  const [selectedItem, setSelectedItem] = useState(null);
  useEffect(() => () => onPreviewChange(false), [onPreviewChange]);
  const closePreview = () => { setPreview(false); onPreviewChange(false); };
  const identity = JSON.stringify([session.organisation.id, session.user.id, api.sessionVersion, data.zone.id, data.zone.version]);
  const canReadCatalogue = canAccess(session, 'catalogue:read');
  useEffect(() => {
    let active = true;
    registerDetails(api, data, canReadCatalogue, () => !active).then(async details => {
      if (!active || !details) return;
      const current = await api.request(`/fab/zones/${data.zone.id}/inventory`);
      if (!active) return;
      if (current.zone.version !== data.zone.version) throw Error('Stock changed while loading. Refresh the register before using these figures.');
      setState({ key: identity, ...details });
    }).catch(error => { if (active) setState({ key: identity, error: error.message }); });
    return () => { active = false; };
  }, [api, data, identity, canReadCatalogue]);
  const loaded = state.key === identity;
  const rows = loaded && state.history ? registerRows(state.inventory, state.history) : null;
  const selected = rows?.find(row => row.template_id===selectedItem) || rows?.filter(row => row.lastDate).sort((a,b)=>b.lastDate.localeCompare(a.lastDate))[0];
  const actions = <><Button permission="fab:export" variant="secondary" disabled={blocked || !rows} onClick={() => setExportOpen(true)}><Download size={16} aria-hidden="true" />Download Excel</Button><Button permission="fab:manage" disabled={blocked || !data.inventory.length} onClick={() => {setPreview(true);onPreviewChange(true);}}><Plus size={16} aria-hidden="true" />Record replacement</Button></>;
  return <section className="fab-register fab-approved-register" aria-label="First Aid Box register">
    {actionsTarget && createPortal(actions, actionsTarget)}
    <div className="fab-approved-filters">
      <div className="field fab-approved-box-choice"><span>Box</span><Button variant="secondary" disabled={blocked} aria-label="Choose box" onClick={onChooseBox}>{data.zone.zone_name}<ChevronDown size={16} aria-hidden="true" /></Button></div>
      <Field label="Report period" value={selection.mode} onChange={event=>setSelection({...selection,mode:event.target.value})}><option value="month">Month</option><option value="range">Date range / fortnight</option></Field>
      {selection.mode==='month' ? <Field label="Month" type="month" min="1900-01" max={registerToday().slice(0,7)} value={selection.month} onChange={event=>setSelection({...selection,month:event.target.value})}/> : <><Field label="From date" type="date" min="1900-01-01" max={selection.to} value={selection.from} onChange={event=>setSelection({...selection,from:event.target.value})}/><Field label="To date" type="date" min={selection.from} max={registerToday()} value={selection.to} onChange={event=>setSelection({...selection,to:event.target.value})}/></>}
    </div>
    <div className="fab-register-sheet-heading"><h3>Register</h3><span>{data.inventory.length} items<Button variant="ghost" aria-label="Refresh register" disabled={blocked} onClick={onRefresh}><RefreshCw size={16} aria-hidden="true" /></Button></span></div>
    <Notice>{loaded && state.error}</Notice>
    {(!loaded || !state.error) && !rows ? <Loading /> : rows && (rows.length ? <><TableScroll><table className="fab-register-table"><caption className="sr-only">First Aid Box register</caption><thead><tr>{registerHeaders.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map((row,index) => <tr key={row.template_id} data-selected={selected?.template_id===row.template_id}><td data-label="S.NO.">{index+1}</td><td data-label="ITEM"><Button variant="ghost" onClick={()=>setSelectedItem(row.template_id)}>{displayItem(row.medicine_name)}</Button></td><td data-label="CATEGORY">{row.category || ''}</td><td data-label="EXPIRY DATE">{row.expiryDates.map(dateOnly).join('; ')}</td><td data-label="UNIT">{row.unit}</td><td data-label="QTY">{row.required_quantity}</td><td data-label="DATE ON WHICH LAST-CHECKED/ REPLACED">{row.checkedDate ? dateOnly(row.checkedDate) : ''}</td></tr>)}</tbody></table></TableScroll><p className="fab-register-help">QTY is the standard required quantity. Only the latest saved check or replacement date is shown. Select an item to see its latest supply and balance.</p></> : <Empty title="No box items" description="Use Add item in More actions to set the required items for this register." />)}
    {selected && <div className="fab-approved-selected"><strong>Latest supply{selected.lastDate ? ` · ${dateOnly(selected.lastDate)}` : ''}</strong><p>{displayItem(selected.medicine_name)} · Last supplied {selected.lastQuantity ?? ''} · Balance {selected.available_quantity} · Pending refill {selected.pending}</p><Button permission="fab:manage" variant="ghost" disabled={blocked} onClick={()=>onEditQuantity(selected)}>Edit standard quantity</Button></div>}
    <div className="fab-register-footer"><span>Earlier entries remain in History.</span><Button variant="ghost" disabled={blocked} onClick={onHistory}>View history<ArrowRight size={16} aria-hidden="true" /></Button></div>
    {exportOpen && loaded && state.history && <DownloadRegister key={identity} data={{...data,inventory:state.inventory}} history={state.history} organisation={session.organisation} selection={selection} onSelection={setSelection} onClose={() => setExportOpen(false)} />}
    {preview && replacementTarget && createPortal(<ReplacementPreview data={data} onClose={closePreview} />, replacementTarget)}
  </section>;
}
