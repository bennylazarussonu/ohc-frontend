import { canAccess } from './access.js';
import { ExaminationScreenContext } from './examination-screen-context.jsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button, Field, Loading, Notice, StatusBadge } from './components.jsx';
import { preemploymentVitals } from './clinical-examination-fields.jsx';
import { PreemploymentFindings } from './preemployment-findings.jsx';
import { ReviewDetails, ReviewNavigation, ReviewSection, ReviewVitals, ReviewVision, ReviewWorker } from './clinical-review.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { useResource } from './hooks.js';
import { bloodLabel, dateOnly, WorkerFields, workerPayload } from './worker-fields.jsx';
import { ageFromDateOfBirth } from './worker-age.js';
import './medical-report.css';
import { ReportLetterhead, useLetterhead } from './organisation-letterhead.jsx';
const PrintableReport = lazy(() => import('./preemployment-print.jsx').then(module => ({ default: module.PrintableReport })));

function useExaminers(api) {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  useEffect(() => {
    let active = true;
    async function load() {
      const items = [];
      let page = 1;
      while (active) {
        const result = await api.request(`/doctors?available_only=true&page_size=100&page=${page}`);
        items.push(...result.items);
        if (!result.items.length || items.length >= result.total || result.total === undefined) break;
        page += 1;
      }
      if (active) setState({ loading: false, data: { items }, error: '' });
    }
    load().catch(e => { if (active) setState({ loading: false, data: null, error: e.message }); });
    return () => { active = false; };
  }, [api]);
  return state;
}

export const medicalFields = [
  ['presentation', 'Presentation'], ['general_examination', 'General examination'], ['physical_examination', 'Physical examination'],
  ['central_nervous_system', 'Central nervous system'], ['cardiovascular_system', 'Cardiovascular system'], ['respiratory_system', 'Respiratory system'],
  ['gastrointestinal_system', 'Gastrointestinal system'], ['genitourinary_system', 'Genitourinary system'], ['musculoskeletal_system', 'Musculoskeletal system'],
  ['observations', 'Observations'], ['clinical_impression', 'Clinical impression'], ['final_recommendation', 'Final recommendation'],
  ['physical_fitness', 'Physical fitness'], ['reason_for_certificate_refusal', 'Reason for certificate refusal'],
];

const vitalLabels = {...Object.fromEntries(preemploymentVitals.map(([name,label])=>[name,label])),bmi:'BMI (kg/m²)',body_surface_area:'Body surface area (m²)',chest_expansion:'Chest expansion (cm)'};
const recordedEntries = values => Object.entries(values||{}).filter(([,value])=>value!==null && value!==undefined && (typeof value==='number'||typeof value==='boolean'||(typeof value==='string'&&value.trim())));

function Findings({ record, onEditStation }) {
  const age = record.candidate.age ?? ageFromDateOfBirth(record.candidate.dob,record.date_of_examination);
  return <>
    <ReviewSection id="worker" title="Candidate details"><ReviewWorker worker={record.candidate} /><ReviewDetails rows={[
      ['Examination date', dateOnly(record.date_of_examination)], ['Status', <StatusBadge key="status" tone={record.status==='Declared Fit'?'success':record.status==='Declared Unfit'?'warning':'info'}>{record.status}</StatusBadge>],
      ['Age at registration', age!=='' && age!==null && age!==undefined ? `${age} years` : '—'], ['Blood group', bloodLabel(record.blood)],
      ['Employee ID', record.candidate.employee_id], ['Father’s Name', record.candidate.fathers_name], ['Date of birth', record.candidate.dob ? dateOnly(record.candidate.dob) : ''],
      ['Aadhaar', record.candidate.aadhar_no], ['Residence', record.candidate.residence],
    ]} /></ReviewSection>
    <ReviewSection id="observations" title="Measured observations" action={<><StatusBadge tone={record.vitals_status==='Done'?'success':'warning'}>{record.vitals_status}</StatusBadge>{onEditStation && <Button variant="ghost" onClick={() => onEditStation('vitals')}>{record.vitals ? 'Edit vitals' : 'Enter vitals'}</Button>}</>}>
      {recordedEntries(record.vitals).length ? <ReviewVitals rows={recordedEntries(record.vitals).map(([key, value]) => [vitalLabels[key] || key.replaceAll('_', ' '), typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value])} /> : <p className="section-note">No readings recorded</p>}
    </ReviewSection>
    <ReviewSection id="vision" title="Vision Examination" action={<><StatusBadge tone={record.vision_status==='Done'?'success':'warning'}>{record.vision_status}</StatusBadge>{onEditStation && <Button variant="ghost" onClick={() => onEditStation('vision')}>{record.vision ? 'Edit vision' : 'Enter vision'}</Button>}</>}><ReviewVision vision={record.vision} /></ReviewSection>
  </>;
}

