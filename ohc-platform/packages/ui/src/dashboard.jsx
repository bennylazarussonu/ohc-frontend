import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Activity, ArrowRight, CalendarDays, CheckCheck, ClipboardCheck, Clock3, FileText, LayoutDashboard, Plus, RefreshCw, ShieldCheck, Stethoscope, Users } from 'lucide-react';
import { Button, Field, Loading, Notice } from './components.jsx';
import { DataTable } from './components/ui/animate-table-motion';
import { createDashboardDemo } from './dashboard-demo.js';
import { RecordDialog } from './record-dialog.jsx';
import { TrendChart as BaseTrendChart } from './trend-chart.jsx';
import { dateOnly } from './worker-fields.jsx';
import { PageHeader } from './components/ui/ohc';
import './doctor-dashboard.css';
import { canAccess } from './access.js';

const OPDRecord = lazy(() => import('./opd.jsx').then(module => ({ default: module.OPDRecord })));
const MedicalReport = lazy(() => import('./preemployment-report.jsx').then(module => ({ default: module.MedicalReportDialog })));
const TrendChart = props => <BaseTrendChart {...props} compact />;

function businessDay() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function initialRange() {
  const today = businessDay(); const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 30);
  return { date_from: from.toISOString().slice(0, 10), date_to: today };
}

