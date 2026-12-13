import { useEffect, useRef, useState } from 'react';
import { canAccess } from './access.js';
import { Button, Field, Loading, Notice, SurfacePanel } from './components.jsx';
import { DataTable } from './components/ui/ohc';
import './fcacc-records-compact.css';
import { Activity, ClipboardCheck, FileText, ShieldCheck } from 'lucide-react';
import { ClinicalModuleHeader } from './clinical-module-header.jsx';
import { ClinicalWorkerContext, ClinicalWorkerActions } from './clinical-worker-context.jsx';
import { useResource, useRetainedResource } from './hooks.js';
import { ClinicalWorkerPicker } from './clinical-worker-picker.jsx';
import { renewalMeasurements } from './clinical-examination-fields.jsx';
import { TemplateNoteField } from './template-note-field.jsx';
import { ExaminationWording } from './examination-wording.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { FCACCReportDialog } from './fcacc-report.jsx';
import { VisionDialog } from './renewals.jsx';
import { dateOnly, WorkerFields, workerPayload } from './worker-fields.jsx';
import { WorkerPanel } from './workers.jsx';
import { randomNormalRenewalFindings } from './clinical-prefill.js';

function today() {
  return new Date().toISOString().slice(0, 10);
}

function FCACCFields({ record, prefill, visionActions, defaultsEnabled = false, assessorName = '' }) {
  const findings = record?.findings || prefill || {};
  return <>
    <div className="fcacc-assessment-layout"><section className="fcacc-assessment-block"><h3><ClipboardCheck size={17} aria-hidden="true" />Certificate &amp; examination</h3><div className="fcacc-certificate-fields"><Field label="Competency Assessment By" name="competency_assessment_by" required maxLength={200} defaultValue={record?.competency_assessment_by || (defaultsEnabled ? assessorName : '')} /><Field label="Date of Issuance" name="date_of_issuance" type="date" required defaultValue={record?.date_of_issuance || (defaultsEnabled ? today() : '')} hint="Issuance date of the competency certificate." />
      <ExaminationWording label="General Examination" name="general_examination" defaultValue={findings.general_examination || ''} />
      <TemplateNoteField template="fcacc.clearance" label="Certificate / clearance statement" name="clearance_statement" multiline rows={3} maxLength={5000} defaultValue={record?.clearance_statement || ''} hint="Included in the saved certificate." />
    </div></section><section className="fcacc-assessment-block"><h3><Activity size={17} aria-hidden="true" />Current observations</h3><div className="fcacc-measurement-fields">
      {renewalMeasurements.map(([key, label, max]) => <Field key={key} label={label} name={key} type="number" min="0.1" max={max} step="0.1" required defaultValue={findings[key] ?? ''} />)}
    </div>
    <fieldset className="worker-fieldset"><legend>Vertigo Test</legend><div className="worker-actions fcacc-actions">{['Passed', 'Failed', 'Not Done'].map(value => <label className="clinical-choice" key={value}><input type="radio" name="vertigo_test_passed" value={value} required defaultChecked={findings.vertigo_test_passed === value} />{value}</label>)}</div></fieldset>
    {visionActions}</section></div>
  </>;
}

function fcaccPayload(form, vision) {
  const data = new FormData(form);
  return {
    competency_assessment_by: data.get('competency_assessment_by'), date_of_issuance: data.get('date_of_issuance'), clearance_statement: data.get('clearance_statement'),
    findings: { general_examination: data.get('general_examination'), vertigo_test_passed: data.get('vertigo_test_passed'), vision, ...Object.fromEntries(renewalMeasurements.map(([key]) => [key, data.get(key) ? Number(data.get(key)) : null])) },
  };
}