function MedicalReportFrame({ embedded, children, title, description, onClose, busy, ...props }) {
  if (!embedded) return <RecordDialog {...props} title={title} description={description} onClose={onClose} busy={busy}>{children}</RecordDialog>;
  return <section className="clinical-module-workspace compact-medical-report clinical-review-medical preemp-inline-review" aria-label="Medical report">
    <div className="preemp-inline-review-heading"><div><h2>Doctor review</h2><p>{description}</p></div><Button variant="secondary" disabled={busy} onClick={onClose}>Back to examination</Button></div>{children}
  </section>;
}

export function MedicalReportDialog({ api, target, session, onClose, onSaved, onEditStation, fullscreen = false, embedded = false, refreshKey = 0 }) {
  const header = useLetterhead(session.organisation ? api : null, session.organisation?.id || session.organisation?.slug || session.organisation?.name || '');
  const resource = useResource(api, `/preemployment/${target.id}`);
  const doctors = useExaminers(api);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fitness, setFitness] = useState('');
  const [examinerId, setExaminerId] = useState(null);
  const [printing, setPrinting] = useState(false);
  const body = useRef(null);
  const [reviewed, setReviewed] = useState(false);
  const lastRefresh = useRef(refreshKey);
  useEffect(() => { if (lastRefresh.current !== refreshKey) { lastRefresh.current = refreshKey; resource.reload(); setReviewed(false); } }, [refreshKey, resource.reload]);
  const record = resource.data;
  const canReview = canAccess(session, 'preemployment:finalize', ['ADMIN', 'DOCTOR'].includes(session.user.role)) && record?.status === 'On-Going' && record?.vitals_status === 'Done' && record?.vision_status === 'Done';
  const examinerOptions = (doctors.data?.items || []).filter(doctor => session.user.role !== 'DOCTOR' || doctor.user_id === session.user.id);
  if (printing) return <Suspense fallback={<Loading />}><PrintableReport api={api} record={record} organisation={session.organisation} medicalFields={medicalFields} onClose={() => setPrinting(false)} /></Suspense>;
  return <MedicalReportFrame embedded={embedded} className={`clinical-module-workspace clinical-exam-dialog compact-medical-report fcacc-review-dialog clinical-review-medical${fullscreen ? ' preemp-fullscreen preemp-fullscreen-report' : ''}`} title="Medical report" headerActions={fullscreen && <ExaminationScreenContext record={record} station="report" />} description={fullscreen ? undefined : record ? `Pre-employment · Examination ${record.number} · ${record.status}` : 'Pre-employment examination'} busy={busy} onClose={onClose}>
    {record && <ReviewNavigation inline={embedded} bodyRef={body} disabled={busy} items={[[ 'worker', 'Candidate' ], ['observations', 'Observations'], ['vision', 'Vision'], ['examination', 'Assessment']]} />}
    {resource.loading ? <Loading /> : resource.error ? <Notice>{resource.error}</Notice> : record && <>
      <form className="medical-report-form" onChangeCapture={event => { if (event.target.closest('[data-clinical-wording-draft]')) return; setError(''); if (event.target.name !== 'findings_reviewed') setReviewed(false); }} onInvalid={event => { const disclosure = event.target.closest('details'); if (disclosure) disclosure.open = true; }} onSubmit={async event => {
        event.preventDefault(); if (busy || !canReview) return;
        if (!reviewed) { setError('Confirm that you have reviewed all examination findings.'); return; }
        const form = event.currentTarget; const data = new FormData(form);
        const { version: _version, blood: _blood, weight: _weight, ...candidate } = workerPayload(form);
        const age = data.get('age');
        if (age) candidate.age = Number(age);
        const findings = Object.fromEntries(medicalFields.map(([key]) => [key, data.get(key)]));
        if(fitness==='Unfit' && findings.reason_for_certificate_refusal?.toLowerCase().includes('[enter examined finding]')){setError('Enter the actual clinical reason before declaring Unfit.');form.elements.namedItem('reason_for_certificate_refusal')?.focus();return;}
        if (!window.confirm(`Declare ${candidate.name} ${fitness}?${fitness === 'Fit' ? (record.source_worker_id ? ' This activates ID validity on their registered worker record.' : ' This creates their worker record and activates ID validity.') : ''}`)) return;
        setBusy(true); setError('');
        try { await api.post(`/preemployment/${record.id}/finalize`, { version: record.version, candidate: { ...candidate, ...(!candidate.dob && record.candidate.age ? { age: record.candidate.age } : {}) }, findings, examiner_id: data.get('examiner_id'), fitness }); onSaved(`Examination declared ${fitness}.`); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      }}><div className="medical-report-body" ref={body}>{header.loading ? <p role="status">Loading organisation letterhead…</p> : header.value?.image_data_url && <ReportLetterhead letterhead={header.value} organisation={session.organisation} />}{header.error && <><Notice>{header.error}</Notice><Button variant="secondary" onClick={header.reload}>Reload letterhead</Button></>}<Findings record={record} onEditStation={onEditStation} /><fieldset className="worker-fieldset" disabled={busy || !canReview}><legend className="sr-only">Candidate and examination findings</legend><details className="clinical-reference medical-report-identity"><summary>Candidate identity & contact details</summary><WorkerFields api={api} worker={record.candidate} excludeWorkerId={record.source_worker_id || record.worker_id} candidate candidateRegistration compact captureDisabled={busy || !canReview} /></details>
        <ReviewSection id="examination" title="Medical assessment" icon="examination">
        {canReview || record.findings ? <PreemploymentFindings key={record.id} fields={medicalFields} examinationDate={record.date_of_examination} findings={record.findings || {}} fitness={fitness} editable={canReview} prefillNormal={!record.findings} onDraftChange={() => setReviewed(false)} onReset={() => { setFitness(''); setReviewed(false); }} /> : <p className="medical-report-pending">{record.vitals_status==='Done' && record.vision_status==='Done' ? 'Doctor assessment not yet recorded.' : 'Complete Vitals and Vision before Doctor review.'}</p>}
        {canReview && <div className="form-grid"><Field label="Medical examiner" name="examiner_id" required value={examinerId ?? (examinerOptions.length === 1 ? examinerOptions[0].id : '')} onChange={event => setExaminerId(event.target.value)}><option value="">Select examiner</option>{examinerOptions.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name} · {doctor.regn_no}</option>)}</Field><Field label="Fitness declaration" value={fitness} onChange={e => setFitness(e.target.value)} required><option value="">Select Fit or Unfit</option><option>Fit</option><option>Unfit</option></Field></div>}
        </ReviewSection></fieldset>
      {record.examiner && <p>Certified by {record.examiner.name} · {record.examiner.qualification} · {record.examiner.regn_no}</p>}
      </div><div className="medical-report-footer">
      {canReview && <label className="clinical-review-check"><input name="findings_reviewed" type="checkbox" required checked={reviewed} disabled={busy} onChange={event => setReviewed(event.target.checked)} />I confirm that I have reviewed and, where necessary, amended all examination findings.</label>}

      {canReview && <><p className="section-note">Correct measurements in Vitals/Vision before declaring fitness. Review the examination wording, record your assessment and choose Fit or Unfit explicitly.</p><Notice>{doctors.error || (!doctors.loading && !examinerOptions.length ? 'No available examiner. An Admin must add or activate a doctor before certification.' : '')}</Notice></>}
      <Notice>{error}</Notice><div className="worker-actions medical-report-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>{embedded ? 'Back to examination' : 'Close'}</Button>{record.finalized_at && <Button variant="secondary" disabled={busy} onClick={() => setPrinting(true)}>Print report</Button>}{canReview && <Button permission="preemployment:finalize" type="submit" busy={busy} disabled={busy || !examinerOptions.length}>Declare fitness</Button>}</div></div></form>
    </>}
  </MedicalReportFrame>;
}

