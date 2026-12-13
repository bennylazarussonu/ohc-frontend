import { AdministratorTreatingDoctor } from './opd-treating-doctor.jsx';
import { OPDWordingDrawer } from './opd-wording-drawer.jsx';
import { TemplateNoteField } from './template-note-field.jsx';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardPlus, ClipboardList, FileText, Save, Stethoscope } from 'lucide-react';
import { Field, Loading, Notice, SurfacePanel, dateTime } from './components.jsx';
import { Button, DataTable, DownloadMenu, FilterBar, FormLayout } from './components/ui/ohc';
import { ClinicalModuleHeader } from './clinical-module-header.jsx';
import './opd-density.css';
import './opd-compact-flow.css';
import { PrescriptionEditor, editorRows, prescriptionPayload } from './opd-prescription-editor.jsx';
import { canAccess } from './access.js';
import { OHCConsultationFields } from './ohc-consultation-shortcuts.jsx';
import { ClinicalHistoryPanel } from './clinical-history.jsx';
import { useClinicalActivation } from './clinical-workflow.jsx';
import { useClinicalSearch } from './clinical-navigation.js';
import { navigate } from './navigation.js';
import { useResource, useRetainedResource } from './hooks.js';
import { ClinicalWorkerPicker } from './clinical-worker-picker.jsx';
import { ClinicalWorkerActions, ClinicalWorkerContext } from './clinical-worker-context.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { WorkerFields, workerPayload, dateOnly } from './worker-fields.jsx';
import { WorkerPanel } from './workers.jsx';
import { OPDReportDialog } from './opd-report.jsx';
import { OPDObservations } from './opd-observations.jsx';
import { PrescriptionQuickFill } from './prescription-fills.jsx';

function SignedInDoctor({ api, onReady }) {
  const resource = useResource(api, '/doctors/me');
  useEffect(() => { onReady(!resource.loading && !resource.error && !!resource.data?.id && resource.data?.available !== false); }, [onReady, resource.loading, resource.error, resource.data]);
  if (resource.loading) return <Loading />;
  if (resource.error || !resource.data?.id || resource.data?.available === false) return <><Notice>Your Doctor profile could not be loaded. Ask the OHC Administrator to check your linked Doctor profile.</Notice><Button variant="secondary" onClick={resource.reload}>Retry Doctor profile</Button></>;
  return <div className="opd-doctor-identity"><Stethoscope size={18} aria-hidden="true" /><div><small>Treating Doctor · signed-in account</small><strong>{resource.data.name}</strong>{resource.data.qualification && <small>{resource.data.qualification}</small>}</div></div>;
}

function buildClinical(form) {
  const data = new FormData(form);
  return {
    presenting_complaint: data.get('presenting_complaint'), weight: Number(data.get('opd_weight')), height: data.get('height') ? Number(data.get('height')) : null, height_reference: data.get('height_reference') ? JSON.parse(data.get('height_reference')) : null, vitals_entry_mode: data.get('vitals_entry_mode') || 'manual', classroom: data.get('classroom') === 'true', classroom_reviewed: data.get('classroom_reviewed') === 'true', clinical_reviewed: data.get('clinical_reviewed') === 'true',
    exam_findings_and_clinical_notes: data.get('exam_findings_and_clinical_notes'), temperature: data.get('temperature') ? Number(data.get('temperature')) : null, heart_rate: data.get('heart_rate') ? Number(data.get('heart_rate')) : null, blood_pressure: data.get('blood_pressure'), spo2: data.get('spo2') ? Number(data.get('spo2')) : null, diagnosis: data.get('diagnosis'), investigations_recommended: data.get('investigations_recommended'), further_advice: data.get('further_advice'), referral_advice: data.get('referral_advice'),
  };
}

