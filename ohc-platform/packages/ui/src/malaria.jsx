import { useEffect, useState } from 'react';
import { Button, Empty, Field, Loading, Notice, Pagination, SurfacePanel, TableScroll } from './components.jsx';
import { FileText, RotateCw, TestTube2 } from 'lucide-react';
import { canAccess } from './access.js';
import { ClinicalModuleHeader } from './clinical-module-header.jsx';
import { ClinicalWorkerContext } from './clinical-worker-context.jsx';
import { useRetainedResource } from './hooks.js';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';
import { MalariaCardDialog } from './malaria-card.jsx';

function ScreeningForm({ api, resource, draft, onUncertain, onSaved, onClose, busy, setBusy }) {
  const [requestKey] = useState(() => draft?.request_key || crypto.randomUUID());
  const [error, setError] = useState('');
  const worker = resource.data;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return <><ClinicalWorkerContext worker={worker} actions={<Button variant="ghost" disabled={busy || resource.loading} onClick={resource.reload}><RotateCw size={15} aria-hidden="true" />Reload worker details</Button>} /><Notice>{resource.error ? `Unable to refresh worker details: ${resource.error}. Your test details are kept. Refresh worker details before saving.` : ''}</Notice>
    <form onChange={event => { const values = new FormData(event.currentTarget); onUncertain({ request_key: requestKey, date_of_test: values.get('date_of_test'), tested_by: values.get('tested_by') }); }} onSubmit={async event => {
      event.preventDefault(); if (busy || resource.loading || resource.error) return;
      const values = new FormData(event.currentTarget);
      setBusy(true); setError('');
      const request = { request_key: requestKey, worker_id: worker.id, worker_version: worker.version, date_of_test: values.get('date_of_test'), tested_by: values.get('tested_by') };
      try { const record = await api.post('/malaria', request); onSaved(record); }
      catch (e) { onUncertain(request); setError(e.message); } finally { setBusy(false); }
    }}><fieldset className="worker-fieldset" disabled={busy || resource.loading || !!resource.error}><legend className="sr-only">Screening details</legend><div className="form-grid"><Field label="Date of Test" name="date_of_test" type="date" required defaultValue={draft?.date_of_test || today} max={today} min={worker.dob || undefined} /><Field label="Tested By" name="tested_by" required defaultValue={draft?.tested_by || ''}><option value="">Select testing provider</option><option>BMC</option><option>Diagnostic Lab</option></Field></div></fieldset><Notice>{error}</Notice><div className="clinical-form-footer"><Button variant="secondary" disabled={busy} onClick={onClose}>Back to workers</Button><Button permission="malaria:create" type="submit" busy={busy} disabled={busy || resource.loading || !!resource.error}>Save &amp; Generate Report</Button></div></form>
  </>;
}

function ScreeningDialog({ api, workerId, draft, onUncertain, onSaved, onClose }) {
  const resource = useRetainedResource(api, `/workers/${workerId}`);
  const [busy, setBusy] = useState(false);
  return <RecordDialog className="compact-screening-dialog" title="Test for Malaria" onClose={onClose} busy={busy}>{!resource.data ? resource.loading ? <Loading /> : <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry worker details</Button></> : <ScreeningForm api={api} resource={resource} draft={draft} onUncertain={onUncertain} onSaved={onSaved} onClose={onClose} busy={busy} setBusy={setBusy} />}</RecordDialog>;
}

