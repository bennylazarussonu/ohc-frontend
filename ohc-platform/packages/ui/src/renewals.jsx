import { useDraftWording } from './wording-context.jsx';
import { ClinicalMeasurements } from './clinical-measurements.jsx';
import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import './renewal-density.css';
import { canAccess } from './access.js';
import { Button, Field, Loading, Notice, SurfacePanel } from './components.jsx';
import { ClipboardCheck, ClipboardList, FileText, ShieldCheck, UserRound } from 'lucide-react';
import { DataTable, FilterBar } from './components/ui/ohc';
import { ClinicalSteps, ClinicalStatus, useClinicalActivation } from './clinical-workflow.jsx';
import { ClinicalModuleHeader } from './clinical-module-header.jsx';
import { navigate } from './navigation.js';
import { useResource } from './hooks.js';
import { ClinicalWorkerPicker } from './clinical-worker-picker.jsx';
import { ClinicalWorkerActions, ClinicalWorkerContext } from './clinical-worker-context.jsx';
import { renewalFindings, VisionFields, visionFields } from './clinical-examination-fields.jsx';
import { RenewalExaminationFields as RenewalFields } from './renewal-examination-fields.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { RenewalReportDialog } from './renewal-report.jsx';
import { bloodLabel, dateOnly } from './worker-fields.jsx';
import { WorkerPanel } from './workers.jsx';
import { randomNormalRenewalFindings } from './clinical-prefill.js';
import { ClinicalRowDetails } from './clinical-row-details.jsx';
import { RenewalDoctorCertification } from './renewal-doctor-certification.jsx';

export function VisionDialog({ vision, wordingContext, onClose, onSaved }) {
  const [error, setError] = useState('');
  return <RecordDialog className="clinical-module-workspace clinical-exam-dialog compact-clinical-dialog" title="Vision" trapFocus onClose={onClose}><p className="section-note">Record current acuity. Enter all four corrected acuities if glasses were tested.</p><form onSubmit={event => {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(visionFields.map(([key]) => [key, data.get(key).trim()]));
    const corrected = visionFields.filter(([key]) => key.endsWith('_w')).map(([key]) => values[key]);
    if (corrected.some(Boolean) && !corrected.every(Boolean)) { setError('Enter all four corrected acuities or leave all blank.'); return; }
    onSaved(values);
  }}><VisionFields wordingContext={wordingContext} vision={vision || {}} /><Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit">Save Vision</Button></div></form></RecordDialog>;
}