function EncounterForm({ api, session, worker, newWorker = false, record, consultation = false, onSaved, onBusyChange, saveTarget }) {
  const formId = useId();
  const clinical = record?.clinical || {};
  const [wordingOpen, setWordingOpen] = useState(null);
  const wordingPanelId = useId();
  const [requestKey] = useState(() => crypto.randomUUID());
  const usesSignedInDoctor = session.user.role === 'DOCTOR' && (!record || record.status === 'For Consultation');
  const [doctorReady, setDoctorReady] = useState(false);
  const [treatingDoctorId, setTreatingDoctorId] = useState(record?.treating_doctor_id || '');
  const usesAdministratorDoctor = session.user.role === 'ADMIN' && canAccess(session, 'opd:complete') && (!record || record.status === 'For Consultation');
  const canFinish = canAccess(session, 'opd:complete') && (usesSignedInDoctor || session.user.role === 'ADMIN' || !!record?.treating_doctor_id);
  const [rows, setRows] = useState(() => editorRows(record?.prescriptions || []));
  const [complaint, setComplaint] = useState(clinical.presenting_complaint || '');
  const [diagnosis, setDiagnosis] = useState(clinical.diagnosis || '');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [prescriptionBusy, setPrescriptionBusy] = useState(false);
  const actionsDisabled = busy || prescriptionBusy || ((usesSignedInDoctor || usesAdministratorDoctor) && !doctorReady);
  const [dirty, setDirty] = useState(false);
  const errorRegion = useRef(null);
  useEffect(() => { if (error) errorRegion.current?.focus(); }, [error]);
  const changeRows = value => { setDirty(true); setRows(value); };
  const wordingAction = field => import.meta.env.VITE_OHC_CONSULTATION_SHORTCUTS !== 'false' && <Button variant="icon" className="opd-wording-toggle opd-field-wording-toggle" aria-label={`${field === 'complaint' ? 'Complaint' : 'Diagnosis'} wording shortcuts`} title={`${field === 'complaint' ? 'Complaint' : 'Diagnosis'} wording shortcuts`} aria-expanded={wordingOpen === field} aria-controls={`${wordingPanelId}-${field}`} disabled={busy} onClick={() => setWordingOpen(field)}><ClipboardPlus size={17} aria-hidden="true" /></Button>;
  const action = <div className="opd-save-controls"><span className="opd-save-status" role="status">{busy ? 'Saving…' : record ? dirty ? 'Unsaved changes' : 'Editing saved OPD' : 'Not saved'}</span><Button permission={record || canFinish ? 'opd:complete' : 'opd:create'} type="submit" form={formId} value={canFinish ? 'Finished' : 'For Consultation'} title={consultation ? 'Save this consultation and prescription' : 'Save this OPD and prescription'} busy={busy} disabled={actionsDisabled}><Save size={16} aria-hidden="true" />Save</Button></div>;
  return <><form id={formId} className="opd-consultation-form opd-compact-flow" onChange={() => setDirty(true)} onSubmit={async event => {
    event.preventDefault(); if (busy || prescriptionBusy || !event.currentTarget.reportValidity()) return;
    const submitter = event.nativeEvent.submitter; const status = record ? 'Finished' : submitter?.value || (canFinish ? 'Finished' : 'For Consultation');
    if (status === 'Finished' && (!canFinish || ((usesSignedInDoctor || usesAdministratorDoctor) && !doctorReady))) { setError(usesAdministratorDoctor ? 'Select an available treating doctor to finish this consultation.' : 'The treating Doctor profile must be ready before saving this consultation.'); return; }
    const prescriptionRows = prescriptionPayload(rows);
    const request = { ...buildClinical(event.currentTarget), presenting_complaint: complaint, diagnosis, prescriptions: prescriptionRows, status };
    if (status === 'Finished' && usesAdministratorDoctor) request.treating_doctor_id = treatingDoctorId;
    if (record) request.version = record.version;
    else { request.request_key = requestKey; if (newWorker) { const { version: _version, ...details } = workerPayload(event.currentTarget); request.new_worker = details; } else { request.worker_id = worker.id; request.worker_version = worker.version; } }
    setBusy(true); onBusyChange?.(true); setError('');
    try { const saved = record ? await api.patch(`/opd/${record.id}`, request) : await api.post('/opd', request); const dispenseRequests = status === 'Finished' ? rows.flatMap((row, index) => row.dispense_on_save && row.medicine_id && saved.prescriptions?.[index]?.id && saved.prescriptions[index].medicine_id === row.medicine_id ? [{ prescription_id: saved.prescriptions[index].id, medicine_id: row.medicine_id, units: Number(row.dispense_quantity) }] : []) : []; onSaved(saved, submitter?.value, dispenseRequests); }
    catch (e) { setError(e.message); } finally { setBusy(false); onBusyChange?.(false); }
  }}>{saveTarget ? createPortal(action, saveTarget) : <header className="opd-local-save-bar"><strong>{worker?.name || 'New worker'}</strong>{action}</header>}<fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">OPD clinical record</legend>
    {newWorker && <FormLayout title="New worker details"><div className="opd-new-worker-fields"><WorkerFields api={api} worker={{}} includeClinical={false} /></div></FormLayout>}
    {usesAdministratorDoctor && <div className="opd-encounter-toolbar"><AdministratorTreatingDoctor api={api} userId={session.user.id} selectedId={treatingDoctorId} onSelected={setTreatingDoctorId} onReady={setDoctorReady} disabled={busy} /></div>}
    {!usesAdministratorDoctor && (usesSignedInDoctor || record?.treating_doctor?.name) && <div className="opd-encounter-toolbar">{usesSignedInDoctor ? <SignedInDoctor api={api} onReady={setDoctorReady} /> : <div className="opd-doctor-identity"><Stethoscope size={18} aria-hidden="true" /><div><small>Treating Doctor · saved with this visit</small><strong>{record.treating_doctor.name}</strong></div></div>}</div>}
    <div className="opd-current-recorder">{record ? 'Editing as' : 'Logged in'}: <strong>{session.user.name}</strong></div>
    <div className="opd-observations-strip"><OPDObservations key={record?.worker_id || worker?.id || 'new'} api={api} workerId={!newWorker ? record?.worker_id || worker?.id : undefined} record={record} clinical={clinical} disabled={busy} canVerify={canFinish && ['ADMIN', 'DOCTOR'].includes(session.user.role)} onChanged={() => setDirty(true)} /></div>
    <div className="opd-consultation-overview"><FormLayout title="Consultation"><div className="opd-notes-grid">
      <OHCConsultationFields compact shortcutsOpen={false} showShortcutToggle={false} shortcutPanelId={wordingPanelId} api={api} session={session} complaint={complaint} diagnosis={diagnosis} complaintAction={wordingAction('complaint')} diagnosisAction={wordingAction('diagnosis')} onComplaintChange={value => { setDirty(true); setComplaint(value); }} onDiagnosisChange={value => { setDirty(true); setDiagnosis(value); }} disabled={busy} onTemplate={value => changeRows(editorRows(value))} />
      <div className="opd-examination-notes"><TemplateNoteField template="opd.exam_findings_and_clinical_notes" onDraftChange={() => setDirty(true)} label="Examination findings / clinical notes" name="exam_findings_and_clinical_notes" multiline rows={3} maxLength={10000} defaultValue={clinical.exam_findings_and_clinical_notes || ''} /></div>
    </div></FormLayout>
    </div>
    <div className="opd-treatment-overview"><section className="compact-opd-prescription" aria-label="Prescription editor">{canAccess(session, 'opd:prescribe') ? <PrescriptionEditor api={api} rows={rows} onChange={changeRows} disabled={busy} onBusyChange={setPrescriptionBusy} canDispense={canAccess(session, 'dispense:fill') && canAccess(session, 'stock:read')} suppliedById={Object.fromEntries((record?.dispensing?.rows || []).map(row => [row.id, row.supplied_units]))} /> : <p className="section-note">Prescribing is completed by an authorised clinician. You can save the visit for consultation.</p>}</section>
    <section className="opd-advice" aria-label="Advice, investigations and referral"><h3 className="opd-advice-heading"><FileText size={18} aria-hidden="true" />Advice, investigations &amp; referral</h3><div className="opd-advice-grid">{[['investigations_recommended', 'Investigations recommended'], ['further_advice', 'Further advice'], ['referral_advice', 'Referral advice']].map(([name,label]) => <TemplateNoteField key={name} template={`opd.${name}`} onDraftChange={() => setDirty(true)} label={label} name={name} multiline rows={2} maxLength={5000} defaultValue={clinical[name] || ''} />)}</div></section></div>
  </fieldset><div ref={errorRegion} tabIndex={-1}><Notice>{error}</Notice></div></form>
    {['complaint', 'diagnosis'].map(field => <OPDWordingDrawer key={field} id={`${wordingPanelId}-${field}`} api={api} session={session} field={field} open={wordingOpen === field} value={field === 'complaint' ? complaint : diagnosis} onClose={() => setWordingOpen(null)} onApply={value => { if (field === 'complaint') setComplaint(value); else setDiagnosis(value); setDirty(true); }} />)}</>;

}

