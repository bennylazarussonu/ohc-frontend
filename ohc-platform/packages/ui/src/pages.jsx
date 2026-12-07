import { useState } from 'react';
import { ArrowLeft, ArrowUpRight, Building2, ShieldCheck, Users } from 'lucide-react';
import { Button, dateTime, Empty, Loading, moduleNames, Notice, PageTitle, Pagination, TableScroll } from './components.jsx';
import { useResource } from './hooks.js';
import { OrganisationUsers } from './platform-users.jsx';
import { directoryBackLink, directoryReturnSuffix } from './organisation-navigation.js';
import { PharmacyOrganisationSettings } from './pharmacy-settings.jsx';
import { SettingsPage, SettingsSection } from './settings-page.jsx';
import { OrganisationLetterhead } from './organisation-letterhead.jsx';
import { OrganisationNameSettings } from './organisation-name-settings.jsx';
import { StatusBadge, Surface } from './components/ui/ohc';

function Resource({ resource, children }) {
  if (resource.loading) return <Loading />;
  if (resource.error) return <div className="resource-error"><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></div>;
  return children;
}

export function ModuleList({ modules }) {
  return <div className="module-list">{Object.entries(moduleNames).map(([id, name]) => <div className="module-row" key={id}><div><strong>{name}</strong><p>{({ ohc: 'Clinical care, prescriptions and inventory', laboratory: 'Tests, samples and reports', pharmacy: 'Purchasing, stock and dispatch', industry: 'Approvals, orders and expenditure' })[id]}</p></div><span className={`status ${modules.includes(id) ? 'status-active' : ''}`}>{modules.includes(id) ? 'Enabled' : 'Not enabled'}</span></div>)}</div>;
}

export function Overview({ session }) {
  return <><PageTitle title="Dashboard" description="Your organisation and the people who keep it running." /><section className="organisation-summary"><div className="org-monogram">{session.organisation.name[0]}</div><div><h2>{session.organisation.name}</h2><p>{session.organisation.slug}</p></div><span className="status status-active">Active</span></section><div className="section-heading"><h2>Workspace services</h2><span className="muted">Configured for your organisation</span></div><ModuleList modules={session.organisation.modules} /><p className="section-note">Choose an available service from the navigation to start working.</p>{session.permissions.includes('users:manage') && <a className="text-link" href="?view=users"><Users size={17} /> Manage your team <ArrowUpRight size={16} /></a>}</>;
}

export function OrganisationPage({ session, api }) {
  const org = session.organisation;
  const descriptions = { ohc: 'Clinical care, prescriptions and dispensary', pharmacy: org.pharmacy_mode === 'internal' ? 'Indents, invoice verification and goods receipt' : 'Indents, quotations, orders and invoice documents', laboratory: 'Laboratory workspace', industry: 'Industry workspace' };
  const active = org.active !== false;
  return <SettingsPage title="Organisation details" description="Your organisation details and available services.">
    <Surface className="account-settings-surface">
      <div className="profile-identity"><span className="organisation-identity-mark"><Building2 size={28} aria-hidden="true" /></span><div><span className="account-eyebrow">Your organisation</span><h2>{org.name}</h2></div><StatusBadge tone={active ? 'success' : 'warning'}>{active ? 'Active' : 'Suspended'}</StatusBadge></div>
      <OrganisationNameSettings api={api} session={session} />
      <OrganisationLetterhead api={api} session={session} />
      <SettingsSection title="Workspace details" description="These details are set by the platform administrator."><dl className="account-detail-rows"><div><dt>Workspace code</dt><dd>{org.slug}</dd></div><div><dt>Created</dt><dd>{org.created_at ? dateTime(org.created_at) : 'Not recorded'}</dd></div>{org.modules.includes('pharmacy') && <div><dt>Pharmacy setup</dt><dd>{({ internal: 'OHC dispensary', commercial: 'Linked pharmacy' })[org.pharmacy_mode] || 'Not configured'}</dd></div>}</dl></SettingsSection>
      <SettingsSection title="Available services" description="Services available to your team." className="organisation-modules-section"><ul className="settings-module-list">{Object.entries(moduleNames).map(([id, name]) => <li key={id}><div><strong>{name}</strong><p>{descriptions[id]}</p></div><StatusBadge tone={org.modules.includes(id) ? 'success' : 'neutral'}>{org.modules.includes(id) ? 'Enabled' : 'Not enabled'}</StatusBadge></li>)}</ul></SettingsSection>
      <div className="account-settings-footnote"><ShieldCheck size={17} aria-hidden="true" /><p>Your Administrator can update the organisation name and letterhead here. Contact the platform administrator to change available services.</p></div>
    </Surface>
  </SettingsPage>;
}

