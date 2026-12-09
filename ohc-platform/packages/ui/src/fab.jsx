import { ArrowLeft, ClipboardCheck, Pencil, Save, Plus, Scale, MoreHorizontal } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, PageTitle, StatusBadge, SurfacePanel, TableScroll } from './components.jsx';
import { MedicinePicker } from './medicine-picker.jsx';
import { FABRegister } from './fab-register.jsx';
import { FABHistoryPanel } from './fab-history.jsx';
import { StockPicker } from './dispensing.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';
import { FABAssignment } from './fab-assignment.jsx';
import { FABHandovers } from './fab-handovers.jsx';
import { useOrganisationContext } from './access-context.jsx';
import { FABArchivedBox, FABLifecycleDialog, FABLifecycleHistory } from './fab-lifecycle.jsx';
import { FABDirectory, useFABDirectory } from './fab-directory.jsx';
import { FABInspectionPanel } from './fab-inspections.jsx';
import { FABReplenishment } from './fab-replenishment.jsx';
import { FABReviewPanel } from './fab-review-panel.jsx';
import { FABBoxTemplate } from './fab-box-template.jsx';
import { FABOpeningDialog } from './fab-opening-stock.jsx';
import { navigate } from './navigation.js';
import { dispensaryHref } from './dispensary-workspace/navigation.js';
import './fab-workspace.css';
import './fab-density.css';
import { FABBoxDetails, emptyBoxDetails, boxCode } from './fab-box-details.jsx';

const base = '/fab';
const emptyTemplate = () => ({ required_quantity: '', opening_quantity: '', brand: '', expiry_date: '', per_unit_cost: '0' });
const openBoxLocation = zoneId => navigate(dispensaryHref({section:'first-aid-boxes',zoneId}));

