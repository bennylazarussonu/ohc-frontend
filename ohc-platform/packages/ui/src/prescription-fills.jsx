import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { canAccess } from './access.js';
import { useOrganisationContext } from './access-context.jsx';
import { Button, Empty, Field, Loading, Notice, Pagination, SurfacePanel, TableScroll } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';
import { prescriptionAllocation } from './prescription-allocation.js';
import './prescription-fills.css';

const base = '/dispensing/prescriptions';
const ReviewOPD = lazy(() => import('./opd.jsx').then(module => ({ default: module.OPDRecord })));
function suggestedUnits(row, option) {
  const units = Math.min(row.outstanding_units ?? 0, option?.available_units ?? 0);
  return units > 0 ? String(units) : '';
}
function mergeFields(previous, rows) {
  return Object.fromEntries(rows.map(row => {
    const prior = previous[row.id];
    const option = row.stock_options.find(value => value.id === prior?.option) || row.stock_options.find(value => value.brand === row.brand) || row.stock_options[0];
    return [row.id, { option: option?.id || '', units: prior?.unitsEdited ? prior.units : suggestedUnits(row, option), unitsEdited: prior?.unitsEdited || false, total: prior?.total ?? (row.target_units ? String(row.target_units) : '') }];
  }));
}
function selectedFields(previous, rows, selectedIds, requestedQuantities) {
  const fields = mergeFields(previous, rows);
  if (requestedQuantities) {
    for (const row of rows) {
      const request = requestedQuantities.find(value => value.prescription_id === row.id && value.medicine_id === row.medicine_id);
      fields[row.id] = { ...fields[row.id], units: request ? previous[row.id]?.unitsEdited ? previous[row.id].units : String(request.units) : '', unitsEdited: true };
    }
    return fields;
  }
  if (!selectedIds) return fields;
  for (const row of rows) if (!selectedIds.includes(row.medicine_id)) fields[row.id] = { ...fields[row.id], units: '', unitsEdited: true };
  return fields;
}