function MalariaTable({ api, workers = false, revision, onSelect }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ key: null });
  const key = JSON.stringify([search, page, revision, retry]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api.post(workers ? '/workers/search' : '/malaria/search', { search, page, page_size: 10 }).then(data => {
        if (!active) return; setState({ key, data });
        if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
      }).catch(e => { if (active) setState({ key, error: e.message }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, workers, search, page, key]);
  return <SurfacePanel title={workers ? 'Choose a worker' : 'Screening records'}><div className="clinical-record-search"><Field label={workers ? 'Search workers for malaria test' : 'Search malaria tests'} type="search" placeholder="Name, employee ID or phone" autoComplete="off" maxLength={250} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div>
    {state.key !== key ? <Loading /> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" onClick={() => setRetry(v => v + 1)}>Try again</Button></> : <>
      {state.data.items.length ? <TableScroll><table className="compact-clinical-table"><caption className="sr-only">{workers ? 'Workers for malaria screening' : 'Recorded malaria tests'}</caption><thead><tr>{['Worker / employee ID', ...(workers ? ['Agency', 'Date of birth'] : ['Date of test', 'Tested by']), 'Action'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{state.data.items.map(item => {
        const w = workers ? item : item.worker;
        return <tr key={item.id}><td><strong>{w.name}</strong><small>{w.employee_id || 'Employee ID not recorded'}{!workers && ` · Screening ${item.number}`}</small></td>{workers ? <><td data-label="Agency">{w.contractor_name || 'Not recorded'}</td><td data-label="Date of birth">{dateOnly(w.dob)}</td></> : <><td data-label="Date of test">{dateOnly(item.date_of_test)}</td><td data-label="Tested by">{item.tested_by}</td></>}<td><Button permission={workers ? 'malaria:create' : 'malaria:read'} variant="secondary" aria-label={workers ? `Test for Malaria ${w.number}` : `View malaria card ${item.number}`} onClick={() => onSelect(item)}>{workers ? 'Test for Malaria' : 'View card'}</Button></td></tr>;
      })}</tbody></table></TableScroll> : <Empty title={workers ? 'No workers found' : 'No malaria tests found'} description={search ? 'Try another search.' : workers ? 'Add a worker in Workers, then return here to record their test.' : 'Saved screenings appear here.'} />}
      <Pagination page={page} total={state.data.total} pageSize={10} onPage={setPage} />
    </>}
  </SurfacePanel>;
}

export function MalariaPage({ api, session }) {
  const [tab, setTab] = useState(canAccess(session, 'malaria:create') ? 'new' : 'tests');
  const [visited, setVisited] = useState(!canAccess(session, 'malaria:create'));
  const [workerId, setWorkerId] = useState(null);
  const [card, setCard] = useState(null);
  const [revision, setRevision] = useState(0);
  const [saved, setSaved] = useState(false);
  const [drafts, setDrafts] = useState({});
  return <div className="clinical-module-workspace"><ClinicalModuleHeader title="Malaria Test" icon={TestTube2} items={[[ 'new', 'New screening', TestTube2 ], ['tests', 'Records', FileText]].filter(([key]) => key !== 'new' || canAccess(session, 'malaria:create'))} current={tab} onChange={value => { setTab(value); if (value === 'tests') setVisited(true); }} /><Notice success>{saved ? 'Screening saved. Open Records to view or print the card again.' : ''}</Notice>
    {canAccess(session, 'malaria:create') && <div hidden={tab !== 'new'}><MalariaTable api={api} workers revision={0} onSelect={worker => setWorkerId(worker.id)} /></div>}
    {visited && <div hidden={tab !== 'tests'}><MalariaTable api={api} revision={revision} onSelect={record => setCard({ id: record.id })} /></div>}
    {workerId && <ScreeningDialog key={workerId} api={api} workerId={workerId} draft={drafts[workerId]} onUncertain={draft => setDrafts(previous => ({ ...previous, [workerId]: draft }))} onClose={() => setWorkerId(null)} onSaved={record => { setDrafts(previous => { const { [workerId]: _draft, ...remaining } = previous; return remaining; }); setWorkerId(null); setSaved(true); setRevision(v => v + 1); setCard({ id: record.id, saved: true }); }} />}
    {card && <MalariaCardDialog key={card.id} api={api} target={card} organisation={session.organisation} onClose={() => setCard(null)} />}
  </div>;
}
