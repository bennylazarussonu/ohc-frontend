import { useEffect, useId, useRef, useState } from 'react';
import { canAccess } from './access.js';
import { Button, Field, Loading, Notice, SurfacePanel } from './components.jsx';
import { Activity, ClipboardCheck, Droplets, FileText, UserPlus, ShieldCheck } from 'lucide-react';
import { DataTable, FilterBar } from './components/ui/ohc';
import { ClinicalModuleHeader } from './clinical-module-header.jsx';
import { ClinicalWorkerContext } from './clinical-worker-context.jsx';
import { ClinicalTabs, ClinicalSteps, ClinicalStatus, useClinicalActivation } from './clinical-workflow.jsx';
import { useClinicalSearch } from './clinical-navigation.js';
import { RecordDialog } from './record-dialog.jsx';
import { preemploymentVitals as vitalsFields, visionFields, VisionFields } from './clinical-examination-fields.jsx';
import { useResource, useRetainedResource } from './hooks.js';
import { PreemploymentVitals } from './preemployment-vitals.jsx';
import { bloodLabel, dateOnly, WorkerFields, workerPayload } from './worker-fields.jsx';
import { MedicalReportDialog, BloodDialog } from './preemployment-report.jsx';
import { PreemploymentWorkerRegister } from './preemployment-worker-register.jsx';
import { ClinicalRowDetails } from './clinical-row-details.jsx';
import { navigate } from './navigation.js';
import './preemployment-journey.css';
import { ExaminationScreenContext } from './examination-screen-context.jsx';

const tabs = [['exam', 'Examination parameters', Activity], ['entry', 'Start examination', UserPlus], ['reports', 'Doctor review & reports', ClipboardCheck], ['blood', 'Blood group', Droplets]];
export { preemploymentVitals as vitalsFields, visionFields } from './clinical-examination-fields.jsx';

