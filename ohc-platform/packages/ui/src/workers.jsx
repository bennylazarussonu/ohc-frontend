import { canAccess } from './access.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, History, Pencil, Plus, Search, SlidersHorizontal, Trash2, UserPlus, UserRound, Users } from 'lucide-react';
import { Button, Loading, Notice } from './components.jsx';
import { DataTable, PageHeader, SectionNavigation, ErrorState } from './components/ui/ohc';
import { WorkerSummary, IDValiditySummary, maskedAadhaar } from './clinical-worker-context.jsx';
import './worker-register-compact.css';
import { ClinicalHistoryPanel } from './clinical-history.jsx';
import { clinicalWorkerHref, clinicalWorkerId, useClinicalSearch } from './clinical-navigation.js';
import { internalLink, navigate } from './navigation.js';
import { CreateWorkerPanel } from './worker-create.jsx';
import { WorkerDownloads, WorkerSelectionCheckbox } from './worker-downloads.jsx';
import { WorkerBulkTools } from './worker-bulk-tools.jsx';
import { useResource } from './hooks.js';
import { ContractorTypeahead } from './worker-contractor-picker.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { bloodLabel, dateOnly, WorkerFields, workerPayload, workerTextFields, WorkerValidity } from './worker-fields.jsx';

function useWorkerList(api, search, page, revision, setPage, contractor, validity) {
  const key = JSON.stringify([search, page, revision, contractor, validity]);
  const [state, setState] = useState({ key: null, data: null, error: '' });
  useEffect(() => {
    let active = true;
    const request = search || contractor || validity !== 'all' ? api.post('/workers/search', { search, contractor, validity, page, page_size: 10 }) : api.request(`/workers?page=${page}&page_size=10`);
    request.then(data => {
      if (!active) return;
      setState({ key, data, error: '' });
      if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
    }).catch(e => { if (active) setState({ key, data: null, error: e.message }); });
    return () => { active = false; };
  }, [api, key, search, page, setPage, contractor, validity]);
  return { ...state, loading: state.key !== key };
}