export function BloodDialog({ api, target, onClose, onSaved }) {
  const resource = useResource(api, `/preemployment/${target.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const record = resource.data;
  return <RecordDialog className="clinical-module-workspace compact-screening-dialog" title="Blood group" busy={busy} onClose={onClose}>
    {resource.loading ? <Loading /> : resource.error ? <Notice>{resource.error}</Notice> : record && <form onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      const data = new FormData(event.currentTarget);
      setBusy(true); setError('');
      try { await api.post(`/preemployment/${record.id}/blood`, { version: record.version, blood: { group: data.get('group'), rh_factor: data.get('rh_factor') } }); onSaved('Blood group saved. Linked worker updated.'); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}><p><strong>{record.candidate.name}</strong></p><fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">Blood typing</legend><div className="form-grid"><Field name="group" label="ABO group" required defaultValue={record.blood?.group || ''}><option value="">Select group</option>{['A', 'B', 'AB', 'O'].map(group => <option key={group}>{group}</option>)}</Field><Field name="rh_factor" label="Rh factor" required defaultValue={record.blood?.rh_factor || ''}><option value="">Select Rh</option><option value="POSITIVE">Positive</option><option value="NEGATIVE">Negative</option></Field></div></fieldset><Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button permission="preemployment:examine" type="submit" disabled={busy} busy={busy}>Save blood group</Button></div></form>}
  </RecordDialog>;
}