function RenewalExaminationForm({ api, session, history, disabled = false, onSaved, onBusyChange, onReloadDoctor, actionTarget }) {
  const text = useDraftWording();
  const formId = useId();
  const [requestKey] = useState(() => crypto.randomUUID());
  const [classroom] = useState(() => history?.classroom_prefill || null);
  const [prefill] = useState(() => history?.classroom_prefill || { findings: randomNormalRenewalFindings(history?.worker, text('examination.general')), vision: null });
  const [vision, setVision] = useState(() => prefill.vision || null);
  const [visionReviewed, setVisionReviewed] = useState(false);
  const [visionOpen, setVisionOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const worker = history?.worker;
  const [assessment,setAssessment]=useState('');
  const [certificationRevision,setCertificationRevision]=useState(0);
  const isDoctor=session.user.role==='DOCTOR';
  const certification=history?.certification_prefill;
  const reviewDisabled = disabled || busy || assessment === 'Unfit' || (isDoctor && !certification?.doctor);
  const action = <div className="renewal-save-controls"><span role="status">{busy ? 'Preparing preview...' : assessment === 'Unfit' ? 'Renewal deferred' : 'Not saved'}</span><Button permission="renewals:create" type="submit" form={formId} disabled={reviewDisabled} busy={busy} title="Review the report before confirming this renewal"><ClipboardCheck size={16} aria-hidden="true" />Review renewal</Button></div>;

  return <>
    <form id={formId} className="clinical-renewal-form" onChangeCapture={event=>{if(!event.target.closest('[data-clinical-wording-draft]')&&event.target.name!=='certification_reviewed')setCertificationRevision(value=>value+1);}} onClickCapture={event=>{if(!event.target.closest('[data-clinical-wording-draft], [data-clinical-wording-toggle]')&&event.target.closest('button[type="button"]'))setCertificationRevision(value=>value+1);}} onSubmit={async event => {
      event.preventDefault(); if (busy || disabled) return;
      if(assessment==='Unfit'){setError('Renewal is deferred for this Unfit assessment. Existing validity has not been changed.');return;}
      const form = event.currentTarget; const fields = new FormData(form);
      const request = { request_key: requestKey, findings: renewalFindings(form, vision), previous_renewal_date: fields.get('previous_renewal_date') || null };
      if(fields.get('renewal_assessment'))request.assessment=fields.get('renewal_assessment');
      if(isDoctor){
        if(!certification?.doctor || !fields.get('certification_reviewed')){setError('Review and approve your Doctor certification before continuing.');return;}
        request.assessment='Fit';
        request.certification={doctor_profile_key:certification.doctor_profile_key,statement:fields.get('doctor_certification_statement'),reviewed:true};
      }
      request.worker_id = worker.id; request.worker_version = worker.version;
      if (classroom) request.classroom = true;
      setBusy(true); onBusyChange?.(true); setError('');
      try { const result = await api.post('/id-renewals/preview', request); if (result.already_saved) onSaved(result.report); else setPreview(result); }
      catch (e) { setError(e.message); } finally { setBusy(false); onBusyChange?.(false); }
    }}>{actionTarget ? createPortal(action, actionTarget) : <div className="renewal-local-actions">{action}</div>}<fieldset className="worker-fieldset" disabled={disabled || busy}><legend className="sr-only">ID renewal examination</legend>
      <details className="compact-renewal-history"><summary>Last renewal · {worker?.last_id_renewal_date ? dateOnly(worker.last_id_renewal_date) : 'Not recorded'}</summary><div className="form-grid"><Field label="Last Date of Renewal" name="previous_renewal_date" type="date" defaultValue={worker?.last_id_renewal_date || ''} disabled={!!worker?.last_id_renewal_date} hint={worker?.last_id_renewal_date ? 'Taken from recorded history.' : 'Only needed if no previous renewal is recorded. Leave blank if unknown.'} /></div></details>
      {!prefill && <ClinicalMeasurements key={worker?.id} api={api} workerId={worker?.id} target="renewal" disabled={disabled || busy} />}
      <RenewalFields vision={vision} visionReviewed={visionReviewed} findings={prefill.findings || { blood: worker?.blood || null }} onAssessmentChange={setAssessment} onDraftChange={() => setCertificationRevision(value => value + 1)} visionActions={<div className="worker-actions fcacc-actions"><Button variant="secondary" onClick={() => setVisionOpen(true)}>{vision ? 'Review vision' : 'Enter vision'}</Button>{vision && <Button variant="secondary" onClick={() => { setVision(null); }}>Clear vision findings</Button>}</div>} />
      {isDoctor && <RenewalDoctorCertification key={`${worker.id}:${worker.version}:${history.today || ''}`} prefill={certification} revision={certificationRevision} disabled={disabled || busy || assessment==='Unfit'} onReload={onReloadDoctor} />}
    </fieldset><Notice>{error}</Notice><p className="renewal-review-note">Review the report before confirming. Nothing is saved until you confirm.</p></form>
    {visionOpen && <VisionDialog wordingContext="renewal" vision={vision} onClose={() => setVisionOpen(false)} onSaved={value => { setVision(value); setVisionReviewed(true); setVisionOpen(false); setCertificationRevision(previous=>previous+1); }} />}
    {preview && <RenewalReportDialog api={api} record={preview.report} organisation={session.organisation} preview busy={busy} error={error} onClose={() => { if (!busy) { setPreview(null); setError(''); } }} onConfirm={async () => {
      if (busy) return;
      setBusy(true); onBusyChange?.(true); setError('');
      try { const saved = await api.post('/id-renewals', preview.payload); setPreview(null); onSaved(saved); }
      catch (e) { setError(e.message); } finally { setBusy(false); onBusyChange?.(false); }
    }} />}
  </>;
}

function useWorkerHistory(api, workerId) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ data: null, error: '', key: null });
  const key = `${workerId}:${revision}`;
  useEffect(() => {
    let active = true;
    api.request(`/id-renewals/workers/${workerId}/latest`).then(data => { if (active) setState({ data, error: '', key }); })
      .catch(e => { if (active) setState(previous => ({ ...previous, error: e.message, key })); });
    return () => { active = false; };
  }, [api, workerId, key]);
  return { ...state, loading: state.key !== key, reload: () => setRevision(v => v + 1) };
}