function FCACCForm({ api, session, worker, prefill, autoFill = false, newWorker = false, disabled = false, onSaved }) {
  const [requestKey] = useState(() => crypto.randomUUID());
  const [draftPrefill] = useState(() => {
    if (prefill || !autoFill || newWorker) return prefill;
    const findings = randomNormalRenewalFindings(worker || {});
    // Examination wording is resolved through the tenant wording provider.
    // Keep the generated measurements, but let that component supply the text.
    return { ...findings, general_examination: '' };
  });
  const [vision, setVision] = useState(() => prefill?.vision || null);
  const [visionOpen, setVisionOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const generated = !!prefill && !newWorker;
  return <>
    <form onSubmit={async event => {
      event.preventDefault(); if (busy || disabled) return;
      const form = event.currentTarget;
      const request = { request_key: requestKey, reviewed: generated ? reviewed : true, ...fcaccPayload(form, vision) };
      if (newWorker) { const { version: _version, ...details } = workerPayload(form); request.new_worker = details; }
      else { request.worker_id = worker.id; request.worker_version = worker.version; }
      setBusy(true); setError('');
      try { const result = await api.post('/fcacc/preview', request); if (result.already_saved) onSaved(result.report); else setPreview(result); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}><fieldset className="worker-fieldset" disabled={disabled || busy}><legend className="sr-only">FCACC assessment</legend>
      {newWorker && <><h3>New worker details</h3><WorkerFields api={api} worker={{}} includeClinical={false} /></>}
      <FCACCFields prefill={draftPrefill} defaultsEnabled={!!prefill || autoFill} assessorName={session.user?.name || ''} visionActions={<div className="worker-actions fcacc-actions"><Button variant="secondary" onClick={() => setVisionOpen(true)}>Vision Examination: {vision ? 'Done' : 'Not Done'}</Button>{vision && <Button variant="secondary" onClick={() => setVision(null)}>Clear vision findings</Button>}</div>} />
      {generated && <label className="clinical-review-check"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} /> I confirm that I have reviewed and, where necessary, amended the recorded findings.</label>}
    </fieldset><Notice>{error}</Notice><div className="clinical-form-footer"><span>Review the certificate before confirming. Nothing is saved at preview.</span><Button permission="fcacc:create" type="submit" disabled={busy || disabled} busy={busy}><FileText size={16} aria-hidden="true" />Preview certificate</Button></div></form>
    {visionOpen && <VisionDialog vision={vision} onClose={() => setVisionOpen(false)} onSaved={value => { setVision(value); setVisionOpen(false); }} />}
    {preview && <FCACCReportDialog api={api} record={preview.report} organisation={session.organisation} preview busy={busy} error={error} onClose={() => { if (!busy) { setPreview(null); setError(''); } }} onConfirm={async () => {
      if (busy) return; setBusy(true); setError('');
      try { const saved = await api.post('/fcacc', preview.payload); setPreview(null); onSaved(saved); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }} />}
  </>;
}

function SelectedWorker({ api, session, workerId, onChange, onSaved }) {
  const resource = useRetainedResource(api, `/workers/${workerId}`);
  const prefillResource = useResource(api, `/fcacc/prefill/${workerId}`);
  const [editing, setEditing] = useState(false);
  if (!resource.data) return <>{resource.loading ? <Loading /> : <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry worker details</Button></>}<Button variant="secondary" onClick={onChange}>Change worker</Button></>;
  return <>
    <ClinicalWorkerContext worker={resource.data} actions={<ClinicalWorkerActions onChange={onChange} onReload={resource.reload} reloading={resource.loading} onEdit={canAccess(session, 'workers:update') || session.permissions.includes('workers:manage') ? () => setEditing(true) : undefined} />} />
    <p className="section-note">FCACC does not change worker ID validity.</p><Notice>{resource.error ? `Unable to refresh worker details: ${resource.error}. Your findings are kept. Refresh worker details before confirming.` : ''}</Notice>
    {resource.data.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Verify worker identity before recording this clearance.</Notice>}
    {prefillResource.loading ? <Loading /> : <FCACCForm key={prefillResource.key} api={api} session={session} worker={resource.data} prefill={prefillResource.data?.prefill || null} autoFill={Object.hasOwn(prefillResource.data || {}, 'prefill')} disabled={resource.loading || !!resource.error || !!prefillResource.error} onSaved={onSaved} />}
    {editing && <WorkerPanel api={api} target={{ id: workerId, mode: 'edit' }} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); resource.reload(); }} />}
  </>;
}

