import { lazy, Suspense, useState } from 'react';
import { Boxes, ChartNoAxesCombined, ClipboardList, FileCheck2, HeartPulse, Package, Pill, PackagePlus, Plus, ClipboardCheck, ListChecks, CalendarClock, BookOpen, Scale, ShieldCheck } from 'lucide-react';
import { canAccess } from '../access.js';
import { PageHeader, SectionNavigation, SelectField } from '../components/ui/ohc';
import { Loading } from '../components.jsx';
import { DispensaryPage } from '../dispensary.jsx';
import { TodayPage } from './today.jsx';
import { ExpiryAlerts } from '../expiry-alerts.jsx';
import { MedicinesPage } from '../medicines.jsx';
import { FABPage } from '../fab.jsx';
import { navigate } from '../navigation.js';
import { sectionAllowed, toolAllowed, canUseProcurement, dispensaryHref, parseDispensaryRoute } from './navigation.js';
import './density.css';
import { useApprovals } from './approvals.jsx';
import { StockCounting } from './stock-counting.jsx';
import { ReportsHeading, StockReports } from './stock-reports.jsx';

const Procurement = lazy(() => import('../pharmacy.jsx').then(module => ({ default: module.PharmacyPage })));
const sections = [
  ['today', 'Today', HeartPulse], ['dispense', 'Dispense', Pill], ['stock', 'Stock', Boxes],
  ['indents', 'Procurement', ClipboardList],
  ['first-aid-boxes', 'First Aid Boxes', Package], ['reports', 'Reports', ChartNoAxesCombined],
];
const descriptions = { today: 'Review pending decisions, incoming supplies and stock attention.', dispense: 'Supply medicines, complete prescriptions and record returns.', stock: 'Check available batches, verify stock and manage existing receipts.', indents: 'Request supplies and review pharmacy responses.', approvals: 'Review pending purchase amounts and approve or return recommendations.', orders: 'Track approved orders, supplier invoices and goods received.', 'first-aid-boxes': 'Manage first aid stock, consumption and replenishment.', reports: 'Review balances and dispensing history.' };
const toolOptions = { dispense: [['prescriptions', 'Pending prescriptions'], ['direct', 'Direct supply'], ['history', 'History & returns']], stock: [['inventory', 'Current stock'], ['reconcile', 'Count stock'], ['worksheet', 'Starting balances'], ['expiry', 'Expiry dates'], ['catalogue', 'Medicine list']], reports: [['balance', 'Stock balances'], ['usage', 'Usage']] };
const stockIcons = { inventory: Boxes, verify: ClipboardCheck, reconcile: Scale, worksheet: ListChecks, expiry: CalendarClock, catalogue: BookOpen };