function FillDialog({ api, draft, setDraft, onClose, onNext, onSaved, onTargetSaved, onBusyChange, selectedMedicineIds, requestedQuantities }) {
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const savedSummary = useRef(null);
  useEffect(() => {
    if (!draft.receipt || !savedSummary.current) return;
    savedSummary.current.focus({ preventScroll: true });
    const dialog = savedSummary.current.closest('dialog');
    if (dialog) dialog.scrollTop = 0;
  }, [draft.receipt]);
  useEffect(() => {
    if (draft.preview || draft.loadError) return;
    let current = true;
    api.request(`${base}/${draft.id}`).then(preview => { if (current) setDraft(value => ({ ...value, preview, fields: selectedFields(value.fields, preview.rows, selectedMedicineIds, value.receipt && requestedQuantities ? [] : requestedQuantities) })); })
      .catch(error => { if (current) setDraft(value => ({ ...value, loadError: error.message })); });
    return () => { current = false; };
  }, [api, draft.id, draft.preview, draft.loadError, draft.selectedMedicineIds, selectedMedicineIds, requestedQuantities, setDraft]);
  const working = value => { setBusy(value); onBusyChange?.(value); };
  const reload = async () => {
    if (lock.current || draft.uncertain) return;
    lock.current = true; working(true);
    try { const preview = await api.request(`${base}/${draft.id}`); setDraft(value => ({ ...value, preview, error: '', fields: selectedFields(value.fields, preview.rows, selectedMedicineIds, value.receipt && requestedQuantities ? [] : requestedQuantities) })); }
    catch (e) { setDraft(value => ({ ...value, error: e.message })); }
    finally { lock.current = false; working(false); }
  };
  const change = (id, key, value) => setDraft(current => {
    const field = { ...current.fields[id], [key]: value };
    if (key === 'units') field.unitsEdited = true;
    if (key === 'option' && !field.unitsEdited) {
      const row = current.preview.rows.find(row => row.id === id);
      field.units = suggestedUnits(row, row.stock_options.find(option => option.id === value));
    }
    return { ...current, fields: { ...current.fields, [id]: field } };
  });
  const saveTarget = async (row, recover = false) => {
    if (lock.current) return;
    const data = recover ? draft.lastAttempt : { request_key: draft.requestKey, opd_version: draft.preview.version, worker_version: draft.preview.worker_version, prescription_id: row.id, target_units: Number(draft.fields[row.id].total) };
    if (!Number.isInteger(data.target_units) || data.target_units < 1 || data.target_units > 1000000000) { setDraft(value => ({ ...value, error: 'Enter a positive whole intended total.' })); return; }
    lock.current = true; working(true);
    try {
      await api.post(`${base}/${draft.id}/target`, data);
      setDraft(value => ({ ...value, preview: null, loadError: '', error: '', uncertain: false, lastAttempt: null, operation: null, requestKey: crypto.randomUUID(), message: 'Intended total saved.' }));
      onTargetSaved();
    } catch (e) { setDraft(value => ({ ...value, error: e.message, lastAttempt: data, operation: 'target', uncertain: !e.status || e.status >= 500 })); }
    finally { lock.current = false; working(false); }
  };
  const submit = async recover => {
    if (recover && draft.operation === 'target') { await saveTarget(null, true); return; }
    if (lock.current) return;
    let data = draft.lastAttempt;
    if (!recover) {
      const items = [];
      for (const row of draft.preview.rows) {
        const field = draft.fields[row.id];
        const option = row.stock_options.find(value => value.id === field.option);
        if (!option || row.outstanding_units === 0 || !field.units) continue;
        const units = Number(field.units);
        if (!Number.isInteger(units) || units < 1) { setDraft(value => ({ ...value, error: 'Enter positive whole quantities for selected medicines.' })); return; }
        const remaining = row.outstanding_units ?? (field.total ? Math.max(0, Number(field.total) - row.supplied_units) : Infinity);
        if (units > Math.min(option.available_units, remaining)) { setDraft(value => ({ ...value, error: 'Quantity exceeds the current remaining balance or available stock. Enter a smaller quantity.' })); return; }
        const item = { prescription_id: row.id, units, batches: option.batches };
        if (row.manual_target && row.target_units === null) item.target_units = Number(field.total);
        items.push(item);
      }
      if (!items.length) { setDraft(value => ({ ...value, error: 'Enter at least one quantity to dispense.' })); return; }
      data = { request_key: draft.requestKey, opd_version: draft.preview.version, worker_version: draft.preview.worker_version, items };
    }
    lock.current = true; working(true); setDraft(value => ({ ...value, error: '' }));
    try { const result = await api.post(`${base}/${draft.id}/fill`, data); onSaved(result); }
    catch (e) { setDraft(value => ({ ...value, error: e.message, lastAttempt: data, operation: 'fill', uncertain: !e.status || e.status >= 500 })); }
    finally { lock.current = false; working(false); }
  };
  const preview = draft.preview;
  const context = preview || draft.previousPreview;
  const eligible = preview?.worker_available && preview.rows.some(row => row.stock_options.length && row.outstanding_units !== 0);
  return <RecordDialog title="Fill Prescription" className="prescription-fill-dialog" wide busy={busy} onClose={onClose}>
    {context && <div className="prescription-fill-summary"><strong>{context.worker.name}</strong><span className="cell-subtitle">{context.worker.employee_id || ''}{context.worker.employee_id ? ' · ' : ''}OPD {context.number} · {dateOnly(context.encounter_date)}</span></div>}
    {draft.receipt && <section ref={savedSummary} tabIndex={-1} className="prescription-supply-result" aria-label="Supply saved" role="status"><strong>Supply saved · Entry {draft.receipt.number}</strong>{(draft.receipt.items || []).map((item, index) => <span key={`${item.batch_id}:${index}`}>{item.item_name}{item.brand ? ` · ${item.brand}` : ''} · {item.units} units supplied · Batch {item.batch_number}</span>)}<span>{!preview ? (draft.loadError ? 'Supply saved. Retry to load the remaining balance.' : 'Refreshing the remaining balance…') : preview.status === 'COMPLETE' ? 'Prescription fully supplied. No balance remaining.' : 'The remaining quantities below are still pending.'}</span></section>}
    {draft.loadError ? <><Notice>{draft.receipt ? `Supply is saved, but the remaining balance could not be refreshed. ${draft.loadError}` : draft.loadError}</Notice><Button variant="secondary" onClick={() => setDraft(value => ({ ...value, loadError: '' }))}>Retry prescription preview</Button></> : !preview ? <Loading /> : <>
      {preview.complaint && <p className="section-note">Presenting complaint: {preview.complaint}</p>}
      {!preview.worker_available && <Notice>The Worker is no longer available in the register. Ask an administrator to review the encounter before dispensing.</Notice>}
      <p className="section-note">{draft.reviewOnly ? 'Saved prescription balance · quantities are refreshed from the stock record.' : 'Check the quantity and batches, or enter a smaller amount. Any balance stays pending. For as-needed directions, confirm the total first.'}</p>
      <form onSubmit={event => { event.preventDefault(); submit(false); }}><Notice success>{draft.message}</Notice><fieldset className="worker-fieldset" disabled={busy || draft.uncertain || draft.reviewOnly}><legend className="sr-only">Prescription fill quantities</legend>
        <TableScroll><table className="prescription-fill-table" role="table"><caption className="sr-only">Prescription stock and outstanding quantities</caption><thead><tr>{['Medicine', 'Frequency / days', 'Prescribed', 'Supplied', 'Remaining', 'Stock / brand', 'Supply now'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{preview.rows.map((row, index) => {
          const field = draft.fields[row.id]; const option = row.stock_options.find(value => value.id === field.option);
          const remaining = row.outstanding_units ?? (field.total ? Math.max(0, Number(field.total) - row.supplied_units) : null);
          const maximum = Math.min(option?.available_units || 0, remaining ?? Infinity);
          const allocation = prescriptionAllocation(option, field.units);
          return <tr key={row.id}><td><strong>{row.medicine_name}</strong><span className="cell-subtitle">{row.route_of_administration || 'Route not recorded'}</span>{row.issue === 'CATALOGUE_LINK_REQUIRED' ? <p className="section-note">Ask the Doctor to select this medicine from the medicine list in OPD before dispensing.</p> : !option ? <span className="cell-subtitle">Out of stock</span> : null}{row.excess_supplied_units > 0 && <span className="cell-subtitle">Previously supplied exceeds the amended total by {row.excess_supplied_units} units.</span>}</td><td>{row.dose != null && <span className="cell-subtitle">Dose {row.dose} {row.dose_unit}</span>}{row.instructions && <span className="cell-subtitle">{row.instructions}</span>}{row.frequency || 'Not recorded'}<span className="cell-subtitle">{row.days ? `${row.days} days` : 'Days not recorded'}</span></td><td data-label="Prescribed">{row.manual_target && row.target_units === null && !draft.reviewOnly ? <><input aria-label={`Total intended quantity for medicine ${index + 1}`} type="number" min="1" max="1000000000" step="1" value={field.total} required={Boolean(field.units && option)} onChange={event => change(row.id, 'total', event.target.value)} /><Button permission="dispense:fill" variant="secondary" disabled={!preview.worker_available} onClick={() => saveTarget(row)}>Save intended total for medicine {index + 1}</Button></> : row.target_units ?? 'Not recorded'}</td><td data-label="Given">{row.supplied_units}</td><td data-label="Pending">{row.outstanding_units ?? (field.total ? remaining : 'Total required')}</td><td data-label="Stock / brand">{row.stock_options.length ? <select aria-label={`Stock option for medicine ${index + 1}`} aria-describedby={`prescription-stock-${row.id}`} value={field.option} disabled={row.outstanding_units === 0} onChange={event => change(row.id, 'option', event.target.value)}>{row.stock_options.map(value => <option key={value.id} value={value.id}>{value.brand || 'No brand'} · {value.available_units} available</option>)}</select> : 'Unavailable'}{option && <div id={`prescription-stock-${row.id}`} className="prescription-stock-summary" role="status"><strong>{option.brand || 'No brand recorded'}</strong><span>{option.available_units} units available</span></div>}{!draft.reviewOnly && allocation.length > 0 && <details open={allocation.length <= 2} aria-label={`Batch allocation for medicine ${index + 1}`}><summary>{allocation.length} {allocation.length === 1 ? 'batch' : 'batches'} · earliest expiry first</summary>{allocation.map(batch => <span className="cell-subtitle" key={batch.batch_id}>{batch.manufacturer_batch || `Batch ${batch.number}`} · {batch.expiry_date ? dateOnly(batch.expiry_date) : 'No expiry recorded'} · {batch.quantity} units · ₹{Number(batch.per_unit_cost).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/unit</span>)}</details>}</td><td data-label="Give now">{draft.reviewOnly ? (row.outstanding_units === 0 ? 'Complete' : '—') : option && row.outstanding_units !== 0 ? <input aria-label={`Units to dispense for medicine ${index + 1}`} type="number" min="1" max={maximum} step="1" value={field.units} onChange={event => change(row.id, 'units', event.target.value)} /> : row.outstanding_units === 0 ? 'Complete' : '—'}{!draft.reviewOnly && option && remaining !== null && row.outstanding_units !== 0 && Number.isInteger(Number(field.units)) && Number(field.units) > 0 && Number(field.units) <= maximum && <span className="cell-subtitle">After supply: {Math.max(0, remaining - Number(field.units))} outstanding</span>}</td></tr>;
        })}</tbody></table></TableScroll>
      </fieldset><Notice>{draft.error}</Notice>{draft.uncertain && <p className="section-note">Save could not be confirmed. Use Confirm dispensing save before editing. Your entries are kept.</p>}<div className="form-actions">{draft.reviewOnly ? <>{preview.status !== 'COMPLETE' && <Button permission="dispense:fill" disabled={busy || !eligible} onClick={() => setDraft(value => ({ ...value, reviewOnly: false }))}>Continue supply</Button>}<Button variant="secondary" disabled={busy} onClick={reload}>Refresh remaining balance</Button><Button variant={preview.status === "COMPLETE" ? "primary" : "secondary"} disabled={busy} onClick={onNext}>Next worker</Button></> : draft.uncertain ? <Button permission="dispense:fill" disabled={busy} busy={busy} onClick={() => submit(true)}>Confirm dispensing save</Button> : <><Button permission="dispense:fill" type="submit" disabled={busy || !eligible} busy={busy}>Dispense</Button><Button variant="secondary" disabled={busy} onClick={reload}>Reload prescription and stock</Button></>}<Button variant="secondary" disabled={busy} onClick={onClose}>Close</Button></div></form>
    </>}
  </RecordDialog>;
}

const noMedicines = [];
export function PrescriptionQuickFill(props) {
  return <ReviewedQuickFill key={JSON.stringify([props.record.id, props.medicineIds, props.requestedQuantities])} {...props} />;
}
function ReviewedQuickFill(props) {
  const { session } = useOrganisationContext();
  const [record, setRecord] = useState(props.record);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState('');
  const reload = async () => {
    try { setRecord(await props.api.request(`/opd/${record.id}`)); setReviewing(false); }
    catch (e) { setError(e.message); setReviewing(false); }
  };
  if (record.data_context !== 'classroom') return <QuickFillSession {...props} record={record} onClose={() => props.onClose(record)} />;
  if (reviewing) return <Suspense fallback={<Loading />}><ReviewOPD api={props.api} session={session} target={{ id: record.id, edit: true }} onClose={() => setReviewing(false)} onSaved={reload} /></Suspense>;
  const canReview = session && ['ADMIN', 'DOCTOR'].includes(session.user.role) && canAccess(session, 'opd:update') && canAccess(session, 'opd:complete');
  return <RecordDialog title="Review consultation before dispensing" onClose={props.onClose}>
    <p><strong>{record.worker?.name}</strong> · OPD {record.number}</p>
    <p>This consultation is saved as sample data. A Doctor or Administrator can verify the patient's observations and prescription, then save it for clinical use.</p>
    <Notice>{error}</Notice>
    <div className="worker-actions">{canReview ? <Button onClick={() => setReviewing(true)}>Review consultation</Button> : <p>Ask your Doctor or Administrator to review this OPD.</p>}<Button variant="secondary" onClick={props.onClose}>Close</Button></div>
  </RecordDialog>;
}
function QuickFillSession({ api, record, medicineIds, requestedQuantities, onClose, onSaved }) {
  const selectedMedicineIds = medicineIds || noMedicines;
  const [draft,setDraft] = useState({ id:record.id, requestKey:crypto.randomUUID(), preview:null, fields:{}, loadError:'', error:'', uncertain:false, lastAttempt:null, selectedMedicineIds });
  return <FillDialog api={api} draft={draft} setDraft={setDraft} selectedMedicineIds={selectedMedicineIds} requestedQuantities={requestedQuantities} onClose={onClose} onNext={onClose} onTargetSaved={()=>{}} onSaved={receipt=>{setDraft(value=>({...value,previousPreview:value.preview,preview:null,fields:{},receipt,reviewOnly:true,loadError:'',error:'',message:'',uncertain:false,lastAttempt:null,operation:null,requestKey:crypto.randomUUID()}));onSaved?.(receipt);}} />;
}

export function PrescriptionQueue({ api, active, onSaved, onBusyChange, initialRecordId }) {
  const [search, setSearch] = useState(''); const [complaint, setComplaint] = useState(''); const [page, setPage] = useState(1);
  const [dates, setDates] = useState({ date_from: null, date_to: null }); const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null }); const [target, setTarget] = useState(null); const [open, setOpen] = useState(false); const [saved, setSaved] = useState(null);
  const key = JSON.stringify([search, complaint, dates, page, revision, active]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    const timer = setTimeout(() => api.post(`${base}/search`, { search, complaint, ...dates, page, page_size: 10 }).then(data => { if (current) { setState({ key, data }); if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10))); } }).catch(e => { if (current) setState({ key, error: e.message }); }), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [api, active, search, complaint, dates, page, key]);
  const requestedRecord = useRef(null);
  useEffect(() => {
    if (!initialRecordId) { requestedRecord.current = null; return; }
    if (!active || requestedRecord.current === initialRecordId) return;
    requestedRecord.current = initialRecordId;
    setTarget(current => current?.uncertain ? current : current?.id === initialRecordId ? { ...current, preview: null, loadError: '' } : { id: initialRecordId, requestKey: crypto.randomUUID(), preview: null, fields: {}, loadError: '', error: '', uncertain: false, lastAttempt: null });
    setOpen(true);
  }, [active, initialRecordId]);
  const launch = id => {
    setTarget(current => current?.id === id ? current.uncertain ? current : { ...current, preview: null, loadError: '' } : { id, requestKey: crypto.randomUUID(), preview: null, fields: {}, loadError: '', error: '', uncertain: false, lastAttempt: null });
    setOpen(true);
  };
  return <SurfacePanel title="Pending prescriptions"><p className="section-note">Unfinished prescriptions stay here until fully supplied. Dates are optional.</p><Notice success>{saved && `Prescription fill ${saved.number} saved`}</Notice>{target?.receipt && !open && <Button variant="secondary" onClick={() => setOpen(true)}>View last supply</Button>}{target?.uncertain && !open && <Button variant="secondary" onClick={() => setOpen(true)}>Resume last fill</Button>}<div className="form-grid"><Field label="Search prescription worker" type="search" value={search} maxLength={250} onChange={event => { setSearch(event.target.value); setPage(1); }} /><Field label="Search prescription complaint" type="search" value={complaint} maxLength={250} onChange={event => { setComplaint(event.target.value); setPage(1); }} />{[['date_from', 'Prescription from date'], ['date_to', 'Prescription to date']].map(([name, label]) => <Field key={name} label={label} type="date" value={dates[name] || ''} onChange={event => { setDates({ ...dates, [name]: event.target.value || null }); setPage(1); }} />)}</div><div className="form-actions"><Button variant="secondary" onClick={() => { setDates({ date_from: null, date_to: null }); setPage(1); }}>Clear Dates</Button><Button variant="secondary" onClick={() => { setSearch(''); setComplaint(''); setDates({ date_from: null, date_to: null }); setPage(1); setRevision(value => value + 1); }}>Reset</Button></div>
    {state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Retry pending prescriptions</Button></> : state.data?.items.length ? <><TableScroll><table><caption className="sr-only">Pending prescriptions</caption><thead><tr>{['OPD', 'Worker', 'Employee ID', 'Date', 'Complaint', 'Progress', 'Action'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{state.data.items.map(record => <tr key={record.id}><td>{record.number}</td><td>{record.worker.name}</td><td>{record.worker.employee_id || '—'}</td><td>{dateOnly(record.encounter_date)}</td><td>{record.complaint}</td><td>{record.status === 'PARTIAL' ? 'Partially supplied' : 'Pending'}</td><td><Button permission="dispense:fill" variant="secondary" onClick={() => launch(record.id)}>Fill Prescription {record.number}</Button></td></tr>)}</tbody></table></TableScroll><Pagination page={page} total={state.data.total} pageSize={10} onPage={setPage} /></> : <Empty title="No pending prescriptions" description="No unfinished prescriptions match these filters. Clear filters to see all pending work." />}
    {open && target && active && <FillDialog api={api} draft={target} setDraft={setTarget} onClose={() => setOpen(false)} onNext={() => { setOpen(false); setTarget(null); }} onBusyChange={onBusyChange} onTargetSaved={() => setRevision(value => value + 1)} onSaved={record => { setSaved(record); setTarget(value => ({ ...value, previousPreview: value.preview, preview: null, fields: {}, receipt: record, reviewOnly: true, loadError: '', error: '', message: '', uncertain: false, lastAttempt: null, operation: null, requestKey: crypto.randomUUID() })); setRevision(value => value + 1); onSaved?.(record); }} />}
  </SurfacePanel>;
}



