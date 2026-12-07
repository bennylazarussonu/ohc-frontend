import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, DataTable } from '../components/ui/ohc';
import { dispensaryHref } from './navigation.js';
import { navigate } from '../navigation.js';
import './approvals.css';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value || 0));
export function useApprovals(api, scope, active, page = 1) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({});
  const key = `${scope}:${page}:${revision}`;
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!active) return;
    let current = true;
    api.request(`/dispensary/tasks?queue=ioc_pending&page=${page}&page_size=20`).then(data => {
      if (!data?.as_of || !Array.isArray(data.items)) throw new Error('Approvals could not load. Please try again.');
      if (current) setResult({ key, data });
    }).catch(error => { if (current) setResult({ key, error: error.message }); });
    return () => { current = false; };
  }, [api, active, key, page]);
  useEffect(() => {
    if (!active) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') reload(); };
    const timer = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('procurement-approval-changed', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('procurement-approval-changed', refresh); };
  }, [active, reload]);
  return { ...(result.key === key ? result : {}), loading: result.key !== key, reload };
}

export function ApprovalsPage({ resource, page = 1 }) {
  const { data, loading, error, reload } = resource;
  const denied = data && data.availability !== 'available';
  const rows = data?.items || [];
  const columns = [
    { id: 'reference', header: 'Indent', cell: row => <><strong>{row.reference}</strong><small>{row.detail}</small></> },
    { id: 'doctor', header: 'Recommended by', cell: row => row.recommended_by || 'Doctor' },
    { id: 'date', header: 'Submitted', cell: row => row.occurred_at ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(row.occurred_at)) : '—' },
    { id: 'amount', header: 'Amount for approval', cell: row => row.amount == null ? 'Open IOC to review' : <strong>{money(row.amount)}</strong> },
    { id: 'action', header: 'Action', cell: row => <a className="button button-secondary" href={dispensaryHref({ section: 'indents', indentId: row.target.indent_id, tab: 'approval', task: 'ioc', from: 'approvals', backPage: page })}>{row.action === 'View IOC' ? 'View approval' : 'Review & approve'}</a> },
  ].map(column => ({ ...column, className: `approval-${column.id}` }));
  return <section className="dispensary-approvals" aria-label="Pending procurement approvals">
    <div className="approval-summary"><div><strong>{loading ? 'Checking approvals…' : error ? 'Approvals unavailable' : `${data?.total ?? 0} pending approval${data?.total === 1 ? '' : 's'}`}</strong>{!loading && !error && !denied && <span>Total awaiting approval <b>{money(data?.total_amount)}</b></span>}</div><Button variant="secondary" busy={loading} onClick={reload}><RefreshCw size={16} aria-hidden="true" />Refresh approvals</Button></div>
    <p className="section-note">Review suppliers and the amount first. An authorised Doctor or Project Manager can approve.</p>
    <DataTable caption="Pending approvals" columns={columns} rows={rows} rowKey={row => row.key} loading={loading} error={error || (denied ? data.message || 'Approvals are not available for this account.' : '')} onRetry={reload} emptyTitle="No approvals pending" emptyDescription="New Doctor recommendations will appear here." tableClassName="approval-grid" pagination={{ page, pageSize: 20, total: data?.total || 0, onPage: value => navigate(dispensaryHref({ section: 'approvals', page: value })) }} />
  </section>;
}