function useDashboardQuery(api, path, payload) {
  const body = payload ? JSON.stringify(payload) : null;
  const [revision, setRevision] = useState(0);
  const key = useMemo(() => ({ api, path, body, revision }), [api, path, body, revision]);
  const [state, setState] = useState({ key: null, data: null, error: '' });
  useEffect(() => {
    if (!body) return;
    let active = true;
    const timer = setTimeout(() => {
      api.post(path, JSON.parse(body)).then(data => { if (active) setState({ key, data, error: '' }); })
        .catch(error => { if (active) setState({ key, data: null, error: error.message }); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [api, path, body, key]);
  return { data: state.key === key ? state.data : null, error: state.key === key ? state.error : '', loading: !!body && state.key !== key, reload: () => setRevision(value => value + 1) };
}

const titles = { preemployment: 'Pre-Employment', idrenewal: 'ID Renewal', opd: 'OPD' };
const recordColumns = [
  { id: 'number', header: 'ID', cell: row => row.number },
  { id: 'name', header: 'Worker', cell: row => row.name || '—' },
  { id: 'employee_id', header: 'Employee ID', cell: row => row.employee_id || '—' },
  { id: 'date', header: 'Date', cell: row => dateOnly(row.date) },
  { id: 'status', header: 'Status', cell: row => row.status },
];

function DashboardRecords({ api, drill, onClose, demo }) {
  const [page, setPage] = useState(1);
  const resource = useDashboardQuery(api, '/dashboard/records', { kind: drill.kind, date: drill.date, page, page_size: 20, expected_count: drill.count });
  return <RecordDialog title={`${titles[drill.kind]} · ${dateOnly(drill.date)}`} onClose={onClose} wide>
    {demo && <p className="dashboard-demo-label">Demo records · for preview only</p>}
    {resource.data?.changed_since_chart && <Notice>Records changed since this chart was loaded. This list shows the current records for the selected date. Refresh the dashboard after closing.</Notice>}
    <DataTable caption="Dashboard records" columns={recordColumns} rows={resource.data?.items || []} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle="No records on this page" emptyDescription="Records may have changed since the chart was loaded." pagination={resource.data ? { page, pageSize: 20, total: resource.data.total, onPage: setPage } : undefined} />
    {page > 1 && resource.data && !resource.data.items.length && <Button variant="secondary" onClick={() => setPage(1)}>First page</Button>}
  </RecordDialog>;
}

function useOverview(api, enabled, revision, path = '/dashboard/overview') {
  const key = useMemo(() => ({ api, enabled, revision, path }), [api, enabled, revision, path]);
  const [state, setState] = useState({ key: null, data: null, error: '' });
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    api.request(path).then(data => { if (current) setState({ key, data, error: '' }); }).catch(error => { if (current) setState(previous => ({ key, data: [401, 403].includes(error.status) || previous.key?.api !== api ? null : previous.data, error: error.message })); });
    return () => { current = false; };
  }, [api, enabled, revision, path, key]);
  return { data: state.key?.api === api ? state.data : null, error: state.key === key ? state.error : '', loading: enabled && state.key !== key };
}

function DashboardMetric({ label, value, detail, icon: Icon, tone = '', onClick }) {
  return <button type="button" className={`doctor-metric ${tone}`} onClick={onClick} disabled={!onClick}><span className="doctor-metric-top"><span>{label}</span><Icon size={18} aria-hidden="true" /></span><strong>{value.toLocaleString()}</strong><span className="doctor-metric-bottom">{detail}{onClick && <ArrowRight size={15} aria-hidden="true" />}</span></button>;
}

function DashboardPanel({ title, description, icon: Icon, action, children, className = '' }) {
  return <section className={`doctor-dashboard-panel ${className}`}><header><div><h2>{Icon && <Icon size={18} aria-hidden="true" />}{title}</h2>{description && <p>{description}</p>}</div>{action}</header>{children}</section>;
}

const queueLabels = { consultations: 'Consultations', fitness: 'Fitness review', renewals: 'ID renewals' };
const queueLinks = { consultations: '?view=opd&tab=consultation', fitness: '?view=pre-emp&tab=reports&stage=ready', renewals: '?view=workers' };

function DashboardQueue({ overview, selected, onSelect, onOpen, demo }) {
  const queue = overview.queues[selected];
  return <DashboardPanel title="Needs your attention" icon={ClipboardCheck} description="Open work across your OHC · oldest first" action={<span className="doctor-dashboard-live">Current queue</span>}>
    <div className="doctor-queue-tabs" role="group" aria-label="Work queues">{Object.entries(queueLabels).filter(([key]) => overview.can_review || key !== 'consultations').map(([key, label]) => <Button key={key} variant="ghost" aria-pressed={selected === key} onClick={() => onSelect(key)}>{label}<span>{overview.queues[key].total}</span></Button>)}</div>
    {!queue.items.length ? <div className="doctor-dashboard-empty"><CheckCheck size={26} aria-hidden="true" /><strong>{selected === 'consultations' ? 'No consultations waiting' : selected === 'fitness' ? 'No examinations ready for review' : 'No IDs due for renewal'}</strong><p>{selected === 'fitness' && queue.stations_pending ? `${queue.stations_pending} examinations still need station findings.` : 'New items appear here when they need attention.'}</p></div> : <div className="doctor-dashboard-table-wrap"><table className="doctor-queue-table"><caption className="sr-only">{queueLabels[selected]}</caption><thead><tr><th>{selected === 'fitness' ? 'Candidate' : 'Worker'}</th><th>{selected === 'renewals' ? 'Valid through' : 'Recorded'}</th><th>Status</th><th><span className="sr-only">Action</span></th></tr></thead><tbody>{queue.items.map(row => <tr key={row.id}><td><strong>{row.name || 'Name not recorded'}</strong><small>{row.employee_id || 'Employee ID not recorded'}{row.number ? ` · ${selected === 'fitness' ? 'Exam' : 'OPD'} ${row.number}` : ''}</small></td><td>{dateOnly(row.valid_until || row.date)}{row.doctor && <small>{row.doctor}</small>}</td><td><span className={`doctor-status ${selected === 'renewals' && row.status === 'Expired' ? 'doctor-status-warning' : ''}`}>{selected === 'fitness' ? 'Ready for review' : selected === 'consultations' ? 'Awaiting doctor' : row.status}</span></td><td>{!demo && (selected === 'renewals' ? <a className="button button-secondary" href={`?view=id-renew&worker=${row.id}`} aria-label={`Renew ID for ${row.name}`}>Renew<ArrowRight size={14} aria-hidden="true" /></a> : <Button variant="secondary" onClick={() => onOpen(selected, row)} aria-label={`${selected === 'fitness' ? 'Review' : 'Consult'} ${row.name}`}>{selected === 'fitness' ? 'Review' : 'Consult'}<ArrowRight size={14} aria-hidden="true" /></Button>)}</td></tr>)}</tbody></table></div>}
    <footer><span>{queue.total ? `Showing ${queue.items.length} of ${queue.total}` : 'Up to date'}{selected === 'fitness' && queue.stations_pending ? ` · ${queue.stations_pending} at stations` : ''}</span>{!demo && <a href={queueLinks[selected]}>Open {selected === 'renewals' ? 'worker register' : queueLabels[selected].toLowerCase()}<ArrowRight size={14} aria-hidden="true" /></a>}</footer>
  </DashboardPanel>;
}

export function DashboardPage({ api, session, initialDemo = false }) {
  const [range, setRange] = useState(initialRange);
  const [drill, setDrill] = useState(null);
  const [demo, setDemo] = useState(initialDemo);
  const [revision, setRevision] = useState(0);
  const [queue, setQueue] = useState(session?.user.role === 'EMPLOYEE' ? 'fitness' : 'consultations');
  const [target, setTarget] = useState(null);
  const [activity, setActivity] = useState('opd');
  const [period, setPeriod] = useState('30');
  const [dataset] = useState(() => createDashboardDemo(businessDay()));
  const demoApi = useMemo(() => ({ post: async (path, payload) => {
    if (path === '/dashboard/report') return dataset.report(payload);
    if (path === '/dashboard/records') return dataset.records(payload);
    throw new Error('Unknown demo view.');
  } }), [dataset]);
  const source = demo ? demoApi : api;
  const span = (new Date(range.date_to) - new Date(range.date_from)) / 86400000;
  const validation = !range.date_from || !range.date_to ? 'Choose both dates.' : span < 0 ? 'From date cannot be after to date.' : span >= 366 ? 'Choose a period of at most 366 days.' : '';
  const resource = useDashboardQuery(source, '/dashboard/report', validation ? null : range);
  const data = resource.data;
  const overviewResource = useOverview(api, !demo, revision);
  const dispensary = useOverview(api, !demo && !!session && canAccess(session, 'dispensary:read'), revision, '/dispensary/today?limit=1');
  const overview = demo ? { business_date: businessDay(), as_of: new Date().toISOString(), can_review: true, today: { opd_completed: 8, opd_registered: 11, examinations: 6, renewals: 4 }, workers: { total: 4444, active: 1988, expired: 2456, not_recorded: 0, due_soon: 3 }, queues: { consultations: { total: 3, items: [{ id: 'demo-consult', number: 41, name: 'Demo worker', employee_id: 'DEMO-0041', date: businessDay(), doctor: 'Demo doctor' }] }, fitness: { total: 2, items: [], stations_pending: 4 }, renewals: { total: 2459, items: [] } }, recent: [] } : overviewResource.data;
  const refresh = () => { setRevision(value => value + 1); resource.reload(); };
  useEffect(() => {
    const refreshCurrent = () => { if (document.visibilityState !== 'hidden') setRevision(value => value + 1); };
    const timer = setInterval(refreshCurrent, 60000); window.addEventListener('focus', refreshCurrent);
    return () => { clearInterval(timer); window.removeEventListener('focus', refreshCurrent); };
  }, []);
  const open = (kind, row) => setTarget({ kind, id: row.id, edit: kind === 'consultations', consultation: kind === 'consultations' });
  const selectedQueue = overview && !overview.can_review && queue === 'consultations' ? 'fitness' : queue;
  return <div className="doctor-dashboard">
    <div className="doctor-dashboard-kicker"><span><LayoutDashboard size={14} aria-hidden="true" />{session?.organisation.name || 'OHC workspace'}</span><span><CalendarDays size={14} aria-hidden="true" />{new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'Asia/Kolkata' }).format(new Date())}</span></div>
    <PageHeader title="Dashboard" description="Your OHC at a glance. Pick up the next consultation or review." actions={<><Button variant="secondary" aria-label="Refresh dashboard" disabled={overviewResource.loading && !demo} onClick={refresh}><RefreshCw size={16} aria-hidden="true" />Refresh</Button>{!demo && canAccess(session, "opd:create") && <a href="?view=opd&tab=new" className="button"><Plus size={16} aria-hidden="true" />Start OPD</a>}</>} />
    {import.meta.env.DEV && <div className="dashboard-data-source" role="group" aria-label="Dashboard data source"><Button variant={demo ? 'primary' : 'secondary'} aria-pressed={demo} onClick={() => { setDemo(true); setDrill(null); }}>Demo data</Button><Button variant={demo ? 'secondary' : 'primary'} aria-pressed={!demo} onClick={() => { setDemo(false); setDrill(null); }}>Live data</Button></div>}
    {demo && <p className="dashboard-demo-label" role="status">Demo data — preview only. No clinical records are created.</p>}
    {!demo && overviewResource.error && <><Notice>{overviewResource.error}{overview ? ' Showing the last successful update. Refresh before acting.' : ''}</Notice><Button variant="secondary" onClick={refresh}>Retry current work</Button></>}
    {!overview && overviewResource.loading && <Loading />}
    {overview && <>
      <div className="doctor-dashboard-update"><span><span className="doctor-live-dot" />{dateOnly(overview.business_date)} · OHC-wide activity</span><small>Updated {new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(overview.as_of))} IST{!demo && overviewResource.loading ? ' · Refreshing…' : ''}</small></div>
      <div className="doctor-dashboard-metrics"><DashboardMetric label="OPDs completed today" value={overview.today.opd_completed} detail={`${overview.today.opd_registered} visits registered today`} icon={Stethoscope} />
        <DashboardMetric label="Awaiting consultation" value={overview.queues.consultations.total} detail="Pending across all dates" icon={Clock3} tone="doctor-metric-accent" onClick={overview.can_review ? () => setQueue('consultations') : undefined} />
        <DashboardMetric label="Ready for fitness review" value={overview.queues.fitness.total} detail={`${overview.queues.fitness.stations_pending} examinations at stations`} icon={ClipboardCheck} onClick={() => setQueue('fitness')} />
        <DashboardMetric label="IDs needing renewal" value={overview.queues.renewals.total} detail={`${overview.workers.expired} expired · ${overview.workers.due_soon} due within 5 days`} icon={ShieldCheck} onClick={() => setQueue('renewals')} /></div>
      <div className="doctor-dashboard-main"><DashboardQueue overview={overview} selected={selectedQueue} onSelect={setQueue} onOpen={open} demo={demo} /><aside className="doctor-dashboard-aside">
        <DashboardPanel title="Quick actions" icon={Plus}><nav aria-label="Clinical quick actions">{[[Stethoscope, 'Start OPD', '?view=opd&tab=new', 'Find a worker and begin a visit'], [ClipboardCheck, 'Register candidate', '?view=pre-emp&tab=entry', 'Start a pre-employment examination'], [ShieldCheck, 'Renew ID', '?view=id-renew', 'Check eligibility and examine'], [Users, 'Worker register', '?view=workers', 'Search profiles and clinical history']].filter(([,label]) => canAccess(session, ({ 'Start OPD': 'opd:create', 'Register candidate': 'preemployment:create', 'Renew ID': 'renewals:create', 'Worker register': 'workers:read' })[label])).map(([Icon, label, href, detail]) => <a key={label} href={href} aria-disabled={demo || undefined} onClick={event => { if (demo) event.preventDefault(); }}><Icon size={18} aria-hidden="true" /><span><strong>{label}</strong><small>{detail}</small></span><ArrowRight size={15} aria-hidden="true" /></a>)}</nav></DashboardPanel>
        <DashboardPanel title="Worker ID status" icon={Users} description={`${overview.workers.total.toLocaleString()} registered workers`}><dl className="doctor-id-summary">{[['Active', overview.workers.active, 'positive'], ['Expired', overview.workers.expired, 'warning'], ['Validity not recorded', overview.workers.not_recorded, 'neutral']].map(([label, value, tone]) => <div key={label}><dt><i className={`doctor-key-${tone}`} />{label}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl><p className="doctor-dashboard-footnote">Current validity · independent of activity dates.</p></DashboardPanel>
      </aside></div>
    </>}
    {!demo && session && canAccess(session, "dispensary:read") && <DashboardPanel title="Dispensary" icon={ClipboardCheck} description="Supplies and dispensing needing attention" action={<a className="doctor-text-link" href="?view=dispensary&section=today">Open dispensary<ArrowRight size={14} aria-hidden="true" /></a>}>{dispensary.error ? <p className="doctor-dashboard-footnote">Dispensary summary could not refresh. <button type="button" className="doctor-inline-retry" onClick={refresh}>Try again</button></p> : !dispensary.data ? <Loading /> : <div className="doctor-dispensary-summary">{[['review', 'Reviews & approvals'], ['deliveries', 'Incoming supplies'], ['attention', 'Stock & dispensing']].filter(([key]) => !['not_enabled', 'not_permitted'].includes(dispensary.data.groups[key].availability)).map(([key, label]) => <a key={key} href={`?view=dispensary&section=today&queue=${key}`}><span>{label}</span><strong>{dispensary.data.groups[key].availability === 'available' ? dispensary.data.groups[key].total.toLocaleString() : 'Unavailable'}</strong><ArrowRight size={16} aria-hidden="true" /></a>)}</div>}</DashboardPanel>}
    <div className="doctor-dashboard-section-heading"><div><h2>Clinical activity</h2><p>Review recorded activity for a selected period.</p></div><Field label="Activity period" value={period} onChange={event => { const value = event.target.value; setPeriod(value); if (value !== 'custom') { const next = initialRange(); const start = new Date(`${next.date_to}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - Number(value)); setRange({ ...next, date_from: start.toISOString().slice(0, 10) }); } }}><option value="0">Today</option><option value="6">Last 7 days</option><option value="30">Last 31 days</option><option value="custom">Custom dates</option></Field></div>
    {period === 'custom' && <div className="doctor-dashboard-date-range"><Field label="From" type="date" required value={range.date_from} onChange={event => setRange({ ...range, date_from: event.target.value })} /><Field label="To" type="date" required value={range.date_to} onChange={event => setRange({ ...range, date_to: event.target.value })} /></div>}
    {validation ? <Notice>{validation}</Notice> : resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry dashboard</Button></> : data && <div className="doctor-dashboard-analytics">
      <DashboardPanel title="Activity trend" icon={Activity} description={`${dateOnly(data.date_from)} – ${dateOnly(data.date_to)}`}><div className="doctor-queue-tabs" role="group" aria-label="Activity charts">{Object.entries(titles).map(([kind, title]) => <Button key={kind} variant="ghost" aria-pressed={activity === kind} onClick={() => setActivity(kind)}>{title}</Button>)}</div><div className="doctor-activity-chart"><TrendChart title={titles[activity]} points={data.trends[activity]} onSelect={point => setDrill({ kind: activity, ...point })} /></div></DashboardPanel>
      <DashboardPanel title="Period summary" icon={FileText} description="By encounter, examination and renewal date"><dl className="doctor-period-summary"><div><dt>OPDs completed</dt><dd>{data.opd.finished.toLocaleString()}</dd></div><div><dt>Examinations registered</dt><dd>{data.preemployment.total.toLocaleString()}</dd></div><div className="doctor-period-breakdown"><dt>Fit / Unfit / Ongoing</dt><dd>{data.preemployment.fit} / {data.preemployment.unfit} / {data.preemployment.ongoing}</dd></div><div><dt>ID renewals completed</dt><dd>{data.renewals.toLocaleString()}</dd></div></dl><p className="doctor-dashboard-footnote">Examination outcomes reflect their current status. Charts include all registrations.</p></DashboardPanel>
    </div>}
    {overview?.can_review && <DashboardPanel title="Recent completed OPDs" icon={Stethoscope} description="Latest visits across the OHC" action={!demo && <a className="doctor-text-link" href="?view=opd&tab=reports">All OPDs<ArrowRight size={14} aria-hidden="true" /></a>}><div className="doctor-recent-list">{!overview.recent.length ? <p className="doctor-dashboard-footnote">No completed OPDs recorded yet.</p> : overview.recent.map(row => <div key={row.id}><span className="doctor-visit-icon"><Stethoscope size={17} aria-hidden="true" /></span><div><strong>{row.name}</strong><small>{row.employee_id || 'Employee ID not recorded'} · OPD {row.number}</small></div><span>{dateOnly(row.date)}<small>{row.doctor || 'Doctor not recorded'}</small></span>{!demo && <Button variant="ghost" aria-label={`View OPD ${row.number}`} onClick={() => open('report', row)}>View<FileText size={15} aria-hidden="true" /></Button>}</div>)}</div></DashboardPanel>}
    {drill && <DashboardRecords key={`${demo}:${drill.kind}:${drill.date}`} api={source} demo={demo} drill={drill} onClose={() => setDrill(null)} />}
    {target && <Suspense fallback={<Loading />}>{target.kind === 'fitness' ? <MedicalReport api={api} session={session} target={target} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); refresh(); }} /> : <OPDRecord api={api} session={session} target={target} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); refresh(); }} />}</Suspense>}
  </div>;
}