export function DispensaryWorkspace({ api, session, active, search }) {
  // Keep the last workspace URL when Settings or another OHC page is open.
  const [retained, setRetained] = useState(search);
  if (active && retained !== search) setRetained(search);
  const routeSearch = active ? search : retained;
  const route = parseDispensaryRoute(routeSearch, session);
  const availableTools = toolOptions[route.section]?.filter(([tool]) => toolAllowed(session, tool));
  if (session.access?.configured) {
    if (route.tool && !new URLSearchParams(routeSearch).has('tool') && !toolAllowed(session, route.tool)) route.tool = availableTools?.[0]?.[0];
    route.allowed = route.allowed && sectionAllowed(session, route.section) && (!route.tool || toolAllowed(session, route.tool));
  }
  const [visited, setVisited] = useState({ [route.section]: true });
  if (!visited[route.section]) setVisited(previous => ({ ...previous, [route.section]: true }));
  const [procurementSearch, setProcurementSearch] = useState(routeSearch);
  const procurementOpen = ['indents', 'approvals', 'orders'].includes(route.section) && route.allowed;
  if (procurementOpen && procurementSearch !== routeSearch) setProcurementSearch(routeSearch);
  const approvalResource = useApprovals(api, JSON.stringify([session.user.id, session.organisation.id, session.permissions, routeSearch]), active && canUseProcurement(session), route.section === 'approvals' ? route.page : 1);
  const label = sections.find(([id]) => id === route.section)?.[1];
  const items = sections.filter(([id]) => sectionAllowed(session, id) && (!['indents', 'approvals', 'orders'].includes(id) || canUseProcurement(session))).map(([id, label, Icon]) => ({ id, label, count: id === 'indents' && !approvalResource.loading && !approvalResource.error ? approvalResource.data?.total ?? undefined : undefined, amount: id === 'indents' && !approvalResource.loading && !approvalResource.error && approvalResource.data?.total ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(approvalResource.data?.total_amount || 0)) : undefined, icon: <Icon size={18} strokeWidth={1.7} aria-hidden="true" />, href: dispensaryHref({ section: id }) }));
  const [catalogueVisited, setCatalogueVisited] = useState(route.tool === 'catalogue');
  if (route.tool === 'catalogue' && !catalogueVisited) setCatalogueVisited(true);
  const [countsVisited, setCountsVisited] = useState(route.tool === 'reconcile');
  if (route.tool === 'reconcile' && !countsVisited) setCountsVisited(true);
  const recordOpen = procurementOpen && route.indentId;
  const currentDispense = route.allowed && route.section === 'dispense';
  const reportsOpen = route.allowed && route.section === 'reports' && sectionAllowed(session, 'reports') && toolAllowed(session, route.tool);
  const currentReports = reportsOpen && ['balance', 'usage'].includes(route.tool);
  const embeddedWorkspace = !currentReports && ['dispense', 'stock', 'reports'].includes(route.section)
    && !['expiry', 'catalogue', 'reconcile'].includes(route.tool)
    && (route.section !== 'reports' || reportsOpen);
  return <div className="dispensary-workspace workspace-page-frame workspace-page-wide" data-section={route.section}>
    {!recordOpen && <><SectionNavigation label="Dispensary sections" items={items} currentId={['approvals','orders'].includes(route.section) ? 'indents' : route.section} />
      {currentDispense && <header className="dispense-workspace-heading">
        <h1>Dispense</h1>
        <nav className="dispense-workspace-tabs" aria-label="Dispense views">
          {availableTools.map(([tool, title]) => <a key={tool} aria-current={route.tool === tool ? 'page' : undefined}
            href={dispensaryHref({ section: 'dispense', tool })}>{title}</a>)}
        </nav>
      </header>}
      {reportsOpen && <ReportsHeading session={session} tool={route.tool} />}
      {!reportsOpen && !currentDispense && (!['indents','approvals','orders'].includes(route.section) || !route.allowed) && <div className="dispensary-section-heading"><PageHeader title={label} description={['first-aid-boxes','approvals'].includes(route.section)?undefined:descriptions[route.section]} icon={items.find(item => item.id === route.section)?.icon} />
        {!['stock', 'reports'].includes(route.section) && toolOptions[route.section] && <SelectField label={`${label} view`} value={route.tool} onChange={event => navigate(dispensaryHref({ section: route.section, tool: event.target.value }))}>{toolOptions[route.section].filter(([value]) => toolAllowed(session, value)).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</SelectField>}
      </div>}
      {route.section === 'stock' && <div className="stock-task-navigation">
        <nav className="stock-primary-actions" aria-label="Stock actions">
          {canUseProcurement(session) && <a className="button button-primary" href={dispensaryHref({ section: 'orders' })}><PackagePlus size={17} aria-hidden="true" />{canAccess(session, 'stock:receive', session.permissions.some(value => ['stock:receive', 'procurement:manage'].includes(value))) ? 'Receive delivery' : 'View deliveries'}</a>}
          {toolAllowed(session, 'direct') && <a className="button button-secondary" href={dispensaryHref({ section: 'dispense', tool: 'direct' })}><Pill size={17} aria-hidden="true" />Give medicines</a>}
          {canAccess(session, 'catalogue:create') && <a className="button button-secondary" href={dispensaryHref({ section: 'stock', tool: 'catalogue' })}><Plus size={17} aria-hidden="true" />Add medicine</a>}
        </nav>
        <nav className="stock-task-tabs" aria-label="Stock tasks">{availableTools.filter(([value]) => value !== 'worksheet' || session.user.role === 'ADMIN').map(([value, text]) => { const Icon = stockIcons[value]; return <a key={value} href={dispensaryHref({ section: 'stock', tool: value })} aria-current={route.tool === value ? 'page' : undefined}><Icon size={16} aria-hidden="true" />{text}</a>; })}</nav>
      </div>}
    </>}
    {route.section === 'reports' && route.allowed && !reportsOpen && <p role="alert">Reports are unavailable for this account.</p>}
    {visited.reports && sectionAllowed(session, 'reports') && <div hidden={!currentReports}>
      <StockReports api={api} active={active && currentReports} report={route.tool} />
    </div>}
    {!route.allowed && <p role="alert">{session.access?.configured ? 'This section is not available for your account.' : 'Procurement is not available for this account.'}</p>}
    {visited.today && <div hidden={route.section !== 'today'}><TodayPage api={api} session={session} active={active && route.section === 'today'} queue={route.queue} page={route.page} /></div>}
    {route.allowed && ['dispense', 'stock', 'reports'].some(key => visited[key]) && <div hidden={!embeddedWorkspace}><DispensaryPage api={api} session={session} active={active && embeddedWorkspace} workspaceSection={route.section} workspaceTool={route.tool === 'legacy-balance' ? 'balance' : route.tool} initialRecordId={route.recordId} /></div>}
    {countsVisited && <div hidden={!route.allowed || route.section !== 'stock' || route.tool !== 'reconcile'}><StockCounting api={api} session={session} active={active && route.allowed && route.section === 'stock' && route.tool === 'reconcile'} initialTab={route.countTab} /></div>}
    {catalogueVisited && route.allowed && <div hidden={route.section !== 'stock' || route.tool !== 'catalogue'}><MedicinesPage api={api} session={session} embedded /></div>}
    {route.allowed && route.section === 'stock' && route.tool === 'expiry' && <ExpiryAlerts api={api} embedded />}
    {visited['first-aid-boxes'] && sectionAllowed(session, 'first-aid-boxes') && <div hidden={route.section !== 'first-aid-boxes'}><FABPage api={api} embedded initialZoneId={route.section === 'first-aid-boxes' ? route.zoneId : null} /></div>}
    {canUseProcurement(session) && (visited.indents || visited.orders || visited.approvals) && <div hidden={!procurementOpen}><Suspense fallback={<Loading />}><Procurement api={api} session={session} routeSearch={procurementSearch} active={active && procurementOpen} embedded /></Suspense></div>}
  </div>;
}
