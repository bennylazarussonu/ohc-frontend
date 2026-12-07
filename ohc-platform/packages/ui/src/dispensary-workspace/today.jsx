import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ClipboardCheck, PackageCheck, Pill, RefreshCw } from 'lucide-react';
import { ActionQueue, Button, ErrorState, InlineNotice, LoadingState } from '../components/ui/ohc';
import { Pagination } from '../components.jsx';
import { navigate } from '../navigation.js';
import { dispensaryHref, todayTaskHref } from './navigation.js';

const labels = { review: 'Review & approvals', deliveries: 'Incoming supplies', attention: 'Stock & dispensing', doctor_review: 'Doctor review', ioc_pending: 'IOC awaiting approval', partial_deliveries: 'Partial deliveries' };
const icons = { review: ClipboardCheck, deliveries: PackageCheck, attention: Pill };
const metrics = [['doctor_review', 'Doctor review'], ['ioc_pending', 'IOC awaiting approval'], ['partial_deliveries', 'Partial deliveries']];
function age(value) {
  if (!value) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} hr ago` : `${Math.floor(minutes / 1440)} day${minutes >= 2880 ? 's' : ''} ago`;
}
function useToday(api, scope, active, path) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null, data: null, error: '', revision: -1 });
  const key = `${scope}:${path}`;
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    if (!active) return;
    let current = true;
    api.request(path).then(data => {
      if (!data?.as_of || (!data.groups && !Array.isArray(data.items))) throw new Error('Today is unavailable. Please try again.');
      if (current) setState({ key, data, error: '', revision });
    }).catch(error => { if (current) setState(previous => ({ key, data: previous.key === key && ![401, 403].includes(error.status) ? previous.data : null, error: error.message, revision })); });
    return () => { current = false; };
  }, [api, key, path, active, revision]);
  useEffect(() => {
    if (!active) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') reload(); };
    const timer = setInterval(refresh, 60000); window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [active, reload]);
  return { ...(state.key === key ? state : { data: null, error: '' }), loading: state.key !== key || state.revision !== revision, reload };
}

export function TodayPage({ api, session, active = true, queue = null, page = 1 }) {
  const scope = JSON.stringify([session.user.id, session.user.role, session.user.procurement_enabled, session.user.procurement_approver, session.organisation.id, session.organisation.modules, session.organisation.pharmacy_mode, session.permissions]);
  const path = queue ? `/dispensary/tasks?queue=${queue}&page=${page}&page_size=20` : '/dispensary/today?limit=5';
  const resource = useToday(api, scope, active, path);
  const { data, error, loading, reload } = resource;
  const state = error ? 'stale' : 'ready';
  const rows = items => items.map(item => ({ ...item, age: age(item.occurred_at), href: todayTaskHref(item.target, queue, page) }));
  return <div className="dispensary-today">
    <div className="today-update"><div>{queue && <a className="back-link" href={dispensaryHref({ section: 'today' })}><ArrowLeft size={15} aria-hidden="true" />Back to Today</a>}{data && <><strong>{data.organisation.name}{data.organisation.site ? ` · ${data.organisation.site}` : ''}</strong><span>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'Asia/Kolkata' }).format(new Date(`${data.business_date}T12:00:00+05:30`))}</span><small>Updated {new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(data.as_of))} IST</small></>}</div><Button variant="secondary" aria-label="Refresh Today" busy={loading} onClick={reload}><RefreshCw size={15} aria-hidden="true" />Refresh</Button></div>
    {error && (data ? <InlineNotice>Could not refresh. Showing the last successful update. {error}</InlineNotice> : <ErrorState message={error} onRetry={reload} />)}
    {!data && loading && <LoadingState label="Loading Today" />}
    {data && (queue ? <><ActionQueue dense title={labels[queue]} items={rows(data.items)} total={data.total ?? null} state={data.availability === 'available' ? state : 'error'} message={data.message} onRetry={reload} /><Pagination page={page} total={data.total || 0} pageSize={20} onPage={value => navigate(dispensaryHref({ section: 'today', queue, page: value }))} /></> : <>
      <div className="today-metrics">{metrics.map(([key, label]) => data.totals[key] !== null && <a key={key} aria-label={`${label} ${data.totals[key]}`} href={dispensaryHref({ section: 'today', queue: key })}><span>{label}</span><strong>{data.totals[key]}</strong><ArrowRight size={17} aria-hidden="true" /></a>)}</div>
      <div className="today-queues">{['review', 'deliveries', 'attention'].map(key => { const group = data.groups[key], Icon = icons[key]; if (['not_enabled', 'not_permitted'].includes(group.availability)) return null; return <ActionQueue key={key} title={labels[key]} icon={<Icon size={18} aria-hidden="true" />} items={rows(group.items)} total={group.total ?? null} state={group.availability === 'unavailable' ? 'error' : state} message={group.message} onRetry={reload} allHref={dispensaryHref({ section: 'today', queue: key })} />; })}</div>
    </>)}
  </div>;
}