function WorkerValidityView({ api, session, workerId, active }) {
  const resource = useResource(api, `/id-renewals/workers/${workerId}/latest`);
  const [reportOpen, setReportOpen] = useState(false);
  if (resource.loading) return <Loading />;
  if (resource.error || !resource.data?.worker) return <><Notice>{resource.error || 'Worker details could not be loaded.'}</Notice><Button variant="secondary" onClick={resource.reload}>Retry worker details</Button><a className="button button-secondary" href="?view=workers">Open workers</a></>;
  const { worker, latest, eligibility } = resource.data;
  return <SurfacePanel title="Worker details & ID validity">
    <ClinicalWorkerContext worker={worker} active={active} actions={<Button variant="secondary" onClick={resource.reload}>Refresh worker details</Button>} />
    <dl className="worker-details" aria-label="Current ID validity">
      <div><dt>Worker ID</dt><dd>{worker.number}</dd></div>
      <div><dt>ID status</dt><dd>{worker.id_status || 'Not recorded'}</dd></div>
      <div><dt>Last examination / renewal</dt><dd>{dateOnly(worker.last_id_renewal_date)}</dd></div>
      <div><dt>Valid through</dt><dd>{dateOnly(worker.id_valid_until)}</dd></div>
      <div><dt>Renewal available from</dt><dd>{dateOnly(eligibility?.eligible_on)}</dd></div>
    </dl>
    <p className="section-note">You can view this worker’s details and ID validity. An authorised colleague must complete any ID renewal.</p>
    {eligibility?.reason && <p className="section-note">{eligibility.reason}</p>}
    {latest ? <Button variant="secondary" onClick={() => setReportOpen(true)}>View latest renewal report</Button> : <p className="section-note">No ID renewal report has been recorded. The validity above includes any approved Pre-employment examination.</p>}
    {reportOpen && latest && <RenewalReportDialog api={api} record={latest} organisation={session.organisation} onClose={() => setReportOpen(false)} />}
  </SurfacePanel>;
}

