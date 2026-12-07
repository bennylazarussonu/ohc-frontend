import { useState } from 'react';
import { fieldLabel } from './user-messages.js';
import { dateTime } from './components.jsx';
import { Button, CellMeta, DataTable, FilterBar, InlineNotice, SelectField, StatusBadge, TextField } from './components/ui/ohc';
import { SettingsPage } from './settings-page.jsx';
import { roleLabel } from './layouts.jsx';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { goToPage, pageFromUrl, useResource } from './hooks.js';

const missing = 'Not recorded';
const agent = value => value?.name ? [value.name, value.version].filter(Boolean).join(' ') : missing;
const dimensions = (width, height) => width != null && height != null ? `${width} × ${height}` : missing;
const yesNo = value => value == null ? missing : value ? 'Yes' : 'No';
function DetailGroup({ title, rows }) {
  return <section className="form-dialog-section audit-context-section"><h3>{title}</h3><dl className="audit-context-grid">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === null || value === undefined || value === '' ? missing : value}</dd></div>)}</dl></section>;
}

function AuditDetails({ record, onClose }) {
  const request = record.request || {};
  const client = request.client || {};
  const device = request.device || {};
  return <FormDialog title="Activity details" description={`${activityLabel(record.action)} · ${dateTime(record.timestamp)}`} onClose={onClose} footer={close => <Button variant="secondary" onClick={close}>Close</Button>}>
    <DetailGroup title="Activity" rows={[
      ['Outcome', record.outcome === 'success' ? 'Succeeded' : 'Failed'], ['Recorded at', dateTime(record.timestamp)],
      ['Person', record.actor_name], ['Username', record.actor_username], ['Role', roleLabel(record.actor_role)],
      ['Organisation', record.organisation_name], ['IP address', request.client_ip],
    ]} />
    <details className="audit-raw-agent"><summary>Device and connection details</summary>
    <DetailGroup title="Record references" rows={[
      ['Account reference', record.actor_id], ['Organisation reference', record.organisation_id], ['Activity reference', record.id],
      ['Related record', record.target_id], ['Record type', fieldLabel(record.target_type)], ['Application', record.source_app], ['Service', record.module],
    ]} />
    <DetailGroup title="Request" rows={[
      ['IP address', request.client_ip], ['Request ID', record.request_id], ['Session reference', request.session_id],
      ['Method', request.method], ['Route', request.path], ['HTTP status', record.http?.status_code], ['Duration', record.http?.duration_ms != null ? `${record.http.duration_ms} ms` : null],
      ['Protocol', [request.scheme, request.http_version ? `HTTP/${request.http_version}` : null].filter(Boolean).join(' ')], ['Origin', request.origin], ['Referrer origin', request.referrer_origin],
    ]} />
    <section className="form-dialog-section audit-context-section"><h3>Browser and system</h3><p className="audit-context-note">Browser-reported details describe the environment at the time of this event.</p>
      {!request.user_agent && !request.client && <p className="section-note">System details were not recorded for this event.</p>}
      <dl className="audit-context-grid">{[
        ['Browser', agent(request.browser)], ['Operating system', agent(request.operating_system)], ['Device type', request.device_type], ['Device', [device.brand, device.model || device.family].filter(Boolean).join(' ')],
        ['Timezone', client.timezone], ['Language', client.language || request.accept_language], ['Screen', dimensions(client.screen_width, client.screen_height)], ['Viewport', dimensions(client.viewport_width, client.viewport_height)],
        ['Architecture', client.architecture], ['OS platform (reported)', client.platform], ['OS platform version (reported)', client.platform_version], ['Browser full version (reported)', client.browser_full_version],
        ['App version', client.app_version], ['Device model (reported)', client.model], ['Mobile', yesNo(client.mobile)], ['CPU logical processors', client.hardware_concurrency],
        ['Device memory (reported)', client.device_memory_gb != null ? `${client.device_memory_gb} GB` : null], ['Pixel ratio', client.pixel_ratio], ['Touch points', client.touch_points],
        ['Connection', client.connection_type], ['Downlink estimate', client.connection_downlink_mbps != null ? `${client.connection_downlink_mbps} Mbps` : null],
        ['Round trip estimate', client.connection_rtt_ms != null ? `${client.connection_rtt_ms} ms` : null], ['Data saver', yesNo(client.connection_save_data)], ['Online', yesNo(client.online)], ['Cookies enabled', yesNo(client.cookies_enabled)],
        ['Client time (reported)', client.client_timestamp], ['Timezone offset (minutes)', client.timezone_offset_minutes], ['Languages', client.languages?.join(', ')], ['Color depth', client.color_depth], ['Bitness', client.bitness],
      ].filter(([, value]) => value != null && value !== '' && value !== missing).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <details className="audit-raw-agent"><summary>Raw user agent</summary><p>{request.user_agent || missing}</p></details>
    </section>
    {Object.keys(record.metadata || {}).length > 0 && <section className="form-dialog-section audit-context-section"><h3>Additional activity details</h3><dl className="audit-context-grid">{Object.entries(record.metadata).map(([key, value]) => <div key={key}><dt>{fieldLabel(key)}</dt><dd>{typeof value === 'object' ? <pre>{JSON.stringify(value, null, 2)}</pre> : String(value)}</dd></div>)}</dl></section>}
    </details>
  </FormDialog>;
}

const actionNames = {
  'supply.issued': 'Supplies issued', 'supply.returned': 'Unused supplies returned',
  'auth.login': 'Signed in', 'auth.logout': 'Signed out', 'auth.password_changed': 'Password changed',
  'platform.bootstrapped': 'Platform set up', 'organisation.created': 'Organisation created', 'organisation.updated': 'Organisation updated',
  'user.created': 'Account created', 'user.updated': 'Account updated', 'user.password_reset': 'Password reset', 'doctor.created': 'Doctor added',
  'worker.created': 'Worker added', 'worker.updated': 'Worker updated', 'worker.deleted': 'Worker deleted',
  'notification.created': 'Announcement published', 'notification.updated': 'Announcement updated', 'notification.unpublished': 'Announcement unpublished', 'notification.deleted': 'Announcement deleted',
  'pharmacy.indent_created': 'Indent created', 'pharmacy.indent_sent': 'Indent sent', 'pharmacy.indent_revised': 'Indent revised',
  'pharmacy.quotation_submitted': 'Quotation submitted', 'pharmacy.orders_confirmed': 'Orders confirmed',
  'pharmacy.supplier_invoice_uploaded': 'Invoice uploaded', 'pharmacy.supplier_invoice_verified': 'Invoice verified', 'pharmacy.supplier_invoice_rejected': 'Invoice rejected', 'pharmacy.supplier_invoice_received': 'Goods received',
};
const activityLabel = value => actionNames[value] || String(value || 'Activity').split('.').map(fieldLabel).join(' · ');
function localDayBoundary(value, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime()) || `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` !== value) return null;
  if (end) date.setHours(23, 59, 59, 999);
  return date.toISOString();
}