function ExistingWorkerEntry({ api, session, workerId, onChange, onSaved, busy, onBusyChange, active }) {
  const worker = useRetainedResource(api, `/workers/${workerId}`); const [editing, setEditing] = useState(false), [saveTarget, setSaveTarget] = useState(null);
  if (!worker.data) return worker.loading ? <Loading /> : <><Notice>{worker.error}</Notice><Button variant="secondary" onClick={onChange}>Change worker</Button></>;
  return <><ClinicalWorkerContext active={active} sticky worker={worker.data} actions={<><ClinicalWorkerActions disabled={busy} onChange={onChange} onEdit={(session.permissions.includes('workers:manage') || session.permissions.includes('workers:update')) ? () => setEditing(true) : undefined} onReload={worker.reload} /><span className="opd-save-slot" ref={setSaveTarget} /></>}>
    <Notice>{worker.error ? `Unable to refresh worker details: ${worker.error}. Reload before saving.` : ''}</Notice>
    <div className="opd-case-layout"><div className="opd-case-editor"><EncounterForm api={api} session={session} worker={worker.data} saveTarget={saveTarget} onSaved={onSaved} onBusyChange={onBusyChange} /></div><aside className="opd-history-column"><ClinicalHistoryPanel api={api} workerId={workerId} kind="opd" organisation={session.organisation} compact /></aside></div>
    </ClinicalWorkerContext>
    {editing && <WorkerPanel api={api} target={{ id: workerId, mode: 'edit' }} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); worker.reload(); }} />}
  </>;
}

