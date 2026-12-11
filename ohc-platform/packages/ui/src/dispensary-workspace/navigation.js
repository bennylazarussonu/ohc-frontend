import { canAccess } from '../access.js';
export const dispensarySections = ['today', 'dispense', 'stock', 'indents', 'approvals', 'orders', 'first-aid-boxes', 'reports'];
export function sectionAllowed(session, section) {
  if (section === 'stock') return canAccess(session, 'stock:read') || canAccess(session, 'catalogue:read');
  return canAccess(session, ({ today: 'dispensary:read', dispense: 'dispense:read', stock: 'stock:read', indents: 'procurement:read', approvals: 'procurement:read', orders: 'procurement:read', 'first-aid-boxes': 'fab:read', reports: 'reports:read' })[section]);
}
export function toolAllowed(session, tool) {
  return canAccess(session, ({ direct: 'dispense:create', prescriptions: 'dispense:read', history: 'dispense:read', verify: 'stock:read', reconcile: 'stock:read', excess: 'stock:read', worksheet: 'stock:opening', inventory: 'stock:read', expiry: 'stock:read', catalogue: 'catalogue:read', balance: 'reports:read', usage: 'reports:read', 'legacy-balance': 'reports:read' })[tool]);
}
const tools = { dispense: ['prescriptions', 'direct', 'history'], stock: ['inventory', 'verify', 'reconcile', 'excess', 'worksheet', 'expiry', 'catalogue'], reports: ['balance', 'usage', 'legacy-balance', 'history'] };
export const todayQueues = ['review', 'deliveries', 'attention', 'doctor_review', 'ioc_pending', 'partial_deliveries'];
const tabs = ['indent', 'quotations', 'comparison', 'approval', 'orders'];
export function canUseProcurement(session) {
  const org = session.organisation;
  return org?.modules.includes('ohc') && org.modules.includes('pharmacy') && org.pharmacy_mode === 'internal' && session.permissions.some(value => ['procurement:manage', 'procurement:request', 'procurement:read', 'procurement:recommend', 'procurement:approve'].includes(value));
}
export function isDispensaryRoute(search, session) {
  const view = new URLSearchParams(search).get('view');
  return ['dispensary', 'fab', 'alerts', 'medicines'].includes(view) || (view === 'pharmacy' && session.organisation?.pharmacy_mode === 'internal' && session.organisation.modules.includes('ohc'));
}
export function parseDispensaryRoute(search, session) {
  const params = new URLSearchParams(search), view = params.get('view');
  let section = ['alerts', 'medicines'].includes(view) ? 'stock' : view === 'fab' ? 'first-aid-boxes' : view === 'pharmacy' ? (['orders', 'invoices'].includes(params.get('desk')) ? 'orders' : 'indents') : params.get('section');
  if (!dispensarySections.includes(section)) section = session.access?.profile_id === 'fab_custodian' ? 'first-aid-boxes' : 'today';
  const indentId = ['indents', 'orders'].includes(section) && /^[a-zA-Z0-9_-]{1,100}$/.test(params.get('indent') || '') ? params.get('indent') : null;
  let tool = view === 'alerts' ? 'expiry' : view === 'medicines' ? 'catalogue' : tools[section]?.includes(params.get('tool')) ? params.get('tool') : tools[section]?.[0] || null;
  const countTab = tool === 'excess' ? 'approvals' : 'count';
  if (['verify', 'excess'].includes(tool)) tool = 'reconcile';
  return { section, tool, countTab, indentId, queue: todayQueues.includes(params.get('queue')) ? params.get('queue') : null, page: Math.max(1, Number.isInteger(Number(params.get('page'))) ? Number(params.get('page')) : 1), recordId: /^[a-f0-9]{24}$/.test(params.get('record') || '') ? params.get('record') : null, zoneId: /^[a-f0-9]{24}$/.test(params.get('zone') || '') ? params.get('zone') : null, tab: tabs.includes(params.get('tab')) ? params.get('tab') : 'indent', allowed: !['indents', 'approvals', 'orders'].includes(section) || canUseProcurement(session), returnLocation: dispensaryHref({ section }) };
}
export function dispensaryHref({ section = 'today', tool, indentId, tab, search, page, created_from, created_to, attention, queue, task, orderId, recordId, zoneId, from, backQueue, backPage, worklist } = {}) {
  if (!dispensarySections.includes(section)) section = 'today';
  const params = new URLSearchParams({ view: 'dispensary', section });
  if (['indents','orders','approvals'].includes(section) && /^[a-z_]{1,40}$/.test(worklist || '')) params.set('worklist', worklist);
  if (tools[section]?.includes(tool)) params.set('tool', tool);
  if (['indents', 'orders'].includes(section)) {
    if (/^[a-zA-Z0-9_-]{1,100}$/.test(indentId || '')) params.set('indent', indentId);
    if (tabs.includes(tab)) params.set('tab', tab);
    if (search) params.set('search', String(search).slice(0, 250));
    if (Number.isInteger(Number(page)) && Number(page) > 1) params.set('page', String(page));
    for (const [key, value] of Object.entries({ created_from, created_to })) if (/^\d{4}-\d{2}-\d{2}$/.test(value || '')) params.set(key, value);
    if (attention === '1') params.set('attention', '1');
  }
  if (section === 'approvals' && Number.isInteger(Number(page)) && Number(page) > 1) params.set('page', String(page));
  if (section === 'today') {
    if (todayQueues.includes(queue)) params.set('queue', queue);
    if (Number.isInteger(Number(page)) && Number(page) > 1) params.set('page', String(page));
  }
  if (['indents', 'orders'].includes(section)) {
    if (['compare', 'ioc', 'invoice', 'receipt'].includes(task)) params.set('task', task);
    if (/^[a-f0-9]{24}$/.test(orderId || '')) params.set('order', orderId);
    if (from === 'approvals') { params.set('from', 'approvals'); if (Number.isInteger(Number(backPage)) && Number(backPage) > 1) params.set('back_page', String(backPage)); }
    if (from === 'today') { params.set('from', 'today'); if (todayQueues.includes(backQueue)) params.set('back_queue', backQueue); if (Number.isInteger(Number(backPage)) && Number(backPage) > 1) params.set('back_page', String(backPage)); }
  }
  if (section === 'dispense' && /^[a-f0-9]{24}$/.test(recordId || '')) params.set('record', recordId);
  if (section === 'first-aid-boxes' && /^[a-f0-9]{24}$/.test(zoneId || '')) params.set('zone', zoneId);
  return `?${params}`;
}

export function todayTaskHref(target, queue, page) {
  if (!target || !['indents', 'orders', 'dispense', 'stock', 'first-aid-boxes'].includes(target.section)) return null;
  return dispensaryHref({ section: target.section, tool: target.tool, indentId: target.indent_id, tab: target.tab, task: target.task, orderId: target.order_id, recordId: target.record_id, zoneId: target.zone_id, from: 'today', backQueue: queue, backPage: page });
}
