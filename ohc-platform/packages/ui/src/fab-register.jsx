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
function ReplacementPreview({ api, data, onClose, onSaved }) {
  const [quantities, setQuantities] = useState(() => Object.fromEntries(data.inventory.map(row => [row.template_id, { used: '0', supplied: '0' }])));
  const [date, setDate] = useState(registerToday);
  const [confirmed, setConfirmed] = useState(false);
  const [different, setDifferent] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false);
  const [docked, setDocked] = useState(() => matchMedia('(min-width:1440px)').matches);
  const headingId = useId(), panel = useRef(null);
  useEffect(() => { const query = matchMedia('(min-width:1440px)'); const update = () => setDocked(query.matches); query.addEventListener('change', update); return () => query.removeEventListener('change', update); }, []);
  useEffect(() => { if (!docked) return; const previous = document.activeElement; panel.current?.querySelector('input')?.focus(); return () => { if (previous?.isConnected) previous.focus(); }; }, [docked]);
  const setLine = (id, field, value) => { setConfirmed(false); setError(''); setQuantities(current => ({ ...current, [id]: { ...current[id], [field]: value } })); };
  const lines = data.inventory.map(row => ({ template_id: row.template_id, used_quantity: Number(quantities[row.template_id]?.used || 0), supplied_quantity: Number(quantities[row.template_id]?.supplied || 0) })).filter(row => row.used_quantity || row.supplied_quantity);
  const equal = lines.every(row => row.used_quantity === row.supplied_quantity);
  const content = <form onSubmit={async event => {
    event.preventDefault(); if (lock.current || !lines.length || !confirmed) return;
    lock.current = true; setBusy(true); setError('');
    try { await api.post(`/fab/zones/${data.zone.id}/replacement`, { request_key: crypto.randomUUID(), zone_version: data.zone.version, items: lines, mode: equal ? 'replacement' : 'different', effective_date: date, confirmed, note }); onSaved(); }
    catch (failure) { setError(failure.message); }
    finally { lock.current = false; setBusy(false); }
  }}>
    <p className="fab-register-stage" role="note">Enter quantities actually used and physically supplied. Saving updates this location’s balance and deducts supplied items from central OHC stock.</p>
    <div className="fab-register-date-fields"><Field label="Entry date" type="date" max={registerToday()} value={date} onChange={event => setDate(event.target.value)} /><Field label="Supplied from" value="OHC dispensary" readOnly /></div>
    <TableScroll><table className="fab-register-entry-table"><caption className="sr-only">Confirm used and supplied quantities</caption><thead><tr><th>Item</th><th>Standard QTY</th><th>Current balance</th><th>Used</th><th>Supplied</th><th>After entry</th><th>Central available</th></tr></thead><tbody>{data.inventory.map(row => { const line = quantities[row.template_id] || {used:'0',supplied:'0'}; const used = Math.max(0,Number(line.used)||0), supplied = Math.max(0,Number(line.supplied)||0); return <tr key={row.template_id}><td>{displayItem(row.medicine_name)}</td><td>{row.required_quantity}</td><td>{row.available_quantity}</td><td><input aria-label={`Quantity used for ${row.medicine_name}`} type="number" min="0" max={row.available_quantity} step="1" value={line.used} onChange={event => setLine(row.template_id,'used',event.target.value)} /></td><td><input aria-label={`Quantity supplied for ${row.medicine_name}`} type="number" min="0" max="1000000000" step="1" value={line.supplied} onChange={event => setLine(row.template_id,'supplied',event.target.value)} /></td><td>{row.available_quantity-used+supplied}{row.available_quantity-used+supplied < row.required_quantity ? <small> · {row.required_quantity-(row.available_quantity-used+supplied)} pending</small> : null}</td><td>{row.central_available}</td></tr>; })}</tbody></table></TableScroll>
    <p className="fab-register-help">Routine replacement uses equal quantities: used = supplied. If the OHC store cannot cover the full amount, enter the amount actually supplied; the remaining quantity stays pending. The save is all-or-nothing.</p>
    <details open={different} onToggle={event => setDifferent(event.currentTarget.open)}><summary>Different quantities / expiry / damage</summary><p className="fab-register-help">Use separate Used and Supplied values when they differ. Expired or damaged items should be reported in the note; they are not counted as used in this entry.</p><Field label="Note (optional)" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></details>
    <label className="fab-register-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /><span>I confirm the quantities used and supplies physically placed in this location.</span></label>
    <Notice>{error}</Notice><div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || !lines.length || !confirmed} busy={busy}>Save confirmed entry</Button></div>
  </form>;
  return docked ? <section ref={panel} role="dialog" aria-modal="false" aria-labelledby={headingId} className="fab-replacement-preview" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}}}><div className="fab-replacement-heading"><div><h2 id={headingId}>Record replacement</h2><p>{boxCode(data.zone)} · {data.zone.location || data.zone.zone_name}</p></div><Button variant="ghost" aria-label="Dismiss Record replacement" onClick={onClose}><X size={20} aria-hidden="true" /></Button></div>{content}</section> : <RecordDialog title="Record replacement" description={`${boxCode(data.zone)} · ${data.zone.location || data.zone.zone_name}`} className="fab-register-dialog fab-replacement-mobile" wide trapFocus busy={busy} onClose={onClose}>{content}</RecordDialog>;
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
  const compact = !data.zone.destination_type || data.zone.destination_type === 'first_aid_box';
  const [state, setState] = useState({}), [exportOpen, setExportOpen] = useState(false), [preview, setPreview] = useState(false);
  const [selection, setSelection] = useState(() => { const today = registerToday(); return {mode:'month',month:today.slice(0,7),from:today.slice(0,7)+'-01',to:today}; });
  const [selectedItem, setSelectedItem] = useState(null);
  const [pendingOnly, setPendingOnly] = useState(false);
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
  const selected = rows?.find(row => row.template_id===selectedItem);
  const legacySelection = !compact && (selected || rows?.filter(row => row.lastDate).sort((a,b)=>b.lastDate.localeCompare(a.lastDate))[0]);
  const shown = compact && pendingOnly ? rows?.filter(row => row.pending > 0) : rows;
  const actions = <><Button permission="fab:export" variant="secondary" className="fab-register-export" aria-label="Download Excel" title="Download Excel" disabled={blocked || !rows} onClick={() => setExportOpen(true)}><Download size={16} aria-hidden="true" /><span>Download Excel</span></Button><Button permission="fab:manage" disabled={blocked || !data.inventory.length} onClick={() => {setPreview(true);onPreviewChange(true);}}><Plus size={16} aria-hidden="true" />Record replacement</Button></>;
  return <section className={`fab-register fab-approved-register${compact ? ' fab-register-compact' : ''}`} aria-label="First Aid Box register">
    {actionsTarget && createPortal(actions, actionsTarget)}
    {compact ? <div className="fab-register-filter-bar">
      <span role="status">{shown && `${shown.length} ${shown.length === 1 ? 'item' : 'items'}`}</span>
      <label><input type="checkbox" checked={pendingOnly} onChange={event => setPendingOnly(event.target.checked)} />Pending refills only</label>
    </div> : <>
    <div className="fab-approved-filters">
      <div className="field fab-approved-box-choice"><span>Box</span><Button variant="secondary" disabled={blocked} aria-label="Choose box" onClick={onChooseBox}>{data.zone.zone_name}<ChevronDown size={16} aria-hidden="true" /></Button></div>
      <Field label="Report period" value={selection.mode} onChange={event=>setSelection({...selection,mode:event.target.value})}><option value="month">Month</option><option value="range">Date range / fortnight</option></Field>
      {selection.mode==='month' ? <Field label="Month" type="month" min="1900-01" max={registerToday().slice(0,7)} value={selection.month} onChange={event=>setSelection({...selection,month:event.target.value})}/> : <><Field label="From date" type="date" min="1900-01-01" max={selection.to} value={selection.from} onChange={event=>setSelection({...selection,from:event.target.value})}/><Field label="To date" type="date" min={selection.from} max={registerToday()} value={selection.to} onChange={event=>setSelection({...selection,to:event.target.value})}/></>}
    </div>
    <div className="fab-register-sheet-heading"><h3>Register</h3><span>{data.inventory.length} items<Button variant="ghost" aria-label="Refresh register" disabled={blocked} onClick={onRefresh}><RefreshCw size={16} aria-hidden="true" /></Button></span></div>
    </>}
    <Notice>{loaded && state.error}</Notice>
    {loaded && state.error && compact && <Button variant="secondary" disabled={blocked} onClick={onRefresh}>Retry register</Button>}
    {(!loaded || !state.error) && !rows ? <Loading /> : shown && (shown.length ? compact ?
      <TableScroll><table className="fab-register-current-table" role="table">
        <caption className="sr-only">First Aid Box register</caption>
        <thead><tr>{['Item','Standard qty','Latest supply','Pending refill'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{shown.map(row => <tr key={row.template_id}>
          <th scope="row" className="fab-register-item"><Button variant="ghost" aria-label={`Details for ${displayItem(row.medicine_name)}`} onClick={()=>setSelectedItem(row.template_id)}>{displayItem(row.medicine_name)}</Button></th>
          <td data-label="Standard qty">{row.required_quantity} <small>{row.unit}</small></td>
          <td data-label="Latest supply">{row.lastDate ? <><strong>{row.lastQuantity} <small>{row.unit}</small></strong><time dateTime={row.lastDate}>{dateOnly(row.lastDate)}</time></> : '—'}</td>
          <td data-label="Pending refill">{row.pending > 0 ? <StatusBadge tone="warning">{row.pending} {row.unit}</StatusBadge> : '—'}</td>
        </tr>)}</tbody>
      </table></TableScroll> :
      <><TableScroll><table className="fab-register-table"><caption className="sr-only">First Aid Box register</caption><thead><tr>{registerHeaders.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.map((row,index) => <tr key={row.template_id} data-selected={legacySelection?.template_id===row.template_id}><td data-label="S.NO.">{index+1}</td><td data-label="ITEM"><Button variant="ghost" onClick={()=>setSelectedItem(row.template_id)}>{displayItem(row.medicine_name)}</Button></td><td data-label="CATEGORY">{row.category || ''}</td><td data-label="EXPIRY DATE">{row.expiryDates.map(dateOnly).join('; ')}</td><td data-label="UNIT">{row.unit}</td><td data-label="QTY">{row.required_quantity}</td><td data-label="DATE ON WHICH LAST-CHECKED/ REPLACED">{row.checkedDate ? dateOnly(row.checkedDate) : ''}</td></tr>)}</tbody></table></TableScroll><p className="fab-register-help">QTY is the standard required quantity. Only the latest saved check or replacement date is shown. Select an item to see its latest supply and balance.</p></>
      : rows.length ? <Empty title="No pending refills" description="Every item meets its standard quantity." /> : <Empty title="No box items" description="Use Add item in More actions to set the required items for this register." />)}
    {compact && selected && <RecordDialog title={displayItem(selected.medicine_name)} className="fab-register-dialog fab-register-item-dialog" onClose={()=>setSelectedItem(null)} trapFocus>
      <dl>
        {selected.category && <><dt>Category</dt><dd>{selected.category}</dd></>}
        <dt>Usable stock</dt><dd>{selected.available_quantity} {selected.unit}</dd>
        {selected.expiryDates.length > 0 && <><dt>Expiry dates</dt><dd>{selected.expiryDates.map(dateOnly).join('; ')}</dd></>}
        {selected.checkedDate && <><dt>Last checked or replaced</dt><dd>{dateOnly(selected.checkedDate)}</dd></>}
      </dl>
      <div className="form-actions"><Button permission="fab:manage" variant="secondary" disabled={blocked} onClick={()=>{setSelectedItem(null);onEditQuantity(selected);}}>Edit standard quantity</Button></div>
    </RecordDialog>}
    {legacySelection && <div className="fab-approved-selected"><strong>Latest supply{legacySelection.lastDate ? ` · ${dateOnly(legacySelection.lastDate)}` : ''}</strong><p>{displayItem(legacySelection.medicine_name)} · Last supplied {legacySelection.lastQuantity ?? ''} · Balance {legacySelection.available_quantity} · Pending refill {legacySelection.pending}</p><Button permission="fab:manage" variant="ghost" disabled={blocked} onClick={()=>onEditQuantity(legacySelection)}>Edit standard quantity</Button></div>}
    {!compact && <div className="fab-register-footer"><span>Earlier entries remain in History.</span><Button variant="ghost" disabled={blocked} onClick={onHistory}>View history<ArrowRight size={16} aria-hidden="true" /></Button></div>}
    {exportOpen && loaded && state.history && <DownloadRegister key={identity} data={{...data,inventory:state.inventory}} history={state.history} organisation={session.organisation} selection={selection} onSelection={setSelection} onClose={() => setExportOpen(false)} />}
    {preview && replacementTarget && createPortal(<ReplacementPreview api={api} data={data} onClose={closePreview} onSaved={()=>{closePreview();onRefresh();}} />, replacementTarget)}
  </section>;
}