export function FABPage({ api, embedded = false, initialZoneId }) {
  const {session}=useOrganisationContext();const canLifecycle=['ADMIN','DOCTOR'].includes(session?.user?.role);
  const projectName = [session?.organisation?.project_name, session?.organisation?.project].find(value=>typeof value==='string' && value.trim()) || '';
  const inventoryFormId = useId();
  const [registerActions, setRegisterActions] = useState(null);
  const [replacementTarget, setReplacementTarget] = useState(null);
  const [replacementOpen, setReplacementOpen] = useState(false);
  const requestedZone = useRef(null);
  const detailAnchor = useRef(null);
  const [detailTab, setDetailTab] = useState('register');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [lifecycleForm,setLifecycleForm]=useState(null);
  const [lifecycleHistoryOpen,setLifecycleHistoryOpen]=useState(false);
  const reviewTarget = useRef(null);
  const [selected, setSelected] = useState(null); const [revision, setRevision] = useState(0);
  const directory = useFABDirectory(api); const zones = directory.resource;
  const [state, setState] = useState({ key: null }); const key = `${selected}:${revision}`;
  const [zoneForm, setZoneForm] = useState(false); const [zoneFields, setZoneFields] = useState(emptyBoxDetails);
  const [detailsForm, setDetailsForm] = useState(null);
  const [zoneItems,setZoneItems]=useState([]),[templateLoading,setTemplateLoading]=useState(false);
  const [openingEnabled,setOpeningEnabled]=useState(false),[openingConfirmed,setOpeningConfirmed]=useState(false),[openingForm,setOpeningForm]=useState(false);
  const [templateReady,setTemplateReady]=useState(false);
  const updateZoneItems=useCallback(items=>{setOpeningConfirmed(false);setZoneItems(items);},[]);
  const [templateForm, setTemplateForm] = useState(false); const [template, setTemplate] = useState(emptyTemplate); const [medicine, setMedicine] = useState(null);
  const [expanded, setExpanded] = useState(null); const [drafts, setDrafts] = useState({});
  const [reconcile, setReconcile] = useState(false); const [counts, setCounts] = useState({}); const [countVersion, setCountVersion] = useState(null);
  const [extra, setExtra] = useState(null); const [deletedZone, setDeletedZone] = useState(null);
  const [history, setHistory] = useState(null);
  const [deleting, setDeleting] = useState(false); const [returnStock, setReturnStock] = useState(false);
  const [busy, setBusy] = useState(false); const lock = useRef(false); const [operation, setOperation] = useState(null); const [notice, setNotice] = useState('');
  const blocked = busy || Boolean(operation?.uncertain);
  const hasUnsavedCounts = Object.keys(drafts).length>0 || Object.values(counts).some(value=>value!=='');
  const zoneNavigationBlocked = Boolean(initialZoneId && selected && selected !== initialZoneId && (reconcile || openingForm || assignmentOpen || templateForm || extra || deleting || Object.keys(drafts).length || Object.keys(counts).length));
  useEffect(() => {
    if (!initialZoneId) { if (requestedZone.current) setPickerOpen(true); requestedZone.current = null; return; }
    if (blocked || zoneNavigationBlocked || requestedZone.current === initialZoneId) return;
    requestedZone.current = initialZoneId; setSelected(initialZoneId);setDetailTab('register');setPickerOpen(false);
  }, [initialZoneId, blocked, zoneNavigationBlocked]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    api.request(`${base}/zones/${selected}/inventory`).then(data => { if (active) setState({ key, data }); })
      .catch(e => { if (active) setState({ key, error: e.message }); });
    return () => { active = false; };
  }, [api, selected, key]);
  const data = state.key === key ? state.data : null;
  useEffect(() => {
    if (reviewTarget.current && data?.zone.id === reviewTarget.current) {
      detailAnchor.current?.scrollIntoView?.({ block: 'start' });
      reviewTarget.current = null;
    }
  }, [data]);
  const reload = () => { setExtra(null); setDrafts({}); setCounts({}); setCountVersion(null); setOperation(null); setRevision(value => value + 1); };
  const run = async (kind, path, payload, recover = false) => {
    if (lock.current || (operation?.uncertain && !recover)) return;
    const attempt = recover ? operation.attempt : { kind, path, payload: { request_key: crypto.randomUUID(), ...payload } };
    lock.current = true; setBusy(true); setOperation({ attempt, error: '', uncertain: false });
    try {
      const result = await api.post(attempt.path, attempt.payload);
      setOperation(null); setRevision(value => value + 1);
      if (attempt.kind === 'zone') { setSelected(result.zone.id); openBoxLocation(result.zone.id); setDetailTab('register'); setPickerOpen(false); setZoneForm(false); setZoneFields({ zone_name: '', location: '' }); setZoneItems([]); zones.reload(); setNotice('Box created'); }
      if (attempt.kind === 'template') { setTemplateForm(false); setMedicine(null); setTemplate(emptyTemplate()); setNotice('FAB template item created successfully.'); }
      if (attempt.kind === 'details') { setDetailsForm(null); zones.reload(); setNotice('Box details updated'); }
      if (['open', 'close'].includes(attempt.kind)) { setDrafts({}); setCounts({}); setCountVersion(null); setNotice(attempt.kind === 'open' ? 'FAB visit opened successfully.' : 'FAB visit closed successfully.'); }
      if (['save', 'reconcile'].includes(attempt.kind)) {
        const skipped = new Set((result.results || []).filter(row => row.status.startsWith('SKIPPED')).map(row => row.template_id));
        setDrafts({}); setCountVersion(skipped.size ? result.zone_version : null); setCounts(values => skipped.size ? Object.fromEntries(result.results.map(row => [row.template_id, skipped.has(row.template_id) ? values[row.template_id] : String(row.final_quantity)])) : {});
        if (!skipped.size) setReconcile(false);
        setNotice(skipped.size ? `${result.results.some(row => row.status === 'SUCCESS') ? 'Accepted counts saved;' : 'No counts were applied;'} ${skipped.size} medicine count(s) exceeded system stock and were skipped. Those counts remain for correction.` : 'FAB inventory changes saved successfully.');
      }
      if (['editTemplate', 'consume', 'allocate', 'adjust'].includes(attempt.kind)) { setExtra(null); setNotice(result.excess_request ? `Request ${result.excess_request.number} sent for approval. Stock is unchanged until a different OHC Administrator approves.` : 'FAB operation saved successfully.'); }
      if (['archive','restore'].includes(attempt.kind)) {setLifecycleForm(null);zones.reload();setNotice(attempt.kind==='archive'?'Box archived. Stock and history are retained.':'Box restored to Active. Stock and history are unchanged.');}
      if (attempt.kind === 'delete') { setDeletedZone(selected); setSelected(null); openBoxLocation(null); setPickerOpen(true); setDeleting(false); zones.reload(); setNotice(`Box removed. ${result.returned_units} centrally sourced units returned; ${result.removed_units} other units recorded as removed. History is retained.`); }
    } catch (e) { setOperation({ attempt, error: e.message, uncertain: !e.status || e.status >= 500 }); }
    finally { lock.current = false; setBusy(false); }
  };
  const feedback = <><Notice>{operation?.error}</Notice>{operation?.uncertain && <div className="form-actions"><p className="section-note">We couldn’t confirm the first aid box was saved. Select Confirm first aid box save before editing this zone. Your entries are kept.</p><Button permission="fab:manage" disabled={busy} busy={busy} onClick={() => run(null, null, null, true)}>Confirm first aid box save</Button></div>}{operation?.error && !operation.uncertain && <Button variant="secondary" disabled={busy} onClick={reload}>Refresh first aid box</Button>}</>;
  const editRow = (row, field, value) => setDrafts(values => ({ ...values, [row.template_id]: { ...values[row.template_id], version: values[row.template_id]?.version ?? data.zone.version, [field]: value } }));
  const saveInventory = event => {
    event.preventDefault();
    const items = data.inventory.flatMap(row => {
      const draft = drafts[row.template_id]; if (!draft) return [];
      const physical = draft.physical === '' || draft.physical === undefined ? null : Number(draft.physical);
      const allocation = Number(draft.allocation || 0);
      return physical !== null && physical !== row.current_quantity || allocation > 0 ? [{ template_id: row.template_id, physical_quantity: physical, allocation_quantity: allocation }] : [];
    });
    if (!items.length) { setOperation({ error: 'No inventory changes to save.' }); return; }
    if (items.length > 1000) { setOperation({ error: 'Save at most 1000 changed medicines together.' }); return; }
    const versions = new Set(items.map(item => drafts[item.template_id].version));
    if (versions.size !== 1) { setOperation({ error: 'These counts were entered against different FAB versions. Reload and count again.' }); return; }
    run('save', `${base}/zones/${selected}/save-inventory`, { zone_version: [...versions][0], visit_id: data.visit.id, items });
  };
  const showBoxDirectory = () => {requestedZone.current=null;setPickerOpen(true);setNotice('');openBoxLocation(null);};
  const allBoxesButton = <Button className="fab-all-boxes" variant="secondary" disabled={blocked || hasUnsavedCounts || templateForm || openingForm || assignmentOpen || !!detailsForm} onClick={showBoxDirectory}><ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />All boxes</Button>;
  return <div className="fab-workspace" data-selected={!!selected} data-picker-open={pickerOpen}><Notice>{zoneNavigationBlocked && 'Finish or cancel the unsaved work in this First Aid Box before opening another box.'}</Notice>{!embedded && !selected && <PageTitle title="First Aid Boxes" description="Stock, custodians and supply requests" />}{!reconcile && <Notice success={!notice.includes('skipped')}>{notice}</Notice>}
    {!reconcile && !deleting && !extra && !zoneForm && feedback}{deletedZone && <Button permission="fab:manage" variant="secondary" disabled={blocked} onClick={() => setHistory(deletedZone)}>Deleted Zone History</Button>}

    <div className="fab-layout"><aside className="fab-box-picker" aria-label="Box directory" hidden={!!selected && !pickerOpen}>
      <FABDirectory approvals={zones.data && !zones.data.assigned_only && <FABReviewPanel api={api} revision={revision} blocked={blocked || !!extra || !!zoneForm || !!templateForm || !!reconcile || !!deleting || Object.keys(drafts).length>0 || Object.keys(counts).length>0} onChanged={() => setRevision(value => value+1)} onReview={target => {requestedZone.current=target;reviewTarget.current=target;setDetailTab('requests');setPickerOpen(false);setSelected(target);openBoxLocation(target);setRevision(value=>value+1);}} />} api={api} directory={directory} blocked={blocked || hasUnsavedCounts} onAdd={()=>{setZoneFields(emptyBoxDetails());setZoneItems([]);setTemplateReady(false);setTemplateLoading(true);setOpeningEnabled(false);setOpeningConfirmed(false);setZoneForm(true);}} onSelect={zone=>{
        if(selected===zone.id){requestedZone.current=zone.id;setRevision(value=>value+1);setNotice('');openBoxLocation(zone.id);setPickerOpen(false);return;}
        if(hasUnsavedCounts || templateForm || openingForm || assignmentOpen || detailsForm){setOperation({error:'Finish or cancel your entries before changing boxes.'});return;}
        requestedZone.current=zone.id;setSelected(zone.id);openBoxLocation(zone.id);setDetailTab(['due','pending','not_inspected'].includes(directory.criteria.attention)||zone.inspection_status==='Pending verification'?'inspections':'register');setPickerOpen(false);setCounts({});setDrafts({});setExpanded(null);setCountVersion(null);setTemplateForm(false);setMedicine(null);setTemplate(emptyTemplate());setReconcile(false);setDeleting(false);setOperation(null);setNotice('');reviewTarget.current=zone.id;
      }}/>
    </aside><main className="fab-box-detail" data-preview-open={replacementOpen && detailTab==='register'} aria-label="Selected box" hidden={!selected || pickerOpen}>
    {selected && (!data || data.zone.archived_at) && allBoxesButton}
    {selected && <div ref={detailAnchor} className="fab-replenishment-anchor" />}
    {selected && (state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button onClick={reload}>Retry FAB inventory</Button></> : data && (data.zone.archived_at?<FABArchivedBox api={api} data={data} blocked={blocked} onRestore={canLifecycle?()=>setLifecycleForm({action:'restore',reason:'Box returned to service'}):null} onHistory={()=>setHistory(selected)} onHandovers={()=>setHandoverOpen(true)}/>:<SurfacePanel className="fab-detail-panel fab-approved-panel" title={<span className="fab-approved-title"><Button variant="ghost" className="fab-approved-back" aria-label="All boxes" title="All boxes" disabled={blocked || hasUnsavedCounts || templateForm || openingForm || assignmentOpen || !!detailsForm} onClick={showBoxDirectory}><ArrowLeft size={22} aria-hidden="true" /></Button><span>First Aid Box · {data.zone.zone_name}</span><span className="fab-detail-code">{boxCode(data.zone)}</span></span>} action={<div className="fab-detail-actions fab-approved-actions"><div className="fab-register-header-actions" ref={setRegisterActions} />
      {detailTab==='stock' && (data.opening_stock?.eligible ? <Button permission="fab:manage" disabled={blocked||hasUnsavedCounts} onClick={()=>setOpeningForm(true)}><ClipboardCheck size={16} strokeWidth={1.5} aria-hidden="true" />Record opening stock</Button> : <Button permission="fab:manage" variant={data.visit ? 'secondary' : 'primary'} disabled={blocked || (data.visit && hasUnsavedCounts)} onClick={() => run(data.visit ? 'close' : 'open', `${base}/zones/${selected}/visits/${data.visit ? 'close' : 'open'}`, { zone_version: data.zone.version, ...(data.visit ? { visit_id: data.visit.id } : {}) })}><ClipboardCheck size={16} strokeWidth={1.5} aria-hidden="true" />{data.visit ? 'Finish stock check' : 'Start stock check'}</Button>)}
      <details className="fab-box-actions" onClick={event=>{if(event.target.closest('button'))event.currentTarget.open=false;}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}} onKeyDown={event=>{if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();}}}><summary aria-label="More actions" title="More actions"><MoreHorizontal size={20} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">More actions</span></summary><div>
        {zones.data?.can_assign && <Button variant="ghost" disabled={blocked || hasUnsavedCounts} onClick={()=>setAssignmentOpen(true)}>{data.zone.custodian ? 'Change custodian' : 'Assign custodian'}</Button>}
        <Button permission="fab:manage" variant="ghost" disabled={blocked || hasUnsavedCounts} onClick={()=>setDetailsForm(Object.fromEntries(Object.keys(emptyBoxDetails()).map(key=>[key,data.zone[key] || ''])))}><Pencil size={16} aria-hidden="true" />Edit box details</Button>
        <Button variant="ghost" disabled={blocked || hasUnsavedCounts} onClick={()=>setDetailTab('requests')}>Supply requests</Button>
        <Button variant="ghost" disabled={blocked || hasUnsavedCounts} onClick={()=>setDetailTab('inspections')}>Inspections</Button>
        {data.opening_stock?.eligible && <Button permission="fab:manage" variant="ghost" disabled={blocked||hasUnsavedCounts} onClick={()=>run('open', `${base}/zones/${selected}/visits/open`, {zone_version:data.zone.version})}>Start stock check</Button>}
        <Button variant="ghost" disabled={blocked} onClick={reload}>{zones.data?.assigned_only ? 'Refresh box' : 'Reset entries'}</Button>
        <Button variant="ghost" disabled={blocked} onClick={() => setHistory(selected)}>Box history</Button>
        <Button variant="ghost" disabled={blocked} onClick={()=>setLifecycleHistoryOpen(true)}>Status history</Button>
        <Button permission="fab:export" variant="ghost" disabled={blocked} onClick={async () => {setBusy(true);try {const blob=await api.request(`${base}/zones/${selected}/inventory/export`,{method:'POST',responseType:'blob'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='fab-inventory.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setOperation({error:e.message});}finally{setBusy(false);}}}>Download inventory</Button>
        {canLifecycle && <Button permission="fab:manage" variant="ghost" disabled={blocked||hasUnsavedCounts} onClick={()=>setLifecycleForm({action:'archive',reason:'Created in error'})}>Archive box</Button>}
        <Button permission="fab:manage" className="fab-delete-box" variant="ghost" disabled={blocked} onClick={() => {setReturnStock(false);setDeleting(true);}}>Remove box</Button>
      </div></details>
    </div>}>
      <div className="fab-approved-context">
        <span><strong>Project:</strong> {projectName}</span>
        <span><strong>Location:</strong> {data.zone.location || ''}</span>
        <span><strong>Holder:</strong> {data.zone.holder_name || data.zone.custodian?.name || ''}{data.zone.holder_phone && <> · <a href={`tel:${data.zone.holder_phone.replace(/[^+0-9]/g,'')}`}>{data.zone.holder_phone}</a></>}</span>
      </div>
      <div className="fab-approved-secondary-meta">{data.zone.asset_reference && <span>Vehicle / equipment: {data.zone.asset_reference}</span>}{data.zone.custodian?.name && <span>Custodian: {data.zone.custodian.name}</span>}</div>
      <div className="fab-view-switch fab-approved-tabs" role="group" aria-label="Box views">
        <Button variant="ghost" aria-pressed={detailTab==='register'} disabled={hasUnsavedCounts} onClick={() => setDetailTab('register')}>Register</Button>
        <Button variant="ghost" aria-pressed={detailTab==='stock'} onClick={() => setDetailTab('stock')}>Box contents</Button>
        <Button variant="ghost" aria-pressed={detailTab==='handovers'} disabled={hasUnsavedCounts} onClick={() => setDetailTab('handovers')}>Handover history</Button>
        {['requests','inspections'].includes(detailTab) && <Button variant="ghost" aria-pressed="true" disabled>{detailTab==='requests'?'Supply requests':'Inspections'}</Button>}
      </div>
      {detailTab==='register' && <FABRegister key={`${selected}:${data.zone.version}`} api={api} data={data} blocked={blocked || hasUnsavedCounts} onContents={()=>setDetailTab('stock')} onRefresh={reload} onChooseBox={showBoxDirectory} actionsTarget={registerActions} replacementTarget={replacementTarget} onPreviewChange={setReplacementOpen}/>}
      {detailTab==='handovers' && <section className="fab-approved-handovers" aria-label="Handover history"><h3>Handover history</h3><FABHandovers api={api} zoneId={selected}/></section>}
      {detailTab==='inspections' && <FABInspectionPanel api={api} zone={data.zone} inventory={data.inventory} blocked={blocked || hasUnsavedCounts} onChanged={()=>{setRevision(value=>value+1);zones.reload();setNotice('Inspection updated. Stock balances were not changed.');}}/>}
      <div hidden={detailTab!=='requests'}><FABReplenishment key={selected} api={api} zone={data.zone} inventory={data.inventory} onChanged={() => setRevision(value => value + 1)} /></div>
      <div hidden={detailTab!=='stock'} className="fab-stock-view">
<div className="section-heading fab-stock-toolbar"><div className="fab-stock-summary"><h3>Box stock <small>{data.inventory.length} {data.inventory.length===1?'item':'items'}</small></h3><p className="fab-stock-note">{zones.data?.assigned_only ? 'View stock here. Open Supply requests when you need a refill.' : data.opening_stock?.eligible ? 'Already stocked? Record opening stock. For supplies from the dispensary, open Supply requests.' : data.visit ? `Stock check ${data.visit.number} is open. Save your entries before finishing.` : 'Start a stock check to enter counts or add stock from the dispensary.'}</p></div><div className="form-actions"><Button className="fab-save-inventory" aria-label="Save Inventory Changes" permission="fab:manage" form={inventoryFormId} type="submit" disabled={blocked || !data.visit || !data.inventory.length} busy={busy}><Save size={16} aria-hidden="true" />Save changes</Button><Button permission="fab:manage" variant="secondary" disabled={blocked || !data.visit || !data.inventory.length} onClick={() => { if (!Object.values(counts).some(value => value !== '')) setCountVersion(data.zone.version); setReconcile(true); }}><Scale size={16} aria-hidden="true" />Reconcile Stock</Button><Button permission="fab:manage" variant="secondary" disabled={blocked} onClick={() => { setTemplateForm(value => !value); setMedicine(null); setTemplate(emptyTemplate()); }}><Plus size={16} aria-hidden="true" />{templateForm ? 'Cancel' : 'Add item'}</Button></div></div>
      {templateForm && <form aria-label="Configure FAB Template" onSubmit={event => { event.preventDefault(); if (!medicine) return; run('template', `${base}/zones/${selected}/templates`, { zone_version: data.zone.version, medicine_id: medicine.id, medicine_version: medicine.version, required_quantity: Number(template.required_quantity), opening_quantity: Number(template.opening_quantity || 0), brand: template.brand, expiry_date: template.expiry_date || null, per_unit_cost: template.per_unit_cost || '0' }); }}><fieldset className="worker-fieldset" disabled={blocked}><legend>Configure FAB Template</legend><MedicinePicker key={selected} api={api} value={medicine} onSelect={setMedicine} disabled={blocked} /><div className="form-grid">{[['required_quantity', 'Required Quantity', 1], ['opening_quantity', 'Opening Quantity (optional)', 0]].map(([field, label, min]) => <Field key={field} label={label} type="number" min={min} max="1000000000" step="1" required={field === 'required_quantity'} value={template[field]} onChange={event => setTemplate({ ...template, [field]: event.target.value })} />)}<Field label="Opening Brand" maxLength={200} value={template.brand} onChange={event => setTemplate({ ...template, brand: event.target.value })} /><Field label="Opening Expiry" type="date" value={template.expiry_date} onChange={event => setTemplate({ ...template, expiry_date: event.target.value })} /><Field label="Opening Cost per Unit" type="number" min="0" max="1000000000" step="0.0001" value={template.per_unit_cost} onChange={event => setTemplate({ ...template, per_unit_cost: event.target.value })} /></div><p className="section-note">Opening quantity records usable stock already in this box; it does not reduce central stock.</p><Button permission="fab:manage" type="submit" disabled={!medicine} busy={busy}>Save Template</Button></fieldset></form>}
      {data.inventory.length ? <form id={inventoryFormId} aria-label="Box stock changes" onSubmit={saveInventory}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">FAB inventory changes</legend><TableScroll><table className={`fab-inventory-table${zones.data?.assigned_only ? ' fab-readonly' : ''}`}><caption className="sr-only">FAB inventory</caption><thead><tr>{(zones.data?.assigned_only ? ['Item','Target','In box','Status'] : ['Item','Target','In box','Counted','Used','Add from store','Status']).map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.inventory.map(row => {
        const draft = drafts[row.template_id] || {}; const entered = draft.physical !== undefined && draft.physical !== '';
        return <tr key={row.template_id}><td data-label="Item"><Button variant="ghost" type="button" aria-expanded={expanded === row.template_id} onClick={() => setExpanded(value => value === row.template_id ? null : row.template_id)}>{row.medicine_name}</Button>{row.expired_quantity > 0 && <span className="cell-subtitle">{row.expired_quantity} expired units need recorded cleanup.</span>}</td><td data-label="Target">{row.required_quantity}</td><td data-label="In box">{row.current_quantity}</td>{!zones.data?.assigned_only && <><td data-label="Counted"><input aria-label={`Physical stock for ${row.medicine_name}`} disabled={!data.visit || zones.data?.assigned_only} type="number" min="0" max={row.current_quantity} step="1" value={draft.physical ?? ''} onChange={event => editRow(row, 'physical', event.target.value)} /></td><td data-label="Used">{entered ? Math.max(0, row.current_quantity - Number(draft.physical)) : '–'}</td><td data-label="Add from store"><input aria-label={`Allocation for ${row.medicine_name}`} disabled={!data.visit || zones.data?.assigned_only} type="number" min="0" max={row.central_available} step="1" value={draft.allocation ?? ''} onChange={event => editRow(row, 'allocation', event.target.value)} /><span className="cell-subtitle">{row.central_available} available in store</span></td></>}<td data-label="Status"><StatusBadge tone={row.status === 'FULL' ? 'success' : 'warning'}>{({FULL:'At target',SHORT:'Needs refill',EMPTY:'Empty'})[row.status] || row.status}</StatusBadge></td></tr>;
      })}</tbody></table></TableScroll>{!zones.data?.assigned_only && <p className="section-note">Leave a count blank to keep it unchanged. Stock from the dispensary uses the earliest eligible expiry first.</p>}</fieldset></form> : <Empty title="No template medicines" description={zones.data?.assigned_only ? "OHC staff have not yet configured the contents of this box." : "Use Add item to set the required contents and any stock already in the box."} />}
      {expanded && data.inventory.find(row => row.template_id === expanded) && <SurfacePanel title="Inventory Batches">{!zones.data?.assigned_only && <div className="form-actions">{[['editTemplate', 'Edit Required Quantity'], ['consume', 'Record Consumption'], ['allocate', 'Allocate Medicine']].map(([kind, label]) => <Button key={kind} variant="secondary" disabled={blocked || (kind !== 'editTemplate' && !data.visit)} onClick={() => { const row = data.inventory.find(value => value.template_id === expanded); setExtra({ kind, row, version: data.zone.version, quantity: kind === 'editTemplate' ? String(row.required_quantity) : '', reason: '', stock: null }); }}>{label}</Button>)}</div>}<TableScroll><table className="fab-batch-table"><caption className="sr-only">FAB inventory batches</caption><thead><tr>{['Batch', 'Source', 'Brand', 'Quantity', 'Expiry', 'Cost per Unit', 'Action'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{data.inventory.find(row => row.template_id === expanded).batches.map(batch => <tr key={batch.id}><td>{batch.number}</td><td>{batch.source_type === 'OPENING' ? 'Opening' : 'Central Stock'}</td><td>{batch.brand || '–'}</td><td>{batch.quantity}</td><td>{batch.expiry_date ? dateOnly(batch.expiry_date) : ''}{batch.is_expired && ' · Expired'}</td><td>{batch.per_unit_cost}</td><td><Button permission="fab:manage" variant="secondary" disabled={blocked || !data.visit} onClick={() => setExtra({ kind: 'adjust', row: data.inventory.find(value => value.template_id === expanded), batch, version: data.zone.version, quantity: String(batch.quantity), reason: '', stock: null })}>Adjust batch {batch.number}</Button></td></tr>)}</tbody></table></TableScroll></SurfacePanel>}
      </div>
    </SurfacePanel>))}
    <div className="fab-replacement-slot" ref={setReplacementTarget} />
    </main></div>
    {lifecycleHistoryOpen && data && <RecordDialog title="Box status history" onClose={()=>setLifecycleHistoryOpen(false)}><FABLifecycleHistory api={api} zoneId={selected}/></RecordDialog>}
    {lifecycleForm && data && <FABLifecycleDialog zone={data.zone} value={lifecycleForm} onChange={setLifecycleForm} onClose={()=>setLifecycleForm(null)} onConfirm={()=>run(lifecycleForm.action,`${base}/zones/${selected}/lifecycle`,{zone_version:data.zone.version,...lifecycleForm})} blocked={blocked} busy={busy} feedback={feedback}/>}
    {openingForm && data && <FABOpeningDialog api={api} data={data} onBusyChange={setBusy} onClose={()=>{setOpeningForm(false);setRevision(value=>value+1);}} onSaved={()=>{setOpeningForm(false);setRevision(value=>value+1);setNotice('Opening stock recorded');}} />}
    {assignmentOpen && data && <RecordDialog title="Assign custodian" busy={busy} onClose={()=>setAssignmentOpen(false)}><FABAssignment key={`${selected}:${data.zone.version}`} api={api} zone={data.zone} onBusyChange={setBusy} onSaved={()=>{setAssignmentOpen(false);setRevision(value=>value+1);zones.reload();setNotice('Custodian updated');}} /></RecordDialog>}
    {handoverOpen && data && <RecordDialog title="Handover history" onClose={()=>setHandoverOpen(false)}><FABHandovers api={api} zoneId={selected}/></RecordDialog>}
    {detailsForm && data && <RecordDialog title="Edit box details" className="fab-box-dialog" wide busy={busy} onClose={()=>setDetailsForm(null)}><form onSubmit={event=>{event.preventDefault();run('details',`${base}/zones/${selected}/details`,{...detailsForm,zone_version:data.zone.version});}}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">Box details</legend><p className="section-note">{boxCode(data.zone)} · Update the holder, contact or placement of this box</p><FABBoxDetails value={detailsForm} onChange={setDetailsForm}/><Button permission="fab:manage" type="submit" busy={busy}>Save box details</Button></fieldset></form>{feedback}</RecordDialog>}
{zoneForm && <RecordDialog title="Add box" className="fab-box-dialog" wide busy={busy||templateLoading} onClose={() => setZoneForm(false)}><form onSubmit={event => { event.preventDefault(); if(blocked||templateLoading||!templateReady||(openingEnabled&&(!openingConfirmed||!zoneItems.some(item=>Number(item.opening_quantity)>0))))return; run('zone', base + (zoneItems.length ? '/zones/from-template' : '/zones'), {...zoneFields,...(zoneItems.length ? {items:zoneItems.map(({medicine_id,medicine_version,required_quantity,opening_quantity,brand,expiry_date})=>({medicine_id,medicine_version,required_quantity:Number(required_quantity),...(openingEnabled?{opening_quantity:Number(opening_quantity||0),brand:brand||'',expiry_date:expiry_date||null}:{})})),...(openingEnabled?{opening_confirmed:openingConfirmed}:{})} : {})}); }}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">Add box</legend><p className="section-note">A unique box ID is assigned automatically. Enter its holder or placement below; company login access can be assigned separately.</p><FABBoxDetails value={zoneFields} onChange={setZoneFields} /><FABBoxTemplate api={api} items={zoneItems} onReadyChange={setTemplateReady} onChange={updateZoneItems} disabled={blocked} onBusyChange={setTemplateLoading} openingEnabled={openingEnabled} onOpeningEnabled={setOpeningEnabled} openingConfirmed={openingConfirmed} onOpeningConfirmed={setOpeningConfirmed} /><Button permission="fab:manage" type="submit" disabled={!templateReady||templateLoading||(openingEnabled&&(!openingConfirmed||!zoneItems.some(item=>Number(item.opening_quantity)>0)))} busy={busy}>Save box</Button></fieldset></form>{feedback}</RecordDialog>}
    {reconcile && data && <RecordDialog title="Reconcile Stock" wide busy={busy} onClose={() => setReconcile(false)}><p>Enter physical quantity for every medicine shown. Counts above the recorded balance need checking and are kept for correction. Lower counts record the difference as consumption.</p><Notice>{notice.includes('skipped') ? notice : ''}</Notice><form onSubmit={event => { event.preventDefault(); run('reconcile', `${base}/zones/${selected}/reconcile`, { zone_version: countVersion ?? data.zone.version, visit_id: data.visit.id, items: data.inventory.map(row => ({ template_id: row.template_id, physical_quantity: Number(counts[row.template_id]), allocation_quantity: 0 })), reason: 'Physical stock count' }); }}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">Physical reconciliation counts</legend>{data.inventory.map(row => <Field key={row.template_id} label={`Physical count for ${row.medicine_name}`} type="number" required min="0" max="1000000000" step="1" hint={`System quantity: ${row.current_quantity}`} value={counts[row.template_id] ?? ''} onChange={event => setCounts({ ...counts, [row.template_id]: event.target.value })} />)}<Button permission="fab:manage" type="submit" busy={busy}>Save Reconciliation</Button></fieldset></form>{feedback}</RecordDialog>}
    {deleting && data && <RecordDialog title="Remove box" busy={busy} onClose={() => setDeleting(false)}><p>Delete {data.zone.zone_name}? Any open visit will close. History is retained. Eligible centrally sourced units can return to their original batch; opening, expired or unreturned stock is recorded as removed.</p><form onSubmit={event => { event.preventDefault(); run('delete', `${base}/zones/${selected}/delete`, { zone_version: data.zone.version, return_to_stock: returnStock }); }}><Field label="Return eligible centrally sourced stock" type="checkbox" checked={returnStock} disabled={blocked} onChange={event => setReturnStock(event.target.checked)} /><Button permission="fab:manage" type="submit" disabled={blocked} busy={busy}>Remove box</Button><Button variant="secondary" disabled={busy} onClick={() => setDeleting(false)}>Cancel</Button></form>{feedback}</RecordDialog>}
    {extra && data && <RecordDialog title={{ editTemplate: 'Edit Required Quantity', consume: 'Record Consumption', allocate: 'Allocate Medicine', adjust: 'Adjust Batch' }[extra.kind]} wide={extra.kind === 'allocate'} busy={busy} onClose={() => setExtra(null)}>
      <p><strong>{extra.row.medicine_name}</strong></p>
      {extra.kind === 'adjust' && Number(extra.quantity) > extra.batch.quantity && <p className="fab-excess-request-note">Recorded {extra.batch.quantity} · Counted {extra.quantity} · Proposed increase +{Number(extra.quantity)-extra.batch.quantity}. Enter the reason and send for approval. Stock stays unchanged until a different OHC Administrator approves.</p>}
      {extra.kind === 'allocate' && <><StockPicker api={api} initialSearch={extra.row.medicine_name} stockPath={`${base}/zones/${selected}/templates/${extra.row.template_id}/central-stock`} disabled={blocked} selected={extra.stock ? [extra.stock] : []} onSelect={stock => setExtra(value => ({ ...value, stock }))} />{extra.stock && <p>Selected batch {extra.stock.number}: {extra.stock.brand || 'No brand'} · {extra.stock.available_units} available</p>}</>}
      <form onSubmit={event => {
        event.preventDefault(); const common = { zone_version: extra.version, ...(extra.kind !== 'editTemplate' ? { visit_id: data.visit.id } : {}) };
        const root = `${base}/zones/${selected}`;
        if (extra.kind === 'editTemplate') run('editTemplate', `${root}/templates/${extra.row.template_id}/update`, { ...common, required_quantity: Number(extra.quantity) });
        if (extra.kind === 'consume') run('consume', `${root}/consume`, { ...common, template_id: extra.row.template_id, quantity: Number(extra.quantity), reason: extra.reason });
        if (extra.kind === 'allocate' && extra.stock) run('allocate', `${root}/allocate`, { ...common, template_id: extra.row.template_id, batch_id: extra.stock.id, batch_version: extra.stock.version, quantity: Number(extra.quantity) });
        if (extra.kind === 'adjust') run('adjust', `${root}/batches/${extra.batch.id}/adjustment`, { ...common, batch_version: extra.batch.version, new_quantity: Number(extra.quantity), reason: extra.reason });
      }}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">FAB operation details</legend>
        <Field label={extra.kind === 'adjust' ? 'Corrected batch quantity' : extra.kind === 'editTemplate' ? 'Required Quantity' : 'Quantity'} type="number" required min={extra.kind === 'adjust' ? 0 : 1} max={extra.kind === 'allocate' ? extra.stock?.available_units || 0 : extra.kind === 'consume' ? extra.row.available_quantity : 1000000000} step="1" value={extra.quantity} onChange={event => setExtra({ ...extra, quantity: event.target.value })} />
        {['consume', 'adjust'].includes(extra.kind) && <Field label="Reason" required minLength={extra.kind === 'adjust' && Number(extra.quantity) > extra.batch.quantity ? 10 : 1} maxLength={1000} value={extra.reason} onChange={event => setExtra({ ...extra, reason: event.target.value })} />}
        <Button permission="fab:manage" type="submit" disabled={extra.kind === 'allocate' && !extra.stock} busy={busy}>{extra.kind === 'adjust' && Number(extra.quantity) > extra.batch.quantity ? 'Send for approval' : 'Save FAB Operation'}</Button>
      </fieldset></form>{feedback}
    </RecordDialog>}
    {history && <RecordDialog title="FAB History" wide busy={busy} onClose={() => setHistory(null)}><FABHistoryPanel api={api} zoneId={history} onBusyChange={setBusy} /></RecordDialog>}
  </div>;
}