function FCACCEntry({ api, session, onSaved }) {
  const [mode, setMode] = useState('search');
  const [workerId, setWorkerId] = useState(null);
  const [savedRecord, setSavedRecord] = useState(null);
  const saved = record => { setSavedRecord(record); setMode('search'); setWorkerId(null); onSaved(); };
  return <SurfacePanel title="New assessment">
    {mode === 'search' ? <ClinicalWorkerPicker api={api} onSelect={worker => { setWorkerId(worker.id); setMode('existing'); }} onNew={() => setMode('new')} /> : mode === 'new' ? <><Button variant="secondary" onClick={() => setMode('search')}>Search existing worker</Button><FCACCForm api={api} session={session} newWorker onSaved={saved} /></> : <SelectedWorker key={workerId} api={api} session={session} workerId={workerId} onChange={() => setMode('search')} onSaved={saved} />}
    {savedRecord && <FCACCReportDialog api={api} record={savedRecord} organisation={session.organisation} onClose={() => setSavedRecord(null)} />}
  </SurfacePanel>;
}

function EditFCACC({ api, record, onClose, onSaved }) {
  const [vision, setVision] = useState(record.findings.vision);
  const [visionOpen, setVisionOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <RecordDialog className="clinical-module-workspace" title="Edit FCACC" onClose={onClose} busy={busy}><p><strong>{record.worker.name}</strong> · FCACC {record.number} · Examination {dateOnly(record.date_of_medical_examination)}</p><form onSubmit={async event => {
    event.preventDefault(); if (busy) return;
    const changes = fcaccPayload(event.currentTarget, vision);
    setBusy(true); setError('');
    try { await api.patch(`/fcacc/${record.id}`, { version: record.version, ...changes }); onSaved(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }}><fieldset className="worker-fieldset" disabled={busy}><legend className="sr-only">FCACC corrections</legend><FCACCFields record={record} visionActions={<div className="worker-actions fcacc-actions"><Button variant="secondary" onClick={() => setVisionOpen(true)}>Vision Examination: {vision ? 'Done' : 'Not Done'}</Button>{vision && <Button variant="secondary" onClick={() => setVision(null)}>Clear vision findings</Button>}</div>} /></fieldset><Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button permission="fcacc:update" type="submit" disabled={busy} busy={busy}>Save Changes</Button></div></form>
    {visionOpen && <VisionDialog vision={vision} onClose={() => setVisionOpen(false)} onSaved={value => { setVision(value); setVisionOpen(false); }} />}
  </RecordDialog>;
}

function FCACCRecord({ api, target, session, onClose, onSaved }) {
  const resource = useResource(api, `/fcacc/${target.id}`);
  if (resource.loading || resource.error) return <RecordDialog title={target.edit ? 'Edit FCACC' : 'FCACC Certificate'} onClose={onClose}>{resource.loading ? <Loading /> : <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></>}</RecordDialog>;
  return target.edit ? <EditFCACC api={api} record={resource.data} onClose={onClose} onSaved={onSaved} /> : <FCACCReportDialog api={api} record={resource.data} organisation={session.organisation} onClose={onClose} />;
}

function FCACCList({ api, session, revision, onSaved }) {
  const recordAction = useRef(null);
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
      api.post('/fcacc/search', { search, page, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }).then(data => {
        if (!active) return; setState({ key, data });
        if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
      }).catch(e => { if (active) setState({ key, error: e.message }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, search, dates, page, key]);
  const loading = state.key !== key;
  const openRecord = (event, record, edit = false) => { recordAction.current = event.currentTarget; setTarget({ id: record.id, edit }); };
  const closeRecord = () => { setTarget(null); requestAnimationFrame(() => { if (recordAction.current?.isConnected) recordAction.current.focus({ preventScroll: true }); }); };
  const columns = [
    { id: 'worker', header: 'Worker / assessment', cell: record => <><strong>{record.worker.name}</strong><small className="cell-subtitle">{record.worker.employee_id || 'Employee ID not recorded'} · FCACC {record.number}</small></> },
    { id: 'assessor', header: 'Assessment by', cell: record => record.competency_assessment_by },
    { id: 'date', header: 'Examination date', cell: record => dateOnly(record.date_of_medical_examination) },
    { id: 'vertigo', header: 'Vertigo', cell: record => record.findings.vertigo_test_passed },
    { id: 'action', header: 'Action', cell: record => <div className="worker-row-actions"><Button variant="secondary" aria-label={`View FCACC ${record.number}`} onClick={event => openRecord(event, record)}>View</Button><Button permission="fcacc:update" variant="secondary" aria-label={`Edit FCACC ${record.number}`} onClick={event => openRecord(event, record, true)}>Edit</Button></div> },
  ].map(column => ({ ...column, className: `fcacc-cell-${column.id}` }));
  return <div className="fcacc-records-view"><DataTable title="Assessment records" caption="FCACC records" columns={columns} rows={state.data?.items || []} rowKey={record => record.id} tableClassName="fcacc-records-table" loading={loading} error={loading ? '' : state.error} onRetry={() => setReload(v => v + 1)} emptyTitle="No FCACCs Found" emptyDescription="Saved clearance records appear here. Try clearing the search or dates." pagination={{ page, pageSize: 10, total: state.data?.total || 0, onPage: setPage }} toolbar={<><div className="fcacc-record-filters"><Field label="Search FCACCs" type="search" autoComplete="off" maxLength={250} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />{[['date_from', 'From date'], ['date_to', 'To date']].map(([name, label]) => <Field key={name} label={label} type="date" value={dates[name]} onChange={e => { setDates({ ...dates, [name]: e.target.value }); setPage(1); }} />)}<div className="fcacc-filter-actions"><Button variant="secondary" onClick={() => { setSearch(''); setDates({ date_from: '', date_to: '' }); setPage(1); }}>Clear filters</Button>
    <Button permission="fcacc:export" variant="secondary" disabled={busy} onClick={async () => {
      setBusy(true); setError('');
      try { const blob = await api.request('/fcacc/export', { method: 'POST', responseType: 'blob', body: JSON.stringify({ search, ...Object.fromEntries(Object.entries(dates).filter(([, value]) => value)) }) }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'FCACC_List.xlsx'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>Download Excel</Button></div></div><Notice>{error}</Notice></>} />
    {target && <FCACCRecord key={`${target.id}:${target.edit}`} api={api} target={target} session={session} onClose={closeRecord} onSaved={() => { setTarget(null); setReload(v => v + 1); onSaved(); }} />}
  </div>;
}

export function FCACCPage({ api, session }) {
  const [tab, setTab] = useState(canAccess(session, 'fcacc:create') ? 'entry' : 'list');
  const [listOpened, setListOpened] = useState(!canAccess(session, 'fcacc:create'));
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  return <div className="clinical-module-workspace"><ClinicalModuleHeader title="FCACC" icon={ShieldCheck} items={[[ 'entry', 'New assessment', ClipboardCheck ], ['list', 'Records', FileText]].filter(([key]) => key !== 'entry' || canAccess(session, 'fcacc:create'))} current={tab} onChange={value => { setTab(value); if (value === 'list') setListOpened(true); }} /><Notice success>{message}</Notice>
    {canAccess(session, 'fcacc:create') && <div hidden={tab !== 'entry'}><FCACCEntry api={api} session={session} onSaved={() => { setRevision(v => v + 1); setMessage('FCACC Saved'); }} /></div>}
    <div hidden={tab !== 'list'}>{listOpened && <FCACCList api={api} session={session} revision={revision} onSaved={() => { setRevision(v => v + 1); setMessage('FCACC updated successfully.'); }} />}</div>
  </div>;
}