function CandidateEntry({ api, onSaved }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [formKey, setFormKey] = useState(0);
  const completeIdentity = !!(selected?.name && selected.designation && (selected.dob || selected.age) && selected.identification_marks?.length);
  return <SurfacePanel title={selected ? 'Start pre-employment examination' : undefined} className={!selected ? 'preemp-worker-register-shell' : ''}>{!selected ? <PreemploymentWorkerRegister api={api} onSelect={worker => { setSelected(worker); setError(''); }} /> : selected.last_id_renewal_date || selected.preemployment_id ? <><Notice>This worker already has a completed examination. <a href={`?view=id-renew&worker=${selected.id}`}>Open ID Renewal</a>.</Notice><Button variant="secondary" onClick={() => setSelected(null)}>Choose another worker</Button></> : <><ClinicalWorkerContext worker={selected} actions={<Button variant="secondary" disabled={busy} onClick={() => setSelected(null)}>Change worker</Button>} /><form key={`${formKey}:${selected.id}`} onInvalid={event => { let details = event.target.closest('details'); while (details) { details.open = true; details = details.parentElement?.closest('details'); } }} onSubmit={async event => {
    event.preventDefault(); if (busy) return;
    const form = event.currentTarget;
    const { version: _version, blood: _blood, weight: _weight, ...payload } = workerPayload(form);
    const age = new FormData(form).get('age');
    setBusy(true); setError('');
    try { const record = await api.post('/preemployment', { worker_id: selected.id, worker_version: selected.version, candidate: { ...payload, ...(age ? { age: Number(age) } : {}) } }); setFormKey(v => v + 1); setSelected(null); onSaved('Examination opened. Continue with this worker’s next step.', record); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }}><fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">Candidate identity</legend><details className="preemp-registration-details" open={!completeIdentity}><summary>{completeIdentity ? 'Registration details · filled from Workers' : 'Complete missing examination details'}</summary><p className="section-note">Existing details are filled in. Review or change them only where needed.</p>
    <WorkerFields api={api} worker={selected} candidate candidateRegistration compact captureDisabled={busy} />
  </details></fieldset><Notice>{error}</Notice><div className="clinical-form-footer"><span>Required: name, designation, identification marks and date of birth or age.</span><Button permission="preemployment:create" type="submit" busy={busy} disabled={busy}>{busy ? 'Opening examination…' : 'Start examination'}</Button></div></form></>}</SurfacePanel>;
}

function StationBody({ fullscreen, children }) {
  return fullscreen ? <div className="preemp-fullscreen-scroll">{children}</div> : children;
}

function StationDialog({ api, session, target, onClose, onSaved, continuing = false }) {
  const formId = useId();
  const resource = useRetainedResource(api, `/preemployment/${target.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const record = resource.data;
  const vitals = target.station === 'vitals';
  const canExamine = canAccess(session, 'preemployment:examine');
  const generated = !!record?.classroom_prefill && !(vitals ? record.vitals : record.vision);
  const [reviewed, setReviewed] = useState(false);
  const [reloadReview, setReloadReview] = useState(false), [updatedReviewed, setUpdatedReviewed] = useState(false);
  const reloadSaved = () => { setReloadReview(true); setUpdatedReviewed(false); setError(''); resource.reload(); };
  const controls = <><Button variant="secondary" disabled={busy} onClick={onClose}>{continuing ? 'Back to examination' : 'Cancel'}</Button><Button permission="preemployment:examine" type="submit" form={formId} disabled={busy || resource.loading || !!resource.error || record?.status !== 'On-Going'} busy={busy}>{continuing ? `Save ${vitals ? 'Vitals' : 'Vision'} & continue` : `Save ${vitals ? 'Vitals' : 'Vision'}`}</Button></>;
  return <RecordDialog className={`clinical-module-workspace clinical-exam-dialog compact-clinical-dialog${continuing ? ' preemp-fullscreen preemp-fullscreen-station' : ''}`} title={vitals ? 'Vitals' : 'Vision'} headerActions={continuing && <ExaminationScreenContext record={record} station={target.station} />} footer={continuing && record ? controls : undefined} trapFocus busy={busy} onClose={onClose}><StationBody fullscreen={continuing}>
    {resource.loading && !record ? <Loading /> : !record ? <><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Reload examination</Button></> : record && <>
      {!continuing && <><ClinicalSteps steps={['Registration', 'Examination', 'Doctor review', 'Outcome']} current={1} /><p><strong>{record.candidate.name}</strong> · Examination {record.number}</p></>}
      <p className="section-note">Review the recorded findings, then save.</p>
      {resource.error && <Notice>{resource.error}</Notice>}
      {reloadReview && <div className="preemp-reloaded-results"><strong>Latest saved results</strong><p className="section-note">Your unsaved entries are kept below. Compare them with the latest saved readings before continuing.</p><dl>{(vitals ? vitalsFields : visionFields).map(([key,label]) => <div key={key}><dt>{label}</dt><dd>{record[vitals ? 'vitals' : 'vision']?.[key] ?? '—'}</dd></div>)}</dl></div>}
      <form id={formId} onChangeCapture={event => { if (reloadReview && event.target.name !== 'updated_results_reviewed') setUpdatedReviewed(false); }} onSubmit={async event => {
        event.preventDefault(); if (busy || !canExamine) return;
        if (resource.loading || resource.error || reloadReview && !updatedReviewed) { setError('Review the latest saved results before continuing.'); return; }
        const data = new FormData(event.currentTarget);
        const fields = vitals ? vitalsFields : visionFields;
        const payload = Object.fromEntries(fields.map(([key]) => [key, vitals ? (data.get(key) ? Number(data.get(key)) : null) : data.get(key)]));
        payload.reviewed = generated ? reviewed : true;
        setBusy(true); setError('');
        try { const updated = await api.post(`/preemployment/${record.id}/${target.station}`, { version: record.version, ...payload }); onSaved(`${vitals ? 'Vitals' : 'Vision'} saved.`, updated); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      }}><fieldset className="worker-fieldset" disabled={busy || resource.loading || !!resource.error || !canExamine || record.status !== 'On-Going'}><legend className="sr-only">{vitals ? 'Vital measurements' : 'Vision findings'}</legend>
        {vitals ? <PreemploymentVitals api={api} record={record} disabled={busy || !canExamine} /> : <VisionFields wordingContext="preemployment" wordingOutcome={record.status === 'Declared Unfit' ? 'unfit' : 'fit'} key={record.id} vision={record.vision || record.classroom_prefill?.vision || {}} />}
      </fieldset>
      {generated && <label className="clinical-review-check"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} /> I confirm that I have reviewed and, where necessary, amended the recorded findings.</label>}
      {reloadReview && <label className="clinical-review-check"><input name="updated_results_reviewed" type="checkbox" required checked={updatedReviewed} disabled={resource.loading || !!resource.error} onChange={event => setUpdatedReviewed(event.target.checked)} />I have compared my entries with the latest saved results.</label>}
      {vitals && record.vitals && <p className="section-note">Saved BMI: {record.vitals.bmi} · Body surface area: {record.vitals.body_surface_area} m² · Chest expansion: {record.vitals.chest_expansion ?? 'Not recorded'} cm. Calculated values update when you save.</p>}
      <Notice>{error}</Notice>{(error || resource.error) && <Button variant="secondary" disabled={busy || resource.loading} onClick={reloadSaved}>Reload saved results</Button>}{!continuing && <div className="worker-actions">{controls}</div>}</form>
    </>}
  </StationBody></RecordDialog>;
}

export function nextExaminationStep(record) {
  if (!record || record.status !== 'On-Going') return null;
  if (record.vitals_status !== 'Done') return 'vitals';
  if (record.vision_status !== 'Done') return 'vision';
  return 'report';
}

function CombinedExamination({ api, session, record, resource, onSaved, onBack }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [reviewed, setReviewed] = useState(false), [reloadReview, setReloadReview] = useState(false), [compared, setCompared] = useState(false);
  const canExamine = canAccess(session, 'preemployment:examine');
  const blocked = busy || resource.loading || !!resource.error || !canExamine || record.status !== 'On-Going';
  return <form className="preemp-combined-form" aria-label="Vitals and Vision" onChangeCapture={event => { if (event.target.name !== 'results_reviewed' && event.target.name !== 'updated_results_reviewed') { setReviewed(false); setCompared(false); } }} onSubmit={async event => {
    event.preventDefault(); if (blocked) return;
    if (!reviewed || reloadReview && !compared) { setError('Review both sections before saving.'); return; }
    const data = new FormData(event.currentTarget);
    const vitals = Object.fromEntries(vitalsFields.map(([key]) => [key, data.get(key) ? Number(data.get(key)) : null]));
    const vision = Object.fromEntries(visionFields.map(([key]) => [key, String(data.get(key) || '')]));
    const corrected = ['far_right_w','far_left_w','near_right_w','near_left_w'].map(key => vision[key].trim());
    if (corrected.some(Boolean) && !corrected.every(Boolean)) { setError('Enter all four corrected results or leave all four blank.'); return; }
    setBusy(true); setError('');
    try { const updated = await api.post(`/preemployment/${record.id}/examination`, { version: record.version, vitals, vision, reviewed }); onSaved(updated); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }}>
    {reloadReview && <div className="preemp-reloaded-results"><strong>Latest saved results</strong><p className="section-note">Your entries are kept below. Compare them with these saved results before continuing.</p><dl>{[...vitalsFields.map(([key,label]) => [label,record.vitals?.[key]]),...visionFields.map(([key,label]) => [label,record.vision?.[key]])].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl></div>}
    <fieldset className="worker-fieldset" disabled={blocked}><legend className="sr-only">Examination findings</legend>
      <section className="preemp-combined-vitals" aria-label="Vitals"><h3>Vitals</h3><PreemploymentVitals api={api} record={record} disabled={busy || !canExamine} /></section>
      <VisionFields compact onValuesChange={() => { setReviewed(false); setCompared(false); }} wordingContext="preemployment" vision={record.vision || record.classroom_prefill?.vision || {}} />
    </fieldset>
    <Notice>{error || resource.error}</Notice>
    {(error || resource.error) && <Button variant="secondary" disabled={busy || resource.loading} onClick={() => { setReloadReview(true); setCompared(false); setReviewed(false); setError(''); resource.reload(); }}>Reload saved results</Button>}
    {reloadReview && <label className="clinical-review-check"><input name="updated_results_reviewed" type="checkbox" required checked={compared} disabled={blocked} onChange={event => setCompared(event.target.checked)} />I have compared my entries with the latest saved results.</label>}
    <label className="clinical-review-check"><input name="results_reviewed" type="checkbox" required checked={reviewed} disabled={blocked} onChange={event => setReviewed(event.target.checked)} />I have reviewed the Vitals and Vision findings.</label>
    <div className="preemp-combined-footer"><Button variant="secondary" disabled={busy} onClick={onBack}>Back to examinations</Button><Button permission="preemployment:examine" type="submit" busy={busy} disabled={blocked}>Save &amp; continue to Doctor review</Button></div>
  </form>;
}

function FocusedExamination({ api, session, id, initial, onSaved, onList, onAnother }) {
  const resource = useRetainedResource(api, `/preemployment/${id}`);
  const [cached, setCached] = useState(initial), [reviewOpened, setReviewOpened] = useState(false), [reviewRevision, setReviewRevision] = useState(0);
  const route = useClinicalSearch();
  const report = new URLSearchParams(route).get('panel') === 'review';
  const workspace = useRef(null);
  useEffect(() => { workspace.current?.closest('.content')?.scrollTo({ top: 0 }); window.scrollTo(0, 0); }, [id, report]);
  if (report && !reviewOpened) setReviewOpened(true);
  const showReport = () => navigate(`?view=pre-emp&tab=entry&examination=${id}&panel=review`);
  const showExamination = () => navigate(`?view=pre-emp&tab=entry&examination=${id}`);
  const record = resource.data || cached || initial;
  const canReview = canAccess(session, 'preemployment:finalize', ['ADMIN', 'DOCTOR'].includes(session.user.role));
  const canExamine = canAccess(session, 'preemployment:examine');
  const ongoing = record?.status === 'On-Going';
  const saved = updated => { setCached(updated); resource.reload(); onSaved('Vitals and Vision saved. Ready for Doctor review.'); setReviewRevision(value => value + 1); if (canReview) showReport(); };
  return <section ref={workspace} className="preemp-journey preemp-combined-workspace" aria-label="Current worker examination">

    {!record ? resource.error ? <><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Reload examination</Button></> : <Loading /> : <>
      <div className="preemp-journey-heading"><div><h2>{record.candidate.name}</h2><p>Examination {record.number} · {[record.candidate.employee_id, record.candidate.contractor_name].filter(Boolean).join(' · ') || dateOnly(record.date_of_examination)}</p></div><ClinicalStatus tone={ongoing ? 'attention' : record.status === 'Declared Fit' ? 'success' : 'neutral'}>{record.status}</ClinicalStatus><div className="preemp-journey-toolbar"><Button variant="secondary" onClick={onList}>All examinations</Button>{canAccess(session, 'preemployment:create') && <Button variant="ghost" onClick={onAnother}>Choose another worker</Button>}</div></div>
      <ClinicalSteps steps={['Registration', 'Examination', 'Doctor review', 'Outcome']} current={['Declared Fit','Declared Unfit'].includes(record.status) ? 3 : record.vitals_status === 'Done' && record.vision_status === 'Done' ? 2 : 1} />
      {ongoing && canExamine ? <div hidden={report}><CombinedExamination key={id} api={api} session={session} record={record} resource={resource} onSaved={saved} onBack={onList} /></div> : <p role="status">{ongoing ? 'Awaiting authorised staff to record Vitals and Vision.' : 'Examination completed. Open the report to review the outcome.'}</p>}
      {record.vitals_status === 'Done' && record.vision_status === 'Done' && <Button variant="secondary" disabled={resource.loading || !!resource.error} hidden={report} onClick={showReport}>{ongoing && canReview ? 'Review & declare fitness' : 'View medical report'}</Button>}
    </>}
    {reviewOpened && <div hidden={!report}><MedicalReportDialog embedded refreshKey={reviewRevision} api={api} session={session} target={{ id }} onClose={showExamination} onEditStation={showExamination} onSaved={message => { setReviewRevision(value => value + 1); resource.reload(); onSaved(message); }} /></div>}
  </section>;
}

function ExaminationList({ api, tab, onSaved, onOpen, session, revision: parentRevision }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [dates, setDates] = useState({ date_from: '', date_to: '' });
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null });
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = JSON.stringify([tab, page, search, dates, revision, parentRevision]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api.post('/preemployment/search', { tab, page, search, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }).then(data => {
        if (!active) return;
        setState({ key, data });
        if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
      }).catch(e => { if (active) setState({ key, error: e.message }); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [api, key, tab, page, search, dates]);
  const saved = text => { setTarget(null); setRevision(v => v + 1); onSaved(text); };
  const action = async (record, operation) => {
    if (busy || !window.confirm(`${operation === 'return' ? 'Return to stations and reset completion for' : operation === 'restore' ? 'Revoke cancellation for' : 'Cancel examination for'} ${record.candidate.name}?`)) return;
    setBusy(true); setError('');
    try { await api.post(`/preemployment/${record.id}/action`, { version: record.version, action: operation }); saved('Examination updated.'); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const download = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const blob = await api.request('/preemployment/export', { method: 'POST', body: JSON.stringify({ tab, search, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }), responseType: 'blob' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `pre-employment-${tab}.xlsx`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const toolbar = <FilterBar density="compact" className="clinical-list-filters"><Field label="Search candidates" type="search" value={search} maxLength={250} onChange={e => { setSearch(e.target.value); setPage(1); }} autoComplete="off" /><Field label="From date" type="date" value={dates.date_from} onChange={e => { setDates({ ...dates, date_from: e.target.value }); setPage(1); }} /><Field label="To date" type="date" value={dates.date_to} onChange={e => { setDates({ ...dates, date_to: e.target.value }); setPage(1); }} /><Button variant="ghost" onClick={() => { setDates({ date_from: '', date_to: '' }); setSearch(''); setPage(1); }}>Clear filters</Button><Button permission="preemployment:export" variant="secondary" disabled={busy} onClick={download}><FileText size={15} aria-hidden="true" />Export Excel</Button></FilterBar>;
  const columns = tab.startsWith('blood_') ? [
    { id: 'id', header: 'ID', cell: row => row.number },
    { id: 'candidate', header: 'Name', cell: row => <><div className="clinical-row-title"><strong>{row.candidate.name}</strong><ClinicalRowDetails name={row.candidate.name} /></div><small className="cell-subtitle">{[row.candidate.employee_id, row.candidate.contractor_name].filter(Boolean).join(' · ')}</small></> },
    { id: 'date', header: 'Examination date', cell: row => dateOnly(row.date_of_examination) },
    { id: 'status', header: 'Status', cell: row => <ClinicalStatus tone={row.status === 'Declared Fit' ? 'success' : row.status === 'On-Going' ? 'attention' : 'neutral'}>{row.status}</ClinicalStatus> },
    { id: 'blood', header: 'Blood group', cell: row => row.blood_status === 'Done' ? bloodLabel(row.blood) : 'Pending' },
    { id: 'action', header: 'Action', cell: row => <div className="clinical-blood-actions">{tab === 'blood_pending' && <Button permission="preemployment:examine" disabled={busy} onClick={() => setTarget({ id: row.id, station: 'blood' })}>Enter blood group</Button>}<Button variant="ghost" disabled={busy} onClick={() => onOpen(row, 'report')}>Medical report</Button></div> },
  ] : tab === 'exam' ? [
    { id: 'id', header: 'ID', cell: row => row.number },
    { id: 'candidate', header: 'Name', cell: row => <><div className="clinical-row-title"><Button variant="ghost" disabled={busy} onClick={() => onOpen(row, 'report')}>{row.candidate.name}</Button><ClinicalRowDetails name={row.candidate.name} /></div><small className="cell-subtitle">{[row.candidate.employee_id, row.candidate.contractor_name].filter(Boolean).join(' · ')}</small><small className="cell-subtitle">{dateOnly(row.date_of_examination)} · {row.status}</small></> },
    { id: 'aadhaar', header: 'Aadhar', cell: row => row.candidate.aadhar_no || '—' },
    ...['vitals', 'vision'].map(station => ({ id: station, header: station === 'vitals' ? 'Vitals' : 'Vision', cell: row => <Button variant="secondary" disabled={busy || row.status !== 'On-Going'} onClick={() => onOpen(row, station)}>{station === 'vitals' ? 'Vitals' : 'Vision'}: {row[station + '_status']}</Button> })),
    { id: 'cancel', header: 'Cancel', cell: row => row.status === 'On-Going' ? <Button permission="preemployment:examine" variant="ghost" disabled={busy} onClick={() => action(row, 'cancel')}>Cancel examination</Button> : row.status === 'Cancelled' ? <Button permission="preemployment:examine" variant="ghost" disabled={busy} onClick={() => action(row, 'restore')}>Revoke cancellation</Button> : '—' },
  ] : [
    { id: 'candidate', header: 'Candidate / examination', cell: row => <><div className="clinical-row-title"><strong>{row.candidate.name}</strong><ClinicalRowDetails name={row.candidate.name} /></div><small className="cell-subtitle">{row.candidate.employee_id || 'Employee ID not recorded'} · #{row.number}</small><small className="cell-subtitle">{[row.candidate.designation, row.candidate.contractor_name].filter(Boolean).join(' · ') || 'Agency not recorded'}</small></> },
    { id: 'date', header: 'Examination date', cell: row => dateOnly(row.date_of_examination) },
    { id: 'status', header: 'Status', cell: row => <ClinicalStatus tone={row.status === 'Declared Fit' ? 'success' : row.status === 'On-Going' ? 'attention' : 'neutral'}>{row.status}</ClinicalStatus> },
    ...['vitals','vision'].map(station => ({ id: station, header: station === 'vitals' ? 'Vitals' : 'Vision', cell: row => <Button variant="ghost" disabled={busy || row.status !== 'On-Going'} onClick={() => onOpen(row, station)}>{station === 'vitals' ? 'Vitals' : 'Vision'}: {row[station + '_status']}</Button> })),
    { id: 'blood', header: 'Blood group', cell: row => row.blood_status === 'Done' ? bloodLabel(row.blood) : 'Pending' },
    { id: 'action', header: 'Next action', cell: row => <div className="clinical-next-actions"><Button variant={row.status === 'On-Going' && row.vitals_status === 'Done' && row.vision_status === 'Done' ? 'primary' : 'secondary'} disabled={busy} onClick={() => onOpen(row, 'report')}>{row.status === 'On-Going' && row.vitals_status === 'Done' && row.vision_status === 'Done' && ['ADMIN','DOCTOR'].includes(session.user.role) ? 'Review & declare fitness' : 'Medical report'}</Button>{tab === 'blood_pending' && <Button permission="preemployment:examine" disabled={busy} onClick={() => setTarget({ id: row.id, station: 'blood' })}>Enter blood group</Button>}<details><summary>More actions</summary><div className="worker-row-actions">{row.status === 'On-Going' && <><Button permission="preemployment:examine" variant="ghost" disabled={busy} onClick={() => action(row, 'cancel')}>Cancel examination</Button>{row.vitals_status === 'Done' && row.vision_status === 'Done' && <Button permission="preemployment:examine" variant="ghost" disabled={busy} onClick={() => action(row, 'return')}>Return to stations</Button>}</>}{row.status === 'Cancelled' && <Button permission="preemployment:examine" variant="ghost" disabled={busy} onClick={() => action(row, 'restore')}>Revoke cancellation</Button>}{!['On-Going','Cancelled'].includes(row.status) && <span>No further examination actions.</span>}</div></details></div> },
  ];
  return <><Notice>{error}</Notice><DataTable title={tab === 'exam' ? 'Examination parameters' : tab === 'ready' ? 'Ready for Doctor review' : tab.startsWith('blood_') ? 'Blood group follow-up' : 'Examination records'} caption="Pre-employment examinations" meta="Latest examination first" toolbar={toolbar} columns={columns.map(column => ({ ...column, className: 'clinical-cell-' + column.id }))} rows={state.key === key ? state.data?.items || [] : []} rowKey={row => row.id} tableClassName={`clinical-record-table clinical-examination-table${tab === 'exam' ? ' clinical-parameters-table' : tab.startsWith('blood_') ? ' clinical-blood-table' : ''}`} loading={state.key !== key} error={state.key === key ? state.error : ''} onRetry={() => setRevision(v => v + 1)} emptyTitle="No matching examinations" emptyDescription="Choose a worker in Start examination, or check the other stages and filters." pagination={{ page, pageSize: 10, total: state.data?.total || 0, onPage: setPage }} />
    {target?.station === 'blood' && <BloodDialog api={api} target={target} onClose={() => setTarget(null)} onSaved={saved} />}
  </>;
}

export function PreEmploymentPage({ api, session, active = true }) {
  const activation = useClinicalActivation(active);
  const route = useClinicalSearch();
  const [appliedRoute, setAppliedRoute] = useState(null);
  const [tab, setTab] = useState(canAccess(session, 'preemployment:create') ? 'entry' : 'exam');
  const [reportTab, setReportTab] = useState('ready');
  const [message, setMessage] = useState('');
  const [bloodTab, setBloodTab] = useState('blood_pending');
  const [revision, setRevision] = useState(0);
  const [lists, setLists] = useState({ exam: true });
  const [entryOpened, setEntryOpened] = useState(canAccess(session, 'preemployment:create'));
  const [openedRecord, setOpenedRecord] = useState(null);
  const [retainedId, setRetainedId] = useState(null);
  const routeParams = new URLSearchParams(route);
  const examinationId = routeParams.get('view') === 'pre-emp' ? routeParams.get('examination') : null;
  const requestedId = /^[a-f0-9]{24}$/i.test(examinationId || '') ? examinationId : null;
  const focusedId = requestedId || retainedId;
  useEffect(() => {
    const params = new URLSearchParams(route);
    if (!active || params.get('view') !== 'pre-emp' || params.has('examination') || !retainedId) return;
    params.set('examination', retainedId);
    window.history.replaceState({}, '', `?${params}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [active, route, retainedId]);
  const select = value => { setTab(value); if (value === 'entry') setEntryOpened(true); else setLists(previous => ({ ...previous, [value === 'reports' ? reportTab : value === 'blood' ? bloodTab : 'exam']: true })); };
  const routeKey = `${activation}:${route}`;
  if (active && routeKey !== appliedRoute) {
    setAppliedRoute(routeKey);
    if (requestedId && requestedId !== retainedId) setRetainedId(requestedId);
    const params = new URLSearchParams(route), requestedTab = params.get('tab');
    if (params.get('view') === 'pre-emp' && ['exam', 'reports', 'blood', 'entry'].includes(requestedTab)) {
      if (requestedTab === 'reports' && ['ready', 'fit', 'unfit', 'cancelled', 'all'].includes(params.get('stage'))) {
        const stage = params.get('stage'); setReportTab(stage); setLists(previous => ({ ...previous, [stage]: true })); setTab('reports');
      } else select(requestedTab);
    }
  }
  const saved = text => { setMessage(text); setRevision(value => value + 1); };
  const listTab = tab === 'reports' ? reportTab : tab === 'blood' ? bloodTab : tab;
  const openExamination = (text, record) => { saved(text); setOpenedRecord(record); setRetainedId(record.id); select('entry'); navigate(`?view=pre-emp&tab=entry&examination=${record.id}`); };
  const openFromList = (record, station) => { setOpenedRecord(record); setRetainedId(record.id); select('entry'); navigate(`?view=pre-emp&tab=entry&examination=${record.id}${station === 'report' ? '&panel=review' : ''}`); };
  const leaveExamination = destination => { setOpenedRecord(null); setRetainedId(null); select(destination); navigate(`?view=pre-emp&tab=${destination}`); };
  const browseExaminations = () => { setReportTab('all'); setLists(old => ({ ...old, all: true })); select('reports'); navigate(`?view=pre-emp&tab=reports&stage=all&examination=${focusedId}`); };
  return <div className="clinical-module-workspace clinical-medical-workspace compact-clinical-workspace"><ClinicalModuleHeader title="Pre-Employment" icon={ClipboardCheck} items={tabs.filter(([key]) => key !== 'entry' || focusedId || canAccess(session, 'preemployment:create'))} current={tab} onChange={value => { select(value); navigate(`?view=pre-emp&tab=${value}${focusedId ? `&examination=${focusedId}` : ''}`); }} />
    <Notice success>{message}</Notice>
    {focusedId && tab !== 'entry' && <div className="preemp-open-examination" role="status"><div><strong>Current examination is open</strong>{openedRecord?.id === focusedId && <span>{openedRecord.candidate.name} · Examination {openedRecord.number}</span>}</div><Button onClick={() => { select('entry'); navigate(`?view=pre-emp&tab=entry&examination=${focusedId}`); }}>Resume examination</Button></div>}
    {entryOpened && canAccess(session, 'preemployment:create') && <div hidden={tab !== 'entry' || !!focusedId}><CandidateEntry api={api} onSaved={openExamination} /></div>}
    {focusedId && <div hidden={tab !== 'entry'}><FocusedExamination key={focusedId} api={api} session={session} id={focusedId} initial={openedRecord?.id === focusedId ? openedRecord : undefined} onSaved={saved} onList={browseExaminations} onAnother={() => leaveExamination('entry')} /></div>}
    <div hidden={tab !== 'reports'}><ClinicalTabs label="Report status" items={[["ready", "Ready for review"], ["fit", "Fit"], ["unfit", "Unfit"], ["cancelled", "Cancelled"], ["all", "All"]]} current={reportTab} onChange={value => { setReportTab(value); setLists(previous => ({ ...previous, [value]: true })); }} /></div>
    <div hidden={tab !== 'blood'}><ClinicalTabs label="Blood status" items={[["blood_pending", "Pending"], ["blood_completed", "Completed"]]} current={bloodTab} onChange={value => { setBloodTab(value); setLists(previous => ({ ...previous, [value]: true })); }} /></div>
    {Object.keys(lists).map(key => <div key={key} hidden={listTab !== key}><ExaminationList api={api} session={session} tab={key} revision={`${revision}:${activation}`} onSaved={saved} onOpen={openFromList} /></div>)}
  </div>;
}