export { ProfilePage, SecurityPage, AppearancePage } from './account-settings.jsx';

export { StaffPage as UsersPage } from './staff.jsx';
export { OrganisationsPage } from './organisation-directory.jsx';

export function OrganisationManagePage({ api }) {
  const id = new URLSearchParams(location.search).get('id') || '';
  const users = new URLSearchParams(location.search).get('section') === 'users';
  const resource = useResource(api, `/organisations/${encodeURIComponent(id)}`);
  const returnSuffix = directoryReturnSuffix(location.search);
  return <><a className="back-link" aria-label="Back to organisations" href={directoryBackLink(location.search)}><ArrowLeft size={16} />Organisations</a><Resource resource={resource}>{resource.data && <><nav className="organisation-sections" aria-label="Organisation sections"><a className={`button ${users ? 'button-ghost' : 'button-secondary'}`} aria-current={!users ? 'page' : undefined} href={`?view=organisation&id=${id}${returnSuffix}`}>Overview</a><a className={`button ${users ? 'button-secondary' : 'button-ghost'}`} aria-current={users ? 'page' : undefined} href={`?view=organisation&id=${id}&section=users${returnSuffix}`}>Users</a></nav>{users ? <OrganisationUsers key={id} org={resource.data} api={api} /> : <OrganisationSettings key={resource.data.id + resource.data.active + resource.data.modules.join(',')} org={resource.data} api={api} onSaved={resource.reload} />}</>}</Resource></>;
}

function OrganisationSettings({ org, api, onSaved }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  return <><PageTitle title={org.name} description={`Organisation identifier: ${org.slug}`} /><section className="detail-section"><div className="section-heading"><h2>Workspace status</h2><span className={`status ${org.active ? 'status-active' : ''}`}>{org.active ? 'Active' : 'Suspended'}</span></div><p className="section-note">Suspending an organisation signs out its users and prevents further access. Its records are retained.</p><Button variant="secondary" disabled={busy} onClick={async () => {
    if (!window.confirm(`${org.active ? 'Suspend' : 'Reactivate'} ${org.name}?`)) return;
    setBusy(true); setError(''); try { await api.patch(`/organisations/${org.id}`, { active: !org.active }); onSaved(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }}>{org.active ? 'Suspend organisation' : 'Reactivate organisation'}</Button></section><section className="detail-section"><h2>Available services</h2><form onSubmit={async e => {
    e.preventDefault(); const modules = new FormData(e.currentTarget).getAll('modules'); setBusy(true); setError('');
    try { await api.patch(`/organisations/${org.id}`, { modules }); onSaved(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }}><fieldset className="module-options"><legend className="sr-only">Available services</legend>{Object.entries(moduleNames).map(([id, name]) => <label key={id}><input type="checkbox" name="modules" value={id} defaultChecked={org.modules.includes(id)} /><span>{name}</span></label>)}</fieldset><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save services'}</Button></form></section><PharmacyOrganisationSettings org={org} api={api} onSaved={onSaved} /><Notice>{error}</Notice><p className="section-note"><ShieldCheck size={16} />Platform administration does not grant access to this organisation’s clinical records.</p></>;
}

export { AuditPage } from './audit.jsx';

export function AccessDenied({ description = 'Your account does not have permission to open this section.' }) { return <><PageTitle title="Access restricted" description={description} /><a className="text-link" href="?">Return to your workspace</a></>; }