function OPDEntry({ api, session, onSaved, initialWorkerId }) {
  const [mode, setMode] = useState(initialWorkerId ? 'existing' : 'search'); const [workerId, setWorkerId] = useState(initialWorkerId || null);
  const [entries, setEntries] = useState(initialWorkerId ? { [initialWorkerId]: 0 } : {}), [newEntry, setNewEntry] = useState(null), [busy, setBusy] = useState(false);
  const saved = entry => (record, action, dispenseRequests) => { if (entry === 'new') setNewEntry(value => value + 1); else setEntries(previous => ({ ...previous, [entry]: previous[entry] + 1 })); onSaved(record, action, dispenseRequests); };
  return <SurfacePanel title="New OPD" className="opd-entry-panel"><div className="clinical-entry">
    <div hidden={mode !== 'search'}><ClinicalWorkerPicker api={api} active={mode === 'search'} disabled={busy} onNew={canAccess(session, 'workers:create') ? () => { if (newEntry === null) setNewEntry(0); setMode('new'); } : undefined} onSelect={worker => { setEntries(previous => Object.hasOwn(previous, worker.id) ? previous : { ...previous, [worker.id]: 0 }); setWorkerId(worker.id); setMode('existing'); }} />{Object.keys(entries).length > 0 && <p className="clinical-picker-hint">Open entries are kept separately for each worker while you change selection.</p>}</div>
    {newEntry !== null && <div hidden={mode !== 'new'}><Button disabled={busy} variant="secondary" onClick={() => setMode('search')}>Search existing worker</Button><EncounterForm key={newEntry} api={api} session={session} newWorker onSaved={saved('new')} onBusyChange={setBusy} /></div>}
    {Object.entries(entries).map(([id, generation]) => <div key={id} hidden={mode !== 'existing' || workerId !== id}><ExistingWorkerEntry key={`${id}:${generation}`} active={mode === 'existing' && workerId === id} api={api} session={session} workerId={id} busy={busy} onBusyChange={setBusy} onChange={() => initialWorkerId ? navigate('?view=workers') : setMode('search')} onSaved={saved(id)} /></div>)}
  </div></SurfacePanel>;
}