function ExistingWorkerRenewal({ api, session, workerId, onSaved, onChange, busy, onBusyChange, active }) {
  const history = useWorkerHistory(api, workerId);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
  const [previousOpen, setPreviousOpen] = useState(false);
  const [actionTarget, setActionTarget] = useState(null);
  return <>
    {history.loading && !history.data ? <Loading /> : history.error && !history.data ? <><Notice>{history.error}</Notice><Button variant="secondary" onClick={history.reload}>Retry worker history</Button><Button variant="secondary" onClick={onChange}>Change worker</Button></> : history.data && <>
      <ClinicalWorkerContext active={active} sticky worker={history.data.worker} actions={<><ClinicalWorkerActions disabled={busy} reloading={history.loading} onChange={onChange} onEdit={(session.permissions.includes('workers:manage') || session.permissions.includes('workers:update')) ? () => setEditing(true) : undefined} onReload={history.reload} /><span className="renewal-action-slot" ref={setActionTarget} /></>}>
      <Notice success>{message}</Notice><div className="renewal-flow-meta"><ClinicalSteps steps={['Eligibility', 'Examination', 'Review', 'Confirmation']} current={history.data.eligibility.allowed ? 1 : 0} /><div className="clinical-eligibility"><ClinicalStatus tone={history.data.eligibility.allowed ? 'success' : 'attention'}>{history.data.eligibility.allowed ? 'Eligible for renewal' : 'Renewal unavailable'}</ClinicalStatus><span>{history.data.eligibility.reason}</span></div></div>
      <Notice>{history.error ? `Unable to refresh worker history: ${history.error}. Your findings are kept. Refresh worker details before saving.` : ''}</Notice>
      <RenewalExaminationForm actionTarget={actionTarget} api={api} session={session} history={history.data} disabled={history.loading || !!history.error || !history.data.eligibility.allowed} onSaved={onSaved} onBusyChange={onBusyChange} onReloadDoctor={history.reload} />
      {history.data.latest ? <details className="clinical-reference"><summary>Previous renewal · {dateOnly(history.data.latest.date_of_renewal)}</summary><dl className="worker-details">{[['General condition', history.data.latest.findings.general_condition], ['Blood group', bloodLabel(history.data.latest.findings.blood)], ['Height (cm)', history.data.latest.findings.height], ['Weight (kg)', history.data.latest.findings.weight], ['Vertigo test', history.data.latest.findings.vertigo_test_passed], ['Remarks', history.data.latest.findings.remarks || 'Not recorded']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><Button variant="secondary" onClick={() => setPreviousOpen(true)}>View previous renewal</Button></details> : <p className="section-note">No previous renewal report recorded. Known worker ID validity is shown above.</p>}
      </ClinicalWorkerContext>
      {editing && <WorkerPanel api={api} target={{ id: workerId, mode: 'edit' }} onClose={() => setEditing(false)} onSaved={text => { setEditing(false); setMessage(text); history.reload(); }} />}
      {previousOpen && history.data.latest && <RenewalReportDialog api={api} record={history.data.latest} organisation={session.organisation} onClose={() => setPreviousOpen(false)} />}
    </>}
  </>;
}

function RenewalEntry({ api, session, onSaved, initialWorkerId }) {
  const [mode, setMode] = useState(initialWorkerId ? 'existing' : 'search');
  const [workerId, setWorkerId] = useState(initialWorkerId || null);
  const [savedRecord, setSavedRecord] = useState(null);
  const [entries, setEntries] = useState(initialWorkerId ? { [initialWorkerId]: 0 } : {}), [busy, setBusy] = useState(false);
  const saved = entry => record => { setSavedRecord(record); setEntries(previous => ({ ...previous, [entry]: previous[entry] + 1 })); if (!initialWorkerId) { setMode('search'); setWorkerId(null); } onSaved(); };
  return <SurfacePanel title="Worker examination" className="compact-renewal-entry">
    <div className="clinical-entry"><div hidden={mode !== 'search'}><p className="section-note">ID Renewal is for registered workers. New candidates start in <a href="?view=pre-emp">Pre-employment</a>.</p><ClinicalWorkerPicker api={api} active={mode === 'search'} disabled={busy} onSelect={worker => { setEntries(previous => Object.hasOwn(previous, worker.id) ? previous : { ...previous, [worker.id]: 0 }); setWorkerId(worker.id); setMode('existing'); }} />{Object.keys(entries).length > 0 && <p className="clinical-picker-hint">Open entries are kept separately for each worker while you change selection.</p>}</div>
      {Object.entries(entries).map(([id, generation]) => <div key={id} hidden={mode !== 'existing' || workerId !== id}><ExistingWorkerRenewal key={`${id}:${generation}`} active={mode === 'existing' && workerId === id} api={api} session={session} workerId={id} busy={busy} onBusyChange={setBusy} onChange={() => initialWorkerId ? navigate('?view=workers') : setMode('search')} onSaved={saved(id)} /></div>)}
    </div>
    {savedRecord && <RenewalReportDialog api={api} record={savedRecord} organisation={session.organisation} onClose={() => setSavedRecord(null)} />}
  </SurfacePanel>;
}

function EditRenewalForm({ api, record, onClose, onSaved }) {
  const [vision, setVision] = useState(record.findings.vision);
  const [visionOpen, setVisionOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <RecordDialog className="clinical-module-workspace clinical-exam-dialog compact-clinical-dialog compact-renewal-dialog" title="Edit ID Renewal" trapFocus busy={busy} onClose={onClose}><p><strong>{record.worker.name}</strong> · Renewal {record.number} · {dateOnly(record.date_of_renewal)}</p><p className="section-note">Corrections update examination findings. Identity and renewal dates stay fixed; historical corrections do not replace later worker results.</p>
    <form onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      const findings = renewalFindings(event.currentTarget, vision);
      setBusy(true); setError('');
      try { await api.patch(`/id-renewals/${record.id}`, { version: record.version, worker_version: record.worker_current_version, findings }); onSaved(); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}><fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">Corrected findings</legend><RenewalFields vision={vision} findings={record.findings} visionActions={<div className="worker-actions fcacc-actions"><Button variant="secondary" onClick={() => setVisionOpen(true)}>{vision ? 'Review vision' : 'Enter vision'}</Button>{vision && <Button variant="secondary" onClick={() => { setVision(null); }}>Clear vision findings</Button>}</div>} /></fieldset><Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button permission="renewals:update" type="submit" disabled={busy} busy={busy}>Save Changes</Button></div></form>
    {visionOpen && <VisionDialog wordingContext="renewal" vision={vision} onClose={() => setVisionOpen(false)} onSaved={value => { setVision(value); setVisionOpen(false); }} />}
  </RecordDialog>;
}

function RenewalRecord({ api, target, session, onClose, onSaved }) {
  const resource = useResource(api, `/id-renewals/${target.id}`);
  if (resource.loading || resource.error) return <RecordDialog title={target.edit ? 'Edit ID Renewal' : 'ID Renewal Report'} onClose={onClose}>{resource.loading ? <Loading /> : <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></>}</RecordDialog>;
  return target.edit ? <EditRenewalForm api={api} record={resource.data} onClose={onClose} onSaved={onSaved} /> : <RenewalReportDialog api={api} record={resource.data} organisation={session.organisation} onClose={onClose} />;
}

function RenewedList({ api, session, revision, onSaved }) {
  const [search, setSearch] = useState('');
  const [dates, setDates] = useState({ date_from: '', date_to: '' });
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ key: null });
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = JSON.stringify([search, dates, page, revision, reload]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api.post('/id-renewals/search', { search, page, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }).then(data => {
        if (!active) return;
        setState({ key, data });
        if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
      }).catch(e => { if (active) setState({ key, error: e.message }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, search, dates, page, key]);
  const toolbar = <FilterBar density="compact" className="clinical-list-filters"><Field label="Search renewed IDs" type="search" value={search} maxLength={250} autoComplete="off" onChange={e => { setSearch(e.target.value); setPage(1); }} />{[['date_from', 'From date'], ['date_to', 'To date']].map(([name, label]) => <Field key={name} label={label} type="date" value={dates[name]} onChange={e => { setDates({ ...dates, [name]: e.target.value }); setPage(1); }} />)}<Button variant="ghost" onClick={() => { setSearch(''); setDates({ date_from: '', date_to: '' }); setPage(1); }}>Clear filters</Button>    <Button permission="renewals:export" variant="secondary" disabled={busy} onClick={async () => {
      setBusy(true); setError('');
      try {
        const blob = await api.request('/id-renewals/export', { method: 'POST', responseType: 'blob', body: JSON.stringify({ search, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }) });
        const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'id-renewals.xlsx'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>Download Excel</Button></FilterBar>;
  const columns = [
    { id: 'worker', header: 'Worker / renewal', cell: row => <><div className="clinical-row-title"><strong>{row.worker.name}</strong><ClinicalRowDetails name={row.worker.name} /></div><small className="cell-subtitle">{[row.worker.employee_id || 'Employee ID not recorded', `Renewal ${row.number}`, row.worker.contractor_name].filter(Boolean).join(' · ')}</small></> },
    { id: 'date', header: 'Renewal date', cell: row => dateOnly(row.date_of_renewal) },
    { id: 'validity', header: 'Valid through', cell: row => dateOnly(row.valid_until) },
    { id: 'findings', header: 'General condition', cell: row => row.findings.general_condition?.length > 100 ? <details className="clinical-row-note"><summary>{row.findings.general_condition.slice(0,100).trim()}…</summary><p>{row.findings.general_condition}</p></details> : row.findings.general_condition || '—' },
    { id: 'handler', header: 'Recorded by', cell: row => row.handler?.name || 'Not recorded' },
    { id: 'action', header: 'Action', cell: row => <div className="worker-row-actions"><Button variant="secondary" aria-label={`View renewal ${row.number}`} onClick={() => setTarget({ id: row.id })}><FileText size={15} aria-hidden="true" />View</Button>{row.certification ? <small title="The Doctor’s reviewed findings are kept with this certification.">Certified</small> : <Button permission="renewals:update" variant="ghost" aria-label={`Edit renewal ${row.number}`} onClick={() => setTarget({ id: row.id, edit: true })}>Edit</Button>}</div> },
  ];
  return <><Notice>{error}</Notice><DataTable title="Renewal records" caption="Renewed IDs" meta="Latest renewal first" columns={columns.map(column => ({ ...column, className: 'clinical-cell-' + column.id }))} toolbar={toolbar} rows={state.key === key ? state.data?.items || [] : []} rowKey={row => row.id} tableClassName="clinical-record-table clinical-renewal-grid" loading={state.key !== key} error={state.key === key ? state.error : ''} onRetry={() => setReload(v => v + 1)} emptyTitle="No Renewed IDs Found" emptyDescription="Saved renewals appear here. Try clearing the search or dates." pagination={{ page, pageSize: 10, total: state.data?.total || 0, onPage: setPage }} />
    {target && <RenewalRecord key={`${target.id}:${target.edit}`} api={api} target={target} session={session} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); setReload(v => v + 1); onSaved(); }} />}
  </>;
}

export function RenewalsPage({ api, session, initialWorkerId, active = true }) {
  const activation = useClinicalActivation(active);
  const canRenew = canAccess(session, 'renewals:create');
  const selectedReadOnlyWorker = !!initialWorkerId && !canRenew;
  const [tab, setTab] = useState(initialWorkerId ? canRenew ? 'renewal' : 'worker' : 'list');
  const [listOpened, setListOpened] = useState(!initialWorkerId);
  const [entryOpened, setEntryOpened] = useState(!!initialWorkerId);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  return <div className="clinical-module-workspace clinical-medical-workspace compact-clinical-workspace renewal-workspace"><ClinicalModuleHeader title="ID Renewal" icon={ShieldCheck} items={[["worker", "Worker & validity", UserRound], ["renewal", "Start renewal", ShieldCheck], ["list", "Renewal records", ClipboardList]].filter(([key]) => key === 'worker' ? selectedReadOnlyWorker : key !== "renewal" || canRenew)} current={tab} onChange={value => { setTab(value); if (value === 'list') setListOpened(true); else if (value === 'renewal') setEntryOpened(true); }} /><Notice success>{message}</Notice>
    {selectedReadOnlyWorker && <div hidden={tab !== 'worker'}><WorkerValidityView key={initialWorkerId} api={api} session={session} workerId={initialWorkerId} active={active && tab === 'worker'} /></div>}
    <div hidden={tab !== 'renewal'}>{entryOpened && canAccess(session, 'renewals:create') && <RenewalEntry api={api} session={session} initialWorkerId={initialWorkerId} onSaved={() => { setRevision(v => v + 1); setMessage('ID renewed successfully.'); }} />}</div>
    <div hidden={tab !== 'list'}>{listOpened && <RenewedList api={api} session={session} revision={`${revision}:${activation}`} onSaved={() => { setRevision(v => v + 1); setMessage('Renewal updated successfully.'); }} />}</div>
  </div>;
}
