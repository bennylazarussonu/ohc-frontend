import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search, UserPlus } from 'lucide-react';
import { Button, EmptyState, InlineNotice, LoadingState, Pagination, TextField } from './components/ui/ohc';
import { IDValiditySummary } from './clinical-worker-context.jsx';
import { dateOnly } from './worker-fields.jsx';

export function ClinicalWorkerPicker({ api, onSelect, onNew, disabled = false, active = true, showInitialResults = false }) {
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null });
  const results = useRef(null);
  const searchInput = useRef(null);
  useEffect(() => { if (active && !disabled && !searchInput.current?.closest('[hidden]')) searchInput.current?.focus({ preventScroll: true }); }, [active, disabled]);
  const key = JSON.stringify([search, page, revision]);
  useEffect(() => {
    if ((!search.trim() && !showInitialResults) || disabled) return;
    let active = true;
    const controller = new AbortController(), version = api.sessionVersion;
    const timer = setTimeout(() => {
      api.post('/workers/search', { search: search.trim(), page, page_size: 10 }, { signal: controller.signal }).then(data => {
        if (active && version === api.sessionVersion) setState({ key, data });
      }).catch(error => { if (active && version === api.sessionVersion && error.name !== 'AbortError') setState({ key, error: error.message }); });
    }, 250);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [api, search, page, key, disabled, showInitialResults]);
  const current = state.key === key;
  return <section className="clinical-worker-picker" aria-label="Worker selection">
    <div className="clinical-picker-toolbar"><div className="clinical-picker-search"><Search size={18} aria-hidden="true" /><TextField ref={searchInput} type="search" label="Search worker" placeholder="Name, employee ID or phone" autoComplete="off" maxLength={250} value={search} disabled={disabled} onChange={event => { setSearch(event.target.value); setPage(1); }} onKeyDown={event => {
      if (event.key === 'ArrowDown' && current && state.data?.items.length && !disabled) { event.preventDefault(); results.current?.querySelector('button[data-select-worker]')?.focus(); }
    }} /></div>{onNew && <Button disabled={disabled} variant="secondary" onClick={onNew}><UserPlus size={17} aria-hidden="true" />Add New Worker</Button>}</div>
    <div className="clinical-picker-hint"><p>{onNew ? 'Find an existing worker first, or register a new worker.' : 'Choose the worker receiving care.'}</p><details><summary>More search options</summary><p>You can also search by father’s name or Aadhaar. Advanced comma-separated search follows the Workers register field order.</p></details></div>
    {(search.trim() || showInitialResults) && (!current ? <LoadingState label="Finding workers…" /> : state.error ? <><InlineNotice>{state.error}</InlineNotice><Button variant="secondary" disabled={disabled} onClick={() => setRevision(value => value + 1)}>Try worker search again</Button></> : <>
      <div className="clinical-picker-count" role="status">{state.data?.total || 0} matching worker{state.data?.total === 1 ? '' : 's'}</div>
      {state.data?.items.length ? <div className="clinical-worker-grid"><table className="clinical-worker-table" ref={results} aria-label="Matching workers"><thead><tr>{['Employee ID', 'Name', 'Agency', 'ID status', 'Valid through', 'Action'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{state.data.items.map(worker => <tr key={worker.id}>
        <td data-label="Employee ID" className="picker-cell-id">{worker.employee_id || 'Not recorded'}</td>
        <td data-label="Name" className="picker-cell-name"><div className="clinical-picker-identity"><strong>{worker.name}</strong>
          {worker.duplicate_aadhaar && <span className="clinical-picker-warning">Duplicate Aadhaar — verify identity</span>}
        </div></td><td data-label="Agency" className="picker-cell-contractor">{worker.contractor_name || 'Not recorded'}</td>
        <td data-label="ID status" className="picker-cell-status"><IDValiditySummary worker={worker} compact /></td>
        <td data-label="Valid through" className="picker-cell-validity">{worker.id_valid_until ? dateOnly(worker.id_valid_until) : '—'}</td>
        <td data-label="Action" className="picker-cell-action"><Button variant="secondary" disabled={disabled} data-select-worker aria-label={`Select worker ${worker.number}`} onClick={() => onSelect(worker)}>Select<ArrowRight size={16} aria-hidden="true" /></Button></td>
      </tr>)}</tbody></table></div> : <EmptyState title="No matching workers" description={onNew ? 'Try another name or employee ID, or register a new worker.' : 'Try another name or employee ID.'} />}
      {state.data?.total > 0 && <Pagination page={page} total={state.data.total} pageSize={10} onPage={setPage} />}
    </>)}
  </section>;
}