export function OPDRecord({ api, session, target, onClose, onSaved }) {
  const reportOpener = useRef(document.activeElement);
  const resource = useResource(api, `/opd/${target.id}`);
  const [saved, setSaved] = useState(null), [fill, setFill] = useState(null), [busy, setBusy] = useState(false), [saveTarget, setSaveTarget] = useState(null);
  if (resource.loading || resource.error) return <RecordDialog title={target.edit ? 'Edit OPD' : 'OPD Report'} onClose={onClose}>{resource.loading ? <Loading /> : <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></>}</RecordDialog>;
  if (fill) return <PrescriptionQuickFill api={api} record={fill.record} requestedQuantities={fill.requests} onSaved={()=>{}} onClose={latest=>{setFill(null);setSaved(latest || fill.record);}} />;
  if (saved) return <OPDReportDialog api={api} record={saved} organisation={session.organisation} returnFocusRef={reportOpener} onClose={() => { onSaved(); }} />;
  if (!target.edit) return <OPDReportDialog api={api} record={resource.data} organisation={session.organisation} returnFocusRef={reportOpener} onClose={onClose} />;
  return <RecordDialog title={target.consultation ? 'Doctor Consultation' : 'Edit OPD'} description={`OPD ${resource.data.number} · ${resource.data.treating_doctor?.name || 'Awaiting Doctor'}`} className="opd-editor-dialog" busy={busy} onClose={onClose}><ClinicalWorkerContext sticky worker={resource.data.worker} actions={<span className="opd-save-slot" ref={setSaveTarget} />}><p className="opd-record-source">Recorded by {resource.data.handler.name} · {resource.data.handler.role}{resource.data.created_at ? ` · ${dateTime(resource.data.created_at)}` : ''}</p><div className="opd-case-layout"><div className="opd-case-editor"><EncounterForm api={api} session={session} worker={resource.data.worker} record={resource.data} saveTarget={saveTarget} consultation={target.consultation} onSaved={(record,_action,requests)=>requests?.length?setFill({record,requests}):setSaved(record)} onBusyChange={setBusy} /></div><aside className="opd-history-column"><ClinicalHistoryPanel api={api} workerId={resource.data.worker_id} kind="opd" organisation={session.organisation} compact excludeRecordId={resource.data.id} /></aside></div></ClinicalWorkerContext></RecordDialog>;
}

