import { useState } from 'react';
import { WorkersPage } from './workers.jsx';
import { OPDPage } from './opd.jsx';
import { PreEmploymentPage } from './preemployment.jsx';
import { RenewalsPage } from './renewals.jsx';
import { clinicalWorkerId } from './clinical-navigation.js';
import { ErrorState } from './components/ui/ohc';

export const clinicalViews = ['workers', 'opd', 'id-renew', 'pre-emp'];

// Keep existing clinical editors alive through Settings/Back. Each linked worker has its own draft.
export function ClinicalWorkspace({ api, session, view, search, active }) {
  const [retained, setRetained] = useState({ view, search });
  if (active && (retained.view !== view || retained.search !== search)) setRetained({ view, search });
  const current = active ? { view, search } : retained;
  const [visited, setVisited] = useState({ [current.view]: true });
  if (!visited[current.view]) setVisited(previous => ({ ...previous, [current.view]: true }));
  const [workerSearch, setWorkerSearch] = useState(current.search);
  if (current.view === 'workers' && workerSearch !== current.search) setWorkerSearch(current.search);
  const workerId = clinicalWorkerId(current.search);
  const invalid = new URLSearchParams(current.search).has('worker') && !workerId;
  const entry = workerId || 'general';
  const [entries, setEntries] = useState({ opd: {}, 'id-renew': {} });
  if (['opd', 'id-renew'].includes(current.view) && !invalid && !entries[current.view][entry]) setEntries(previous => ({ ...previous, [current.view]: { ...previous[current.view], [entry]: true } }));
  return <>
    {visited['pre-emp'] && <div hidden={current.view !== 'pre-emp'}><PreEmploymentPage api={api} session={session} active={active && current.view === 'pre-emp'} /></div>}
    {visited.workers && <div hidden={current.view !== 'workers'}><WorkersPage api={api} session={session} routeSearch={workerSearch} active={active && current.view === 'workers'} /></div>}
    {invalid && ['opd', 'id-renew'].includes(current.view) && <><ErrorState message="This worker link is invalid. Select a worker from the register." /><a className="button button-secondary" href="?view=workers">Open workers</a></>}
    {Object.keys(entries.opd).map(key => <div key={key} hidden={current.view !== 'opd' || key !== entry || invalid}><OPDPage api={api} session={session} active={active && current.view === 'opd' && key === entry && !invalid} initialWorkerId={key === 'general' ? null : key} /></div>)}
    {Object.keys(entries['id-renew']).map(key => <div key={key} hidden={current.view !== 'id-renew' || key !== entry || invalid}><RenewalsPage api={api} session={session} active={active && current.view === 'id-renew' && key === entry && !invalid} initialWorkerId={key === 'general' ? null : key} /></div>)}
  </>;
}