export function WorkerPanel({ api, target, onClose, onSaved }) {
  const resource = useResource(api, `/workers/${target.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [captureTarget, setCaptureTarget] = useState(null);
  const worker = resource.data;
  return <RecordDialog title={target.mode === 'edit' ? 'Edit Worker' : 'Worker details'} className={target.mode === 'edit' ? 'compact-worker-edit' : ''} headerActions={target.mode === 'edit' && <div className="worker-edit-capture-action" ref={setCaptureTarget} />} trapFocus busy={busy} onClose={onClose}>
    {resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></> : worker && <>
      <p className="section-note worker-edit-reference">Worker ID: {worker.number}</p>
      {worker.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Another worker in this register has the same number. Verify identity before linking clinical care.</Notice>}
      {target.mode === 'edit' ? <form onSubmit={async event => {
        event.preventDefault(); if (busy) return;
        const payload = workerPayload(event.currentTarget, worker.version);
        setBusy(true); setError('');
        try { await api.patch(`/workers/${worker.id}`, payload); onSaved('Worker updated successfully.'); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      }}><div className="worker-edit-body"><fieldset disabled={busy} className="worker-fieldset"><legend className="sr-only">Worker demographics</legend><WorkerFields api={api} worker={worker} compact captureTarget={captureTarget} captureDisabled={busy} /></fieldset>
        <WorkerValidity worker={worker} /><p className="section-note">Demographic changes do not renew ID validity.</p><Notice>{error}</Notice>
        </div><div className="worker-actions worker-edit-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy} busy={busy}>{busy ? 'Saving…' : 'Save Details'}</Button></div>
      </form> : <>
        <dl className="worker-details">{[
          ...workerTextFields.map(([key, label]) => [label, worker[key] || '—']),
          ['Gender', worker.gender || '—'], ['Date of birth', dateOnly(worker.dob)], ['Date of joining', dateOnly(worker.date_of_joining)],
          ['Weight (kg)', worker.weight ?? '—'], ['Blood group', bloodLabel(worker.blood)], ['Residence', worker.residence || '—'],
          ['Identification marks', worker.identification_marks?.join('\n') || '—'],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <WorkerValidity worker={worker} /><div className="worker-actions"><Button variant="secondary" onClick={onClose}>Close</Button></div>
      </>}
    </>}
  </RecordDialog>;
}

function WorkerRecord({ api, session, id, tab, revision, onEdit, onRemove, busy, editBlocked, editButtonRef }) {
  const resource = useResource(api, `/workers/${id}`);
  const reloadRecord = resource.reload;
  const lastRevision = useRef(revision);
  useEffect(() => { if (lastRevision.current !== revision) { lastRevision.current = revision; reloadRecord(); } }, [revision, reloadRecord]);
  const [visited, setVisited] = useState({ [tab]: true });
  if (!visited[tab]) setVisited(previous => ({ ...previous, [tab]: true }));
  const worker = resource.data;
  if (resource.loading && !worker) return <p role="status">Loading worker record…</p>;
  if (resource.error || !worker) return <ErrorState message={resource.error || 'Worker details are unavailable.'} onRetry={resource.reload} />;
  const canCreate = canAccess(session, 'opd:create', session.permissions.includes('workers:create'));
  const canRenew = canAccess(session, 'renewals:create', session.permissions.includes('workers:create'));
  const manage = session.permissions.includes('workers:manage');
  const canEdit = manage || session.permissions.includes('workers:update');
  const items = [['overview', 'Overview', UserRound], ['history', 'OPD history', History], ['renewals', 'ID renewals', BadgeCheck]].filter(([key]) => key === 'overview' || canAccess(session, key === 'history' ? 'opd:read' : 'renewals:read')).map(([key, label, Icon]) => ({ id: key, label, icon: <Icon size={17} aria-hidden="true" />, href: clinicalWorkerHref('workers', id, key) }));
  const fields = [...workerTextFields.map(([key, label]) => [label, worker[key] || 'Not recorded']), ['Gender', worker.gender || 'Not recorded'], ['Date of birth', dateOnly(worker.dob)], ['Date of joining', dateOnly(worker.date_of_joining)], ['Weight (kg)', worker.weight ?? 'Not recorded'], ['Blood group', bloodLabel(worker.blood)], ['Residence', worker.residence || 'Not recorded'], ['Identification marks', worker.identification_marks?.join('\n') || 'Not recorded']];
  return <div className="worker-record"><WorkerSummary worker={worker} heading="h1" actions={(canCreate || canRenew) && <div className="worker-record-actions">{canCreate && <a className="button button-primary" href={clinicalWorkerHref('opd', id)}><Plus size={16} />Start OPD</a>}{canRenew && <a className="button button-secondary" href={clinicalWorkerHref('id-renew', id)}><BadgeCheck size={16} />Renew ID</a>}</div>} />
    {worker.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Verify this worker’s identity before recording clinical care.</Notice>}
    <SectionNavigation label="Worker record sections" items={items} currentId={tab} />
    {visited.overview && <div hidden={tab !== 'overview'}><section className="surface-panel worker-overview"><div className="worker-overview-heading"><h2>Worker details</h2><div className="worker-overview-actions"><span>Worker ID {worker.number}</span>{canEdit && <Button ref={editButtonRef} variant="secondary" disabled={busy || editBlocked} onClick={() => onEdit(worker)}><Pencil size={16} aria-hidden="true" />Edit details</Button>}</div></div><dl className="worker-details">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><IDValiditySummary worker={worker} /></section>
      {manage && <div className="worker-record-management"><Button variant="ghost" disabled={busy} onClick={() => onRemove(worker)}><Trash2 size={16} />Remove worker</Button><small>Editing details does not renew ID validity.</small></div>}
    </div>}
    {visited.history && canAccess(session, 'opd:read') && <div hidden={tab !== 'history'}><ClinicalHistoryPanel api={api} workerId={id} kind="opd" revision={revision} organisation={session.organisation} /></div>}
    {visited.renewals && canAccess(session, 'renewals:read') && <div hidden={tab !== 'renewals'}><ClinicalHistoryPanel api={api} workerId={id} kind="renewal" revision={revision} organisation={session.organisation} /></div>}
  </div>;
}

export function WorkersPage({ api, session, routeSearch, active = true }) {
  const locationSearch = useClinicalSearch();
  const incoming = routeSearch ?? locationSearch;
  const [retained, setRetained] = useState(incoming);
  if (active && retained !== incoming) setRetained(incoming);
  const params = new URLSearchParams(active ? incoming : retained);
  const id = clinicalWorkerId(params.toString());
  const invalid = params.has('worker') && !id;
  const tab = ['overview', 'history', 'renewals'].includes(params.get('tab')) ? params.get('tab') : 'overview';
  const [selected, setSelected] = useState(() => new Set());
  const [selectionNotice, setSelectionNotice] = useState('');
  const [expandedWorkers, setExpandedWorkers] = useState(new Set());
  const [criteria, setCriteria] = useState({ search: '', contractor: '', validity: 'all' });
  const [query, setQuery] = useState(criteria);
  const [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [target, setTarget] = useState(null), [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const addButtonRef = useRef(null), registerActive = useRef(false);
  useLayoutEffect(() => { registerActive.current = active && !id && !invalid; }, [active, id, invalid]);
  const closeRegistration = () => { setCreating(false); requestAnimationFrame(() => addButtonRef.current?.focus()); };
  const editButtonRef = useRef(null);
  const closeEditor = () => { setTarget(null); requestAnimationFrame(() => editButtonRef.current?.focus()); };
  const [message, setMessage] = useState(''), [error, setError] = useState('');
  const [previousActive, setPreviousActive] = useState(active);
  if (previousActive !== active) { setPreviousActive(active); if (active) setRevision(value => value + 1); }
  const resource = useWorkerList(api, query.search, page, revision, setPage, query.contractor, query.validity);
  useEffect(() => { const timer = setTimeout(() => setQuery(criteria), 250); return () => clearTimeout(timer); }, [criteria]);
  const loading = resource.loading || JSON.stringify(criteria) !== JSON.stringify(query);
  const clearSelection = () => { if (selected.size) { setSelected(new Set()); setSelectionNotice('Selection cleared because the filters changed.'); } };
  const change = (field, value) => { clearSelection(); setCriteria(current => ({ ...current, [field]: value })); setPage(1); setMessage(''); setError(''); };
  const reload = () => setRevision(value => value + 1);
  const remove = async worker => {
    if (busy || !window.confirm(`Delete ${worker.name} from the register? Their clinical record will be retained for linked history.`)) return;
    setBusy(true); setError(''); setMessage('');
    try { await api.delete(`/workers/${worker.id}?version=${worker.version}`); setMessage('Worker removed from the register. Clinical history is retained.'); setSelected(previous => { const next = new Set(previous); next.delete(worker.id); return next; }); reload(); window.history.replaceState({}, '', '?view=workers'); window.dispatchEvent(new PopStateEvent('popstate')); }
    catch (failure) { setError(failure.message); if ([404, 409].includes(failure.status)) reload(); }
    finally { setBusy(false); }
  };
  const pageRows = loading || resource.error ? [] : resource.data?.items || [];
  const selectedOnPage = pageRows.filter(worker => selected.has(worker.id)).length;
  const toggle = (ids, checked) => { setSelected(previous => { const next = new Set(previous); ids.forEach(workerId => checked ? next.add(workerId) : next.delete(workerId)); return next; }); setSelectionNotice(''); };
  const columns = [
    { id: 'id', header: <div className="worker-id-cell"><WorkerSelectionCheckbox label="Select all workers on this page" checked={!!pageRows.length && selectedOnPage === pageRows.length} mixed={selectedOnPage > 0 && selectedOnPage < pageRows.length} disabled={!pageRows.length} onChange={event => toggle(pageRows.map(worker => worker.id), event.target.checked)} /><span>ID</span></div>, cell: worker => <div className="worker-id-cell"><WorkerSelectionCheckbox label={`Select ${worker.name} (${worker.employee_id || worker.number})`} checked={selected.has(worker.id)} onChange={event => toggle([worker.id], event.target.checked)} /><span>{worker.number}</span></div> },
    { id: 'name', header: 'Name', cell: worker => <><a className="worker-name-link" href={clinicalWorkerHref('workers', worker.id, 'overview')}>{worker.name}</a>{worker.duplicate_aadhaar && <span className="cell-subtitle">Duplicate Aadhaar — check identity</span>}</> },
    { id: 'employee', header: 'Emp. ID', cell: worker => worker.employee_id || '—' },
    { id: 'father', header: 'Fathers Name', cell: worker => worker.fathers_name || '—' },
    { id: 'aadhaar', header: 'Aadhar', cell: worker => worker.aadhar_no ? maskedAadhaar(worker.aadhar_no) : '—' },
    { id: 'gender', header: 'Gender', cell: worker => ({ MALE:'Male', FEMALE:'Female', OTHER:'Other' }[worker.gender] || '—') },
    { id: 'dob', header: 'DoB', cell: worker => dateOnly(worker.dob) },
    { id: 'weight', header: 'Weight', cell: worker => worker.weight !== null && worker.weight !== undefined ? `${worker.weight} kg` : '—' },
    { id: 'phone', header: 'Phn. No.', cell: worker => worker.phone_no ? <a className="worker-phone-link" href={`tel:${worker.phone_no}`}>{worker.phone_no}</a> : '—' },
    { id: 'action', header: 'Action', cell: worker => <div className="worker-register-row-actions"><Button className="worker-mobile-details" variant="ghost" aria-expanded={expandedWorkers.has(worker.id)} aria-label={`${expandedWorkers.has(worker.id) ? 'Hide' : 'Show'} details for ${worker.name}`} onClick={() => setExpandedWorkers(old => { const next=new Set(old);if(next.has(worker.id))next.delete(worker.id);else next.add(worker.id);return next; })}>{expandedWorkers.has(worker.id) ? 'Less' : 'Details'}</Button>{canAccess(session, 'opd:create', session.permissions.includes('workers:create')) ? <a className="button button-secondary" aria-label={`Start OPD for ${worker.name}`} href={clinicalWorkerHref('opd', worker.id)}><Plus size={16} />Start OPD</a> : <a className="button button-secondary" href={clinicalWorkerHref('workers', worker.id, 'overview')}>Open record</a>}</div> },
  ];
  return <div className="workers-workspace workspace-page-frame workspace-page-wide" onClick={internalLink}>
    <Notice success>{message}</Notice><Notice>{error}</Notice>
    {target && target.id !== id && <p className="worker-draft-notice">Your unfinished worker edit is kept. <a href={clinicalWorkerHref('workers', target.id, 'overview')}>Return to the edit</a> before editing another worker.</p>}
    <div className="workers-register-view" hidden={!!id || invalid}><PageHeader className="worker-register-header" title="Workers" description={loading ? 'Loading workers…' : resource.error ? 'Register unavailable' : `${resource.data?.total || 0} ${resource.data?.total === 1 ? "worker" : "workers"}`} icon={<Users size={22} />} actions={<div className="worker-register-actions">{session.permissions.includes('workers:create') && <Button ref={addButtonRef} disabled={!!target || busy} onClick={() => setCreating(true)}><UserPlus size={17} aria-hidden="true" />Add worker</Button>}{canAccess(session, 'workers:import', session.permissions.includes('workers:manage')) && <WorkerBulkTools api={api} onImported={() => reload()} />}{canAccess(session, 'workers:export') && <WorkerDownloads api={api} filters={query} selected={selected} count={resource.data?.total || 0} ready={!loading && !resource.error} active={active && !id && !invalid} detailed={session.permissions.includes('workers:manage')} onSuccess={setMessage} />}</div>} />
      <DataTable caption="Worker register" columns={columns.map(column => ({...column,className:`worker-register-cell-${column.id}${['father','aadhaar','gender','dob','weight'].includes(column.id) ? ' worker-register-extra' : ''}`}))} rows={resource.data?.items || []} rowKey={worker => worker.id} tableClassName="worker-register-table worker-register-demographics" loading={loading} error={resource.error} onRetry={reload} emptyTitle={query.search || query.contractor || query.validity !== 'all' ? 'No matching workers' : 'No workers found'} emptyDescription={session.permissions.includes('workers:create') ? 'Try clearing the filters or choose Add worker to register someone.' : 'Try clearing the filters.'} pagination={{ page, pageSize: 10, total: resource.data?.total || 0, onPage: setPage }} toolbar={<>
        <div className="worker-register-filters"><label className="worker-register-search"><span>Find a worker</span><div><Search size={17} aria-hidden="true" /><input type="search" aria-label="Find a worker" placeholder="Name, employee ID or phone" value={criteria.search} maxLength={250} autoComplete="off" onChange={event => change('search', event.target.value)} /></div></label><ContractorTypeahead api={api} value={criteria.contractor} onChange={value => change('contractor', value)} /><label><span>ID validity</span><select aria-label="ID validity" value={criteria.validity} onChange={event => change('validity', event.target.value)}><option value="all">All workers</option><option value="eligible">Renewal available</option><option value="active">Valid IDs</option><option value="expired">Expired</option><option value="unrecorded">Not recorded</option></select></label><div className="worker-filter-actions">
          <details className="worker-advanced-search"><summary><SlidersHorizontal size={16} aria-hidden="true" />Advanced search</summary><p>Name, employee ID, father’s name, Aadhaar, phone — separated by commas. Leave a position blank to skip it. For example: , EMP123.</p></details>
          {(criteria.search || criteria.contractor || criteria.validity !== 'all') && <Button variant="ghost" onClick={() => { clearSelection(); setCriteria({ search: '', contractor: '', validity: 'all' }); setPage(1); }}>Clear</Button>}
        </div></div>
        {(selected.size > 0 || selectionNotice) && <div className="worker-selection-summary" role="status">{selected.size > 0 ? <><strong>{selected.size} selected across pages</strong><Button variant="ghost" onClick={() => { setSelected(new Set()); setSelectionNotice(''); }}>Clear selection</Button></> : selectionNotice}</div>}
        {criteria.validity === 'eligible' && <p className="section-note">Includes workers without a recorded validity date. Check eligibility before confirming a renewal.</p>}
      </>} />
    </div>
    {(id || invalid) && <><a className="back-link" href="?view=workers"><ArrowLeft size={16} />Back to workers</a>{invalid ? <ErrorState message="This worker link is invalid. Select a worker from the register." /> : <WorkerRecord key={id} api={api} session={session} id={id} tab={tab} revision={revision} editButtonRef={editButtonRef} busy={busy} onRemove={remove} editBlocked={!!target && target.id !== id} onEdit={worker => setTarget({ id: worker.id, mode: 'edit' })} />}</>}
    {creating && session.permissions.includes('workers:create') && <div hidden={!!id || invalid}><CreateWorkerPanel api={api} onClose={closeRegistration} onSaved={worker => { closeRegistration(); setMessage(<span>Worker added successfully. <a href={clinicalWorkerHref('workers', worker.id, 'overview')}>Open worker record</a></span>); reload(); if (registerActive.current) navigate(clinicalWorkerHref('workers', worker.id, 'overview')); }} /></div>}
    {target && <div hidden={target.id !== id}><WorkerPanel key={target.id} api={api} target={target} onClose={closeEditor} onSaved={text => { closeEditor(); setMessage(text); setError(''); reload(); }} /></div>}
  </div>;
}