function OPDList({ api, session, consultation = false, revision, onSaved }) {
  const [search, setSearch] = useState(''); const [dates, setDates] = useState({ date_from: '', date_to: '' }); const [page, setPage] = useState(1); const [retry, setRetry] = useState(0); const [state, setState] = useState({ key: null }); const [target, setTarget] = useState(null);
  const [status, setStatus] = useState('all');
  const canEdit = canAccess(session, consultation ? 'opd:consult' : 'opd:update', session.user.role !== 'EMPLOYEE');
  const key = JSON.stringify([search, dates, page, revision, retry, consultation, status]);
  useEffect(() => { let active = true; const timer = setTimeout(() => api.post('/opd/search', { search, page, status: consultation ? 'For Consultation' : status, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }).then(data => { if (active) setState({ key, data }); }).catch(error => { if (active) setState({ key, error: error.message }); }), 250); return () => { active = false; clearTimeout(timer); }; }, [api, search, dates, page, key, consultation, status]);
  const title = consultation ? 'Awaiting consultation' : 'OPD & prescription records';
  const toolbar = <FilterBar density="compact" className="opd-list-filters">{!consultation && <Field label="Visit status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">All OPDs</option><option value="For Consultation">Awaiting consultation</option><option value="Finished">Finished consultations</option></Field>}<Field label={consultation ? 'Search consultation queue' : 'Search OPD reports'} type="search" value={search} maxLength={250} onChange={event => { setSearch(event.target.value); setPage(1); }} />{[['date_from', 'From date'], ['date_to', 'To date']].map(([name, label]) => <Field key={name} label={label} type="date" value={dates[name]} onChange={event => { setDates({ ...dates, [name]: event.target.value }); setPage(1); }} />)}<Button variant="ghost" onClick={() => { setSearch(''); setDates({ date_from: '', date_to: '' }); setStatus('all'); setPage(1); }}>Clear filters</Button>{!consultation && canAccess(session, 'opd:export', session.user.role !== 'EMPLOYEE') && <ExportButton api={api} search={search} dates={dates} status={status} />}</FilterBar>;
  const columns = [
    { id: 'worker', header: 'Worker / OPD', cell: row => <><strong>{row.worker.name}</strong><small className="cell-subtitle">{row.worker.employee_id || 'Employee ID not recorded'} · OPD {row.number}</small></> },
    { id: 'date', header: 'Visit date', cell: row => dateOnly(row.encounter_date || row.created_at?.slice(0,10)) },
    { id: 'complaint', header: 'Complaint / diagnosis', cell: row => <>{row.clinical.presenting_complaint}<small className="cell-subtitle">{row.clinical.diagnosis || 'Diagnosis not recorded'}</small></> },
    { id: 'prescription', header: 'Prescription', cell: row => (row.prescriptions || []).length ? `${row.prescriptions.length} medicine${row.prescriptions.length === 1 ? '' : 's'}` : 'No medicines recorded' },
    { id: 'doctor', header: 'Treating doctor', cell: row => row.treating_doctor?.name || 'Awaiting Doctor' },
    { id: 'status', header: 'Status', cell: row => <span className={`clinical-state clinical-state-${row.status === 'Finished' ? 'success' : 'attention'}`}>{row.status || 'Not recorded'}</span> },
    { id: 'handler', header: 'Recorded by', cell: row => row.handler.name },
    { id: 'action', header: 'Action', cell: row => <div className="worker-row-actions"><Button variant="ghost" onClick={() => setTarget({ id: row.id })}><FileText size={15} aria-hidden="true" />View OPD / prescription {row.number}</Button>{canEdit && <Button permission={consultation ? "opd:consult" : "opd:update"} variant="secondary" onClick={() => setTarget({ id: row.id, edit: true, consultation })}>{consultation ? 'Consult' : `Edit OPD ${row.number}`}</Button>}</div> },
  ];
  return <><DataTable title={title} caption={title} tableClassName="opd-record-table clinical-record-table" toolbar={toolbar} meta="Latest visit first" columns={columns.map(column => ({ ...column, className: 'clinical-cell-' + column.id }))} rowKey={row => row.id} rows={state.key === key ? state.data?.items || [] : []} loading={state.key !== key} error={state.key === key ? state.error : ''} onRetry={() => setRetry(value => value + 1)} emptyTitle={consultation ? 'No OPDs awaiting consultation' : 'No OPD reports found'} emptyDescription="Clear filters or record a new encounter." pagination={{ page, total: state.data?.total || 0, pageSize: 10, onPage: setPage }} />
    {target && <OPDRecord key={`${target.id}:${target.edit}:${target.consultation}`} api={api} session={session} target={target} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); onSaved(); }} />}
  </>;

}

