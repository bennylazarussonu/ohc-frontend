import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Search, SlidersHorizontal, UserPlus } from 'lucide-react';
import { Button } from './components.jsx';
import { DataTable } from './components/ui/ohc';
import { ContractorTypeahead } from './worker-contractor-picker.jsx';
import { IDValiditySummary, maskedAadhaar } from './clinical-worker-context.jsx';
import { dateOnly } from './worker-fields.jsx';
import { CreateWorkerPanel } from './worker-create.jsx';
import './worker-register-compact.css';
import './preemployment-worker-register.css';

export function PreemploymentWorkerRegister({ api, onSelect, disabled = false }) {
  const [criteria, setCriteria] = useState({ search: '', contractor: '', validity: 'all' });
  const [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null });
  const [expanded, setExpanded] = useState(new Set());
  const [registering, setRegistering] = useState(false);
  const root = useRef(null);
  const key = JSON.stringify([criteria, page, revision]);
  const current = state.key === key;
  const change = (name, value) => { setCriteria(old => ({ ...old, [name]: value })); setPage(1); setExpanded(new Set()); };
  useEffect(() => {
    let active = true;
    const controller = new AbortController(), version = api.sessionVersion;
    const timer = setTimeout(() => {
      api.post('/workers/search', { ...criteria, search: criteria.search.trim(), page, page_size: 10 }, { signal: controller.signal }).then(data => {
        if (!active || version !== api.sessionVersion) return;
        setState({ key, data });
        if (page > 1 && (page - 1) * 10 >= data.total) setPage(Math.max(1, Math.ceil(data.total / 10)));
      }).catch(error => { if (active && version === api.sessionVersion && error.name !== 'AbortError') setState({ key, error: error.message }); });
    }, 250);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [api, criteria, page, revision, key]);
  const choose = worker => { if (current && !disabled) onSelect(worker); };
  const toggle = id => setExpanded(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const columns = [
    { id: 'id', header: 'ID', cell: worker => worker.number },
    { id: 'name', header: 'Name', cell: worker => <><Button className="preemp-worker-name" variant="ghost" disabled={disabled} onClick={() => choose(worker)}>{worker.name}</Button>{worker.duplicate_aadhaar && <small className="clinical-picker-warning">Duplicate Aadhaar — verify identity</small>}</> },
    { id: 'employee', header: 'Emp. ID', cell: worker => worker.employee_id || '—' },
    { id: 'father', header: 'Fathers Name', cell: worker => worker.fathers_name || '—' },
    { id: 'aadhaar', header: 'Aadhar', cell: worker => worker.aadhar_no ? maskedAadhaar(worker.aadhar_no) : '—' },
    { id: 'gender', header: 'Gender', cell: worker => ({ MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' }[worker.gender] || '—') },
    { id: 'dob', header: 'DoB', cell: worker => dateOnly(worker.dob) },
    { id: 'weight', header: 'Weight', cell: worker => worker.weight != null ? `${worker.weight} kg` : '—' },
    { id: 'phone', header: 'Phn. No.', cell: worker => worker.phone_no ? <a className="worker-phone-link" href={`tel:${worker.phone_no}`}>{worker.phone_no}</a> : '—' },
    { id: 'action', header: 'Action', cell: worker => <><div className="worker-register-row-actions"><Button variant="ghost" className="worker-mobile-details" aria-label={`${expanded.has(worker.id) ? 'Hide' : 'Show'} details for ${worker.name}`} aria-expanded={expanded.has(worker.id)} onClick={() => toggle(worker.id)}>Details</Button><Button variant="secondary" disabled={disabled} data-select-worker aria-label={`Select worker ${worker.number}`} onClick={() => choose(worker)}>Select<ArrowRight size={16} aria-hidden="true" /></Button></div><div className="preemp-worker-validity"><IDValiditySummary worker={worker} compact /><span>Valid through {dateOnly(worker.id_valid_until)}</span><span>Agency: {worker.contractor_name || 'Not recorded'}</span></div></> },
  ];
  const loading = !current;
  return <div ref={root} className="workers-workspace preemp-worker-register"><div className="workers-register-view">
    <div className="preemp-register-heading"><span role="status">{loading ? 'Finding workers…' : state.error ? 'Worker search unavailable' : `${(state.data?.total || 0).toLocaleString('en-IN')} workers`}</span><Button permission="workers:create" variant="secondary" className="preemp-inline-register" aria-haspopup="dialog" disabled={disabled} onClick={() => setRegistering(true)}><UserPlus size={16} aria-hidden="true" />Register a new worker</Button></div>
    <DataTable caption="Matching workers" columns={columns.map(column => ({ ...column, className: `worker-register-cell-${column.id}${['father','aadhaar','gender','dob','weight'].includes(column.id) ? ' worker-register-extra' : ''}` }))} rows={current ? state.data?.items || [] : []} rowKey={worker => worker.id} tableClassName="worker-register-table worker-register-demographics preemp-register-table" loading={loading} error={current ? state.error : ''} onRetry={() => setRevision(value => value + 1)} emptyTitle="No matching workers" emptyDescription="Clear the filters or choose Register a new worker." pagination={{ page, pageSize: 10, total: current ? state.data?.total || 0 : 0, onPage: setPage }} toolbar={<div className="worker-register-filters">
      <label className="worker-register-search"><span>Find a worker</span><div><Search size={17} aria-hidden="true" /><input type="search" aria-label="Search worker" placeholder="Name, employee ID or phone" value={criteria.search} maxLength={250} autoComplete="off" disabled={disabled} onChange={event => change('search', event.target.value)} onKeyDown={event => { if (event.key === 'ArrowDown' && current && !disabled) { const first = root.current?.querySelector('button[data-select-worker]'); if (first) { event.preventDefault(); first.focus(); } } }} /></div></label>
      <ContractorTypeahead api={api} disabled={disabled} value={criteria.contractor} onChange={value => change('contractor', value)} />
      <label><span>ID validity</span><select aria-label="ID validity" disabled={disabled} value={criteria.validity} onChange={event => change('validity', event.target.value)}><option value="all">All workers</option><option value="eligible">Renewal available</option><option value="active">Valid IDs</option><option value="expired">Expired</option><option value="unrecorded">Not recorded</option></select></label>
      <div className="worker-filter-actions"><details className="worker-advanced-search"><summary><SlidersHorizontal size={15} aria-hidden="true" />Advanced search</summary><p>Search by name, employee ID, father’s name, Aadhaar or phone. For field-specific search, use the Workers register’s comma-separated order. Start the first examination here; completed examinations continue in ID Renewal.</p></details>{(criteria.search || criteria.contractor || criteria.validity !== 'all') && <Button variant="ghost" onClick={() => { setCriteria({ search: '', contractor: '', validity: 'all' }); setPage(1); setExpanded(new Set()); }}>Clear</Button>}</div>
    </div>} />
    {registering && <CreateWorkerPanel api={api} onClose={() => setRegistering(false)} onSaved={worker => { setRegistering(false); onSelect(worker); }} />}
  </div></div>;
}