export function AuditPage({ api, audience }) {
  const [selected, setSelected] = useState(null);
  const [rangeError, setRangeError] = useState('');
  const params = new URLSearchParams(location.search); const page = pageFromUrl();
  const action = params.get('action') || ''; const from = params.get('from') || ''; const to = params.get('to') || '';
  const query = new URLSearchParams({ page, action });
  if (localDayBoundary(from)) query.set('date_from', localDayBoundary(from));
  if (localDayBoundary(to, true)) query.set('date_to', localDayBoundary(to, true));
  const resource = useResource(api, `/audit?${query}`);
  const columns = [
    { id: 'action', header: 'Activity', className: 'settings-activity-column', cell: row => <strong style={{ whiteSpace: 'nowrap' }}>{activityLabel(row.action)}</strong> },
    { id: 'person', header: 'Person', className: 'settings-person-column', cell: row => <>{row.actor_name || row.actor_username || missing}{row.actor_name && row.actor_username && row.actor_name !== row.actor_username && <CellMeta>{row.actor_username}</CellMeta>}{row.actor_role && <CellMeta>{roleLabel(row.actor_role)}</CellMeta>}</> },
    { id: 'time', header: 'Recorded', cell: row => dateTime(row.timestamp) },
    { id: 'outcome', header: 'Result', cell: row => <StatusBadge tone={row.outcome === 'success' ? 'success' : 'error'}>{row.outcome === 'success' ? 'Succeeded' : 'Failed'}</StatusBadge> },
    { id: 'ip', header: 'IP address', cell: row => row.request?.client_ip || missing },
    { id: 'details', header: 'Details', className: 'settings-row-action', cell: row => <Button variant="secondary" onClick={() => setSelected(row)}>View details</Button> },
  ];
  const common = ['auth.login', 'auth.logout', 'auth.password_changed'];
  const platform = ['platform.bootstrapped', 'organisation.created', 'organisation.updated', 'user.created', 'user.updated', 'user.password_reset', 'doctor.created'];
  const organisation = ['user.created', 'user.updated', 'user.password_reset', 'doctor.created', 'worker.created', 'worker.updated', 'worker.deleted', 'notification.created', 'notification.updated', 'notification.unpublished', 'notification.deleted', 'pharmacy.indent_created', 'pharmacy.indent_sent', 'pharmacy.indent_revised', 'pharmacy.quotation_submitted', 'pharmacy.orders_confirmed', 'pharmacy.supplier_invoice_uploaded', 'pharmacy.supplier_invoice_verified', 'pharmacy.supplier_invoice_rejected', 'pharmacy.supplier_invoice_received'];
  const actions = [...new Set([...common, ...(audience === 'platform' ? platform : organisation), ...(action ? [action] : [])])];
  const toolbar = <><form method="get" onSubmit={event => { const values = new FormData(event.currentTarget); if (values.get('from') && values.get('to') && values.get('from') > values.get('to')) { event.preventDefault(); setRangeError('The end date must be on or after the start date.'); } else setRangeError(''); }} onInput={() => setRangeError('')}><input type="hidden" name="view" value="audit" /><FilterBar density="compact" className="settings-audit-filters"><SelectField label="Action" name="action" defaultValue={action}><option value="">All actions</option>{actions.map(value => <option key={value} value={value}>{activityLabel(value)}</option>)}</SelectField><TextField label="From date" name="from" type="date" defaultValue={from} /><TextField label="To date" name="to" type="date" defaultValue={to} /><Button type="submit" variant="secondary">Apply filters</Button>{(action || from || to) && <a className="text-link" href="?view=audit">Clear</a>}</FilterBar></form><InlineNotice>{rangeError}</InlineNotice></>;
  return <SettingsPage wide title="Audit history" description={audience === 'platform' ? 'Platform access and organisation changes, with the people and request details behind them.' : 'Access and administrative activity recorded for your organisation.'}>
    <DataTable title="Activity records" caption="Audit records" meta={resource.data ? `${resource.data.total} event${resource.data.total === 1 ? '' : 's'}` : undefined} columns={columns} rows={resource.data?.items || []} rowKey={row => row.id} toolbar={toolbar} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle="No matching activity" emptyDescription="Administrative actions will appear here. Try changing the filters." pagination={{ page, pageSize: 20, total: resource.data?.total || 0, onPage: goToPage }} />
    <p className="settings-directory-note">Newest activity first. Dates and times use your local timezone. Open a record to see who made the change; device and connection details are available when needed.</p>
    {selected && <AuditDetails record={selected} onClose={() => setSelected(null)} />}
  </SettingsPage>;
}