function ExportButton({ api, search, dates, status }) {
  const [busy, setBusy] = useState(false), [open, setOpen] = useState(false), [error, setError] = useState('');
  return <div><DownloadMenu label="Download OPD reports" open={open} onOpenChange={setOpen} busy={busy}><p>All reports matching the current search and dates.</p><Button permission="opd:export" variant="secondary" busy={busy} disabled={busy} onClick={async () => { setBusy(true); setError(''); try { const blob = await api.request('/opd/export', { method: 'POST', responseType: 'blob', body: JSON.stringify({ search, status, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }) }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'OPD_Reports.xlsx'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setOpen(false); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>Download Excel</Button></DownloadMenu><Notice>{error}</Notice></div>;
}

export function OPDPage({ api, session, initialWorkerId, active = true }) {
  const activation = useClinicalActivation(active);
  const route = useClinicalSearch();
  const [appliedRoute, setAppliedRoute] = useState(null);
  const [tab, setTab] = useState(canAccess(session, 'opd:create') && initialWorkerId ? 'new' : canAccess(session, 'opd:reports', session.user.role !== 'EMPLOYEE') ? 'reports' : 'new'); const [revision, setRevision] = useState(0); const [saved, setSaved] = useState(null);
  const canReview = canAccess(session, 'opd:reports', session.user.role !== 'EMPLOYEE'); const sections = [...(canReview ? [['reports', 'OPD records', FileText]] : []), ...(canReview ? [['consultation', 'For Consultation', ClipboardList]] : []), ...(canAccess(session, 'opd:create') ? [['new', 'New OPD', Stethoscope]] : [])];
  const routeKey = `${activation}:${route}`;
  if (active && routeKey !== appliedRoute) {
    setAppliedRoute(routeKey);
    const params = new URLSearchParams(route), requestedTab = params.get('tab');
    if (!initialWorkerId && params.get('view') === 'opd' && sections.some(([value]) => value === requestedTab)) setTab(requestedTab);
  }
  const [quickFill,setQuickFill] = useState(null);
  const savedRecord = (record,_action,requests) => { setRevision(value => value + 1); setTab('new'); if (requests?.length) setQuickFill({record,requests}); else setSaved(record); };
  return <div className="opd-workspace"><ClinicalModuleHeader title="OPD & Prescription" icon={Stethoscope} items={sections} current={tab} onChange={value => { setTab(value); setRevision(current => current + 1); }} />
    {canAccess(session, 'opd:create') && <div hidden={tab !== 'new'}><OPDEntry api={api} session={session} onSaved={savedRecord} initialWorkerId={initialWorkerId} /></div>}{canReview && <>{canReview && <div hidden={tab !== 'consultation'}><OPDList api={api} session={session} consultation revision={`${revision}:${activation}`} onSaved={() => setRevision(value => value + 1)} /></div>}<div hidden={tab !== 'reports'}><OPDList api={api} session={session} revision={`${revision}:${activation}`} onSaved={() => setRevision(value => value + 1)} /></div></>}
    {quickFill && <PrescriptionQuickFill api={api} record={quickFill.record} requestedQuantities={quickFill.requests} onSaved={()=>{}} onClose={latest=>{setQuickFill(null);setSaved(latest || quickFill.record);}} />}{saved && <OPDReportDialog api={api} record={saved} organisation={session.organisation} onClose={() => setSaved(null)} />}
  </div>;
}
