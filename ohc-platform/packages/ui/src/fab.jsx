import { ArrowLeft, ClipboardCheck, Pencil, Plus, MoreHorizontal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Field, Loading, Notice, PageTitle, SurfacePanel } from './components.jsx';
import { MedicinePicker } from './medicine-picker.jsx';
import { FABRegister } from './fab-register.jsx';
import { FABHistoryPanel } from './fab-history.jsx';
import { RecordDialog } from './record-dialog.jsx';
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
import { FABLocationDirectory } from './fab-locations.jsx';

const base = '/fab';
const emptyTemplate = () => ({ required_quantity: '', opening_quantity: '', brand: '', expiry_date: '', per_unit_cost: '0' });
const openBoxLocation = zoneId => navigate(dispensaryHref({section:'first-aid-boxes',zoneId}));

export function FABPage({ api, embedded = false, initialZoneId }) {
  const {session}=useOrganisationContext();const canLifecycle=['ADMIN','DOCTOR'].includes(session?.user?.role);
  const projectName = [session?.organisation?.project_name, session?.organisation?.project].find(value=>typeof value==='string' && value.trim()) || '';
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
  const [targetEdit, setTargetEdit] = useState(null); const [deletedZone, setDeletedZone] = useState(null);
  const [history, setHistory] = useState(null);
  const [locationMode, setLocationMode] = useState(false);
  const [deleting, setDeleting] = useState(false); const [returnStock, setReturnStock] = useState(false);
  const [busy, setBusy] = useState(false); const lock = useRef(false); const [operation, setOperation] = useState(null); const [notice, setNotice] = useState('');
  const blocked = busy || Boolean(operation?.uncertain);
  const zoneNavigationBlocked = Boolean(initialZoneId && selected && selected !== initialZoneId && (openingForm || assignmentOpen || templateForm || targetEdit || deleting || detailsForm));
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
  const firstAidBox = Boolean(data && (!data.zone.destination_type || data.zone.destination_type === 'first_aid_box'));
  const historyView = ['history', 'handovers', 'inspections'].includes(detailTab);
  useEffect(() => {
    if (reviewTarget.current && data?.zone.id === reviewTarget.current) {
      detailAnchor.current?.scrollIntoView?.({ block: 'start' });
      reviewTarget.current = null;
    }
  }, [data]);
  const reload = () => { setTargetEdit(null); setOperation(null); setRevision(value => value + 1); };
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
      if (attempt.kind === 'editTemplate') { setTargetEdit(null); setNotice('Standard quantity updated.'); }
      if (['archive','restore'].includes(attempt.kind)) {setLifecycleForm(null);zones.reload();setNotice(attempt.kind==='archive'?'Box archived. Stock and history are retained.':'Box restored to Active. Stock and history are unchanged.');}
      if (attempt.kind === 'delete') { setDeletedZone(selected); setSelected(null); openBoxLocation(null); setPickerOpen(true); setDeleting(false); zones.reload(); setNotice(`Box removed. ${result.returned_units} centrally sourced units returned; ${result.removed_units} other units recorded as removed. History is retained.`); }
    } catch (e) { setOperation({ attempt, error: e.message, uncertain: !e.status || e.status >= 500 }); }
    finally { lock.current = false; setBusy(false); }
  };
  const feedback = <><Notice>{operation?.error}</Notice>{operation?.uncertain && <div className="form-actions"><p className="section-note">We couldn’t confirm the first aid box was saved. Select Confirm first aid box save before editing this zone. Your entries are kept.</p><Button permission="fab:manage" disabled={busy} busy={busy} onClick={() => run(null, null, null, true)}>Confirm first aid box save</Button></div>}{operation?.error && !operation.uncertain && <Button variant="secondary" disabled={busy} onClick={reload}>Refresh first aid box</Button>}</>;
  const showBoxDirectory = () => {requestedZone.current=null;setPickerOpen(true);setNotice('');zones.reload();openBoxLocation(null);};
  const allBoxesButton = <Button className="fab-all-boxes" variant="secondary" disabled={blocked || templateForm || openingForm || assignmentOpen || !!detailsForm} onClick={showBoxDirectory}><ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />All boxes</Button>;
  const selectZone = zone => { requestedZone.current=zone.id;setSelected(zone.id);openBoxLocation(zone.id);setDetailTab('register');setPickerOpen(false);setTargetEdit(null);setTemplateForm(false);setMedicine(null);setTemplate(emptyTemplate());setDeleting(false);setOperation(null);setNotice('');reviewTarget.current=zone.id; };
  return <div className="fab-workspace" data-selected={!!selected} data-picker-open={pickerOpen}><Notice>{zoneNavigationBlocked && 'Finish or cancel the unsaved work in this First Aid Box before opening another box.'}</Notice>{!embedded && !selected && <PageTitle title="First Aid Boxes" description="Stock, custodians and supply requests" />}<Notice success>{notice}</Notice>
    {!deleting && !targetEdit && !zoneForm && !templateForm && feedback}{deletedZone && <Button permission="fab:manage" variant="secondary" disabled={blocked} onClick={() => setHistory(deletedZone)}>Deleted Zone History</Button>}

    <div className="fab-layout"><aside className="fab-box-picker" aria-label="Box directory" hidden={!!selected && !pickerOpen}>
      <nav className="fab-location-modes" aria-label="Stock destination type"><Button variant="ghost" aria-pressed={!locationMode} onClick={()=>setLocationMode(false)}>First Aid Boxes</Button><Button variant="ghost" aria-pressed={locationMode} onClick={()=>setLocationMode(true)}>Ambulance &amp; other locations</Button></nav>
      {locationMode ? <FABLocationDirectory api={api} blocked={blocked} onSelect={selectZone} onCreated={zone=>{setSelected(zone.id);openBoxLocation(zone.id);setPickerOpen(false);setDetailTab('register');setRevision(value=>value+1);setNotice('Location created. Add items and issue stock from OHC dispensary.');}} /> : <FABDirectory approvals={zones.data && !zones.data.assigned_only && <FABReviewPanel api={api} revision={revision} blocked={blocked || !!targetEdit || !!zoneForm || !!templateForm || !!deleting} onChanged={() => setRevision(value => value+1)} onReview={target => {requestedZone.current=target;reviewTarget.current=target;setDetailTab('requests');setPickerOpen(false);setSelected(target);openBoxLocation(target);setRevision(value=>value+1);}} />} api={api} directory={directory} blocked={blocked} onAdd={()=>{setZoneFields(emptyBoxDetails());setZoneItems([]);setTemplateReady(false);setTemplateLoading(true);setOpeningEnabled(false);setOpeningConfirmed(false);setZoneForm(true);}} onSelect={zone=>{
        if(targetEdit || templateForm || openingForm || assignmentOpen || detailsForm){setOperation({error:'Finish or cancel your entries before changing boxes.'});return;}
        if(selected===zone.id)setRevision(value=>value+1);
        selectZone(zone);
      }}/>}
    </aside><main className="fab-box-detail" data-preview-open={replacementOpen && detailTab==='register'} aria-label="Selected box" hidden={!selected || pickerOpen}>
    {selected && (!data || data.zone.archived_at) && allBoxesButton}
    {selected && <div ref={detailAnchor} className="fab-replenishment-anchor" />}
    {selected && (state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button onClick={reload}>Retry stock location</Button></> : data && (data.zone.archived_at?<FABArchivedBox api={api} data={data} blocked={blocked} onRestore={canLifecycle?()=>setLifecycleForm({action:'restore',reason:'Box returned to service'}):null} onHistory={()=>setHistory(selected)} onHandovers={()=>setHandoverOpen(true)}/>:<SurfacePanel className={`fab-detail-panel fab-approved-panel${firstAidBox ? ' fab-box-compact' : ''}`} title={<span className="fab-approved-title"><Button variant="ghost" className="fab-approved-back" aria-label={firstAidBox ? 'All boxes' : 'All destinations'} title={firstAidBox ? 'All boxes' : 'All destinations'} disabled={blocked || templateForm || openingForm || assignmentOpen || !!detailsForm} onClick={showBoxDirectory}><ArrowLeft size={22} aria-hidden="true" /></Button><span>{firstAidBox?'Box':data.zone.destination_type==='ambulance'?'Ambulance':'Stock location'} {data.zone.zone_name}</span><span className="fab-detail-code">{boxCode(data.zone)}</span></span>} action={<div className="fab-detail-actions fab-approved-actions"><div className="fab-register-header-actions" ref={setRegisterActions} />
      <details className="fab-box-actions" onClick={event=>{if(event.target.closest('button'))event.currentTarget.open=false;}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}} onKeyDown={event=>{if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();}}}><summary aria-label="More actions" title="More actions"><MoreHorizontal size={20} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">More actions</span></summary><div>
        {zones.data?.can_assign && <Button variant="ghost" disabled={blocked} onClick={()=>setAssignmentOpen(true)}>{data.zone.custodian ? 'Change custodian' : 'Assign custodian'}</Button>}
        <Button permission="fab:manage" variant="ghost" disabled={blocked} onClick={()=>setDetailsForm(Object.fromEntries(Object.keys(emptyBoxDetails()).map(key=>[key,data.zone[key] || ''])))}><Pencil size={16} aria-hidden="true" />Edit box details</Button>
        <Button variant="ghost" disabled={blocked} onClick={()=>setDetailTab('requests')}>Supply requests</Button>
        <Button variant="ghost" disabled={blocked} onClick={()=>setDetailTab('inspections')}>Inspections</Button>
        {data.opening_stock?.eligible && <Button permission="fab:manage" variant="ghost" disabled={blocked} onClick={()=>setOpeningForm(true)}><ClipboardCheck size={16} aria-hidden="true"/>Record opening stock</Button>}
        <Button permission="fab:manage" variant="ghost" disabled={blocked} onClick={()=>{setTemplateForm(true);setMedicine(null);setTemplate(emptyTemplate());}}><Plus size={16} aria-hidden="true"/>Add item</Button>
        <Button variant="ghost" disabled={blocked} onClick={reload}>Refresh box</Button>
        <Button variant="ghost" disabled={blocked} onClick={() => setDetailTab('history')}>Box history</Button>
        <Button variant="ghost" disabled={blocked} onClick={()=>setLifecycleHistoryOpen(true)}>Status history</Button>
        <Button permission="fab:export" variant="ghost" disabled={blocked} onClick={async () => {setBusy(true);try {const blob=await api.request(`${base}/zones/${selected}/inventory/export`,{method:'POST',responseType:'blob'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='fab-inventory.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){setOperation({error:e.message});}finally{setBusy(false);}}}>Download inventory</Button>
        {canLifecycle && <Button permission="fab:manage" variant="ghost" disabled={blocked} onClick={()=>setLifecycleForm({action:'archive',reason:'Created in error'})}>Archive box</Button>}
        <Button permission="fab:manage" className="fab-delete-box" variant="ghost" disabled={blocked} onClick={() => {setReturnStock(false);setDeleting(true);}}>Remove box</Button>
      </div></details>
    </div>}>
      <div className="fab-approved-context">
        {projectName && <span><strong>Project:</strong> {projectName}</span>}
        <span><strong>Location:</strong> {data.zone.location || ''}</span>
        <span><strong>Holder:</strong> {data.zone.holder_name || data.zone.custodian?.name || ''}{data.zone.holder_phone && <> · <a href={`tel:${data.zone.holder_phone.replace(/[^+0-9]/g,'')}`}>{data.zone.holder_phone}</a></>}</span>
      </div>
      {(data.zone.asset_reference || data.zone.custodian?.name) && <div className="fab-approved-secondary-meta">{data.zone.asset_reference && <span>Vehicle / equipment: {data.zone.asset_reference}</span>}{data.zone.custodian?.name && <span>Custodian: {data.zone.custodian.name}</span>}</div>}
      <div className="fab-view-switch fab-approved-tabs" role="group" aria-label="Box views">
        <Button variant="ghost" aria-pressed={detailTab==='register'} onClick={() => setDetailTab('register')}>Register</Button>
        <Button variant="ghost" aria-pressed={firstAidBox ? historyView : detailTab==='history'} onClick={() => setDetailTab('history')}>History</Button>
        {!firstAidBox && <Button variant="ghost" aria-pressed={detailTab==='handovers'} onClick={() => setDetailTab('handovers')}>Handover history</Button>}
        {(detailTab==='requests' || (!firstAidBox && detailTab==='inspections')) && <Button variant="ghost" aria-pressed="true" disabled>{detailTab==='requests'?'Supply requests':'Inspections'}</Button>}
      </div>
      {firstAidBox && historyView && <div className="fab-box-history-views" role="group" aria-label="History views">
        {[['history','Stock activity'],['handovers','Handovers'],['inspections','Inspections']].map(([value,label]) =>
          <Button key={value} variant="ghost" aria-pressed={detailTab===value} disabled={blocked} onClick={()=>setDetailTab(value)}>{label}</Button>)}
      </div>}
      {detailTab==='register' && <FABRegister key={`${selected}:${data.zone.version}`} api={api} data={data} blocked={blocked} onHistory={()=>setDetailTab('history')} onEditQuantity={row=>setTargetEdit({row,version:data.zone.version,quantity:String(row.required_quantity)})} onRefresh={reload} onChooseBox={showBoxDirectory} actionsTarget={registerActions} replacementTarget={replacementTarget} onPreviewChange={setReplacementOpen}/>}
      {detailTab==='history' && <section className="fab-approved-history" aria-label="Box history"><h3>History</h3><FABHistoryPanel key={selected} api={api} zoneId={selected} onBusyChange={setBusy}/></section>}
      {detailTab==='handovers' && <section className="fab-approved-handovers" aria-label="Handover history"><h3>Handover history</h3><FABHandovers api={api} zoneId={selected}/></section>}
      {detailTab==='inspections' && <FABInspectionPanel api={api} zone={data.zone} inventory={data.inventory} blocked={blocked} onChanged={()=>{setRevision(value=>value+1);zones.reload();setNotice('Inspection updated. Stock balances were not changed.');}}/>}
      <div hidden={detailTab!=='requests'}><FABReplenishment key={selected} api={api} zone={data.zone} inventory={data.inventory} onChanged={() => setRevision(value => value + 1)} /></div>
    </SurfacePanel>))}
    <div className="fab-replacement-slot" ref={setReplacementTarget} />
    </main></div>
    {lifecycleHistoryOpen && data && <RecordDialog title="Box status history" onClose={()=>setLifecycleHistoryOpen(false)}><FABLifecycleHistory api={api} zoneId={selected}/></RecordDialog>}
    {lifecycleForm && data && <FABLifecycleDialog zone={data.zone} value={lifecycleForm} onChange={setLifecycleForm} onClose={()=>setLifecycleForm(null)} onConfirm={()=>run(lifecycleForm.action,`${base}/zones/${selected}/lifecycle`,{zone_version:data.zone.version,...lifecycleForm})} blocked={blocked} busy={busy} feedback={feedback}/>}
    {openingForm && data && <FABOpeningDialog api={api} data={data} onBusyChange={setBusy} onClose={()=>{setOpeningForm(false);setRevision(value=>value+1);}} onSaved={()=>{setOpeningForm(false);setRevision(value=>value+1);setNotice('Opening stock recorded');}} />}
    {assignmentOpen && data && <RecordDialog title="Assign custodian" busy={busy} onClose={()=>setAssignmentOpen(false)}><FABAssignment key={`${selected}:${data.zone.version}`} api={api} zone={data.zone} onBusyChange={setBusy} onSaved={()=>{setAssignmentOpen(false);setRevision(value=>value+1);zones.reload();setNotice('Custodian updated');}} /></RecordDialog>}
    {handoverOpen && data && <RecordDialog title="Handover history" onClose={()=>setHandoverOpen(false)}><FABHandovers api={api} zoneId={selected}/></RecordDialog>}
    {templateForm && data && <RecordDialog title="Add item" wide busy={busy} onClose={()=>setTemplateForm(false)}><form aria-label="Configure FAB Template" onSubmit={event => { event.preventDefault(); if (!medicine) return; run('template', `${base}/zones/${selected}/templates`, { zone_version: data.zone.version, medicine_id: medicine.id, medicine_version: medicine.version, required_quantity: Number(template.required_quantity), opening_quantity: Number(template.opening_quantity || 0), brand: template.brand, expiry_date: template.expiry_date || null, per_unit_cost: template.per_unit_cost || '0' }); }}><fieldset className="worker-fieldset" disabled={blocked}><legend>Configure FAB Template</legend><MedicinePicker key={selected} api={api} value={medicine} onSelect={setMedicine} disabled={blocked} /><div className="form-grid">{[['required_quantity', 'Required Quantity', 1], ['opening_quantity', 'Opening Quantity (optional)', 0]].map(([field, label, min]) => <Field key={field} label={label} type="number" min={min} max="1000000000" step="1" required={field === 'required_quantity'} value={template[field]} onChange={event => setTemplate({ ...template, [field]: event.target.value })} />)}<Field label="Opening Brand" maxLength={200} value={template.brand} onChange={event => setTemplate({ ...template, brand: event.target.value })} /><Field label="Opening Expiry" type="date" value={template.expiry_date} onChange={event => setTemplate({ ...template, expiry_date: event.target.value })} /><Field label="Opening Cost per Unit" type="number" min="0" max="1000000000" step="0.0001" value={template.per_unit_cost} onChange={event => setTemplate({ ...template, per_unit_cost: event.target.value })} /></div><p className="section-note">Opening quantity records usable stock already in this box; it does not reduce central stock.</p><Button permission="fab:manage" type="submit" disabled={!medicine} busy={busy}>Save Template</Button></fieldset></form>{feedback}</RecordDialog>}
    {detailsForm && data && <RecordDialog title="Edit box details" className="fab-box-dialog" wide busy={busy} onClose={()=>setDetailsForm(null)}><form onSubmit={event=>{event.preventDefault();run('details',`${base}/zones/${selected}/details`,{...detailsForm,zone_version:data.zone.version});}}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">Box details</legend><p className="section-note">{boxCode(data.zone)} · Update the holder, contact or placement of this box</p><FABBoxDetails value={detailsForm} onChange={setDetailsForm}/><Button permission="fab:manage" type="submit" busy={busy}>Save box details</Button></fieldset></form>{feedback}</RecordDialog>}
{zoneForm && <RecordDialog title="Add box" className="fab-box-dialog" wide busy={busy||templateLoading} onClose={() => setZoneForm(false)}><form onSubmit={event => { event.preventDefault(); if(blocked||templateLoading||!templateReady||(openingEnabled&&(!openingConfirmed||!zoneItems.some(item=>Number(item.opening_quantity)>0))))return; run('zone', base + (zoneItems.length ? '/zones/from-template' : '/zones'), {...zoneFields,...(zoneItems.length ? {items:zoneItems.map(({medicine_id,medicine_version,required_quantity,opening_quantity,brand,expiry_date})=>({medicine_id,medicine_version,required_quantity:Number(required_quantity),...(openingEnabled?{opening_quantity:Number(opening_quantity||0),brand:brand||'',expiry_date:expiry_date||null}:{})})),...(openingEnabled?{opening_confirmed:openingConfirmed}:{})} : {})}); }}><fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">Add box</legend><p className="section-note">A unique box ID is assigned automatically. Enter its holder or placement below; company login access can be assigned separately.</p><FABBoxDetails value={zoneFields} onChange={setZoneFields} /><FABBoxTemplate api={api} items={zoneItems} onReadyChange={setTemplateReady} onChange={updateZoneItems} disabled={blocked} onBusyChange={setTemplateLoading} openingEnabled={openingEnabled} onOpeningEnabled={setOpeningEnabled} openingConfirmed={openingConfirmed} onOpeningConfirmed={setOpeningConfirmed} /><Button permission="fab:manage" type="submit" disabled={!templateReady||templateLoading||(openingEnabled&&(!openingConfirmed||!zoneItems.some(item=>Number(item.opening_quantity)>0)))} busy={busy}>Save box</Button></fieldset></form>{feedback}</RecordDialog>}
    {deleting && data && <RecordDialog title="Remove box" busy={busy} onClose={() => setDeleting(false)}><p>Delete {data.zone.zone_name}? Any open visit will close. History is retained. Eligible centrally sourced units can return to their original batch; opening, expired or unreturned stock is recorded as removed.</p><form onSubmit={event => { event.preventDefault(); run('delete', `${base}/zones/${selected}/delete`, { zone_version: data.zone.version, return_to_stock: returnStock }); }}><Field label="Return eligible centrally sourced stock" type="checkbox" checked={returnStock} disabled={blocked} onChange={event => setReturnStock(event.target.checked)} /><Button permission="fab:manage" type="submit" disabled={blocked} busy={busy}>Remove box</Button><Button variant="secondary" disabled={busy} onClick={() => setDeleting(false)}>Cancel</Button></form>{feedback}</RecordDialog>}
    {targetEdit && data && <RecordDialog title="Edit standard quantity" busy={busy} onClose={()=>setTargetEdit(null)}><p>{targetEdit.row.medicine_name}</p><form onSubmit={event=>{event.preventDefault();run('editTemplate',`${base}/zones/${selected}/templates/${targetEdit.row.template_id}/update`,{zone_version:targetEdit.version,required_quantity:Number(targetEdit.quantity)});}}><Field label="Standard quantity" type="number" required min="1" max="1000000000" step="1" disabled={blocked} value={targetEdit.quantity} onChange={event=>setTargetEdit({...targetEdit,quantity:event.target.value})}/><Button permission="fab:manage" type="submit" disabled={blocked} busy={busy}>Save standard quantity</Button></form>{feedback}</RecordDialog>}
    {history && <RecordDialog title="FAB History" wide busy={busy} onClose={() => setHistory(null)}><FABHistoryPanel api={api} zoneId={history} onBusyChange={setBusy} /></RecordDialog>}
  </div>;
}
