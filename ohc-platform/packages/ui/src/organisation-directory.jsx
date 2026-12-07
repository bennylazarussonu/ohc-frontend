import { useId, useState } from 'react';
import { ChevronRight, Plus, Search, Users } from 'lucide-react';
import { Avatar, Button, Field, moduleNames, PageTitle, StatusBadge } from './components.jsx';
import { DataTable } from './components/ui/animate-table-motion';
import { goToPage, pageFromUrl, useResource } from './hooks.js';
import { directoryContextSuffix } from './organisation-navigation.js';
import { OrganisationCreateDialog } from './organisation-create.jsx';

function OrganisationAccounts({ organisation }) {
  const descriptionId = useId();
  const known = Number.isInteger(organisation.user_count);
  const label = known ? `${organisation.user_count} ${organisation.user_count === 1 ? 'user' : 'users'}` : 'View users';
  return <div className="organisation-accounts"><a className="organisation-users-link" href={`?view=organisation&id=${organisation.id}&section=users${directoryContextSuffix(location.search)}`} aria-label={`Users for ${organisation.name}`} aria-describedby={descriptionId}><Users size={16} aria-hidden="true" /><span id={descriptionId}>{label}</span></a>{Number.isInteger(organisation.active_user_count) && <span className="cell-subtitle">{organisation.active_user_count} {organisation.active_user_count === 1 ? 'account' : 'accounts'} enabled</span>}</div>;
}

export function OrganisationsPage({ api, initialCreateOpen = false }) {
  const [creating, setCreating] = useState(initialCreateOpen);
  const params = new URLSearchParams(location.search);
  const page = pageFromUrl();
  const search = params.get('search') || '';
  const status = params.get('status') || 'all';
  const module = params.get('module') || 'all';
  const filtered = !!search || status !== 'all' || module !== 'all';
  const query = new URLSearchParams({ page, search, status, module });
  const resource = useResource(api, `/organisations?${query}`);
  const total = resource.data?.total || 0;
  const columns = [
    { id: 'organisation', header: 'Organisation', className: 'organisation-identity-column', cell: org => <div className="organisation-identity"><Avatar name={org.name} size="small" tone="green" /><div><strong>{org.name}</strong><span className="cell-subtitle organisation-identifier">{org.slug}</span></div></div> },
    { id: 'status', header: 'Status', cell: org => <StatusBadge tone={org.active ? 'success' : 'warning'}>{org.active ? 'Active' : 'Suspended'}</StatusBadge> },
    { id: 'modules', header: 'Available services', className: 'organisation-modules-column', cell: org => org.modules.length ? <ul className="organisation-module-tags" aria-label={`Available services for ${org.name}`}>{org.modules.map(id => <li key={id}><StatusBadge>{id === "pharmacy" && org.pharmacy_mode ? `${org.pharmacy_mode === "internal" ? "Internal" : "Commercial"} Pharmacy` : moduleNames[id]}</StatusBadge></li>)}</ul> : <span className="muted">No services included</span> },
    { id: 'users', header: 'Users', cell: org => <OrganisationAccounts organisation={org} /> },
    { id: 'created', header: 'Created', className: 'organisation-created-column', cell: org => <time dateTime={org.created_at}>{new Date(org.created_at).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}</time> },
    { id: 'actions', header: 'Action', className: 'organisation-action-column', cell: org => <a className="button button-secondary" aria-label={`Manage ${org.name}`} href={`?view=organisation&id=${org.id}${directoryContextSuffix(location.search)}`}>Manage<ChevronRight size={15} aria-hidden="true" /></a> },
  ];
  const toolbar = <form method="get" className="organisation-directory-toolbar">
    <input type="hidden" name="view" value="organisations" />
    <label className="field organisation-directory-search"><span>Search organisations</span><span className="search-field"><Search size={17} aria-hidden="true" /><input type="search" name="search" defaultValue={search} placeholder="Name or identifier" maxLength={120} /></span></label>
    <Field label="Status" name="status" defaultValue={status}><option value="all">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></Field>
    <Field label="Service" name="module" defaultValue={module}><option value="all">All services</option>{Object.entries(moduleNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}<option value="none">No services included</option></Field>
    <div className="organisation-filter-actions"><Button type="submit" variant="secondary">Search</Button>{filtered && <a className="text-link" href="?view=organisations">Clear filters</a>}</div>
  </form>;
  const meta = resource.loading ? 'Loading organisations…' : resource.error ? 'Directory unavailable' : `${total} ${filtered ? (total === 1 ? 'match' : 'matches') : (total === 1 ? 'organisation' : 'organisations')}`;
  return <div className="organisation-directory"><PageTitle title="Organisations" description="Manage workspace access, available services and the people using them." action={<Button onClick={() => setCreating(true)}><Plus size={17} aria-hidden="true" />Create organisation</Button>} />
    <DataTable title="Organisation directory" caption="Platform organisations" tableClassName="organisation-directory-table" meta={<span role="status">{meta}</span>} toolbar={toolbar} columns={columns} rows={resource.data?.items || []} rowKey={org => org.id} loading={resource.loading} error={resource.error} onRetry={resource.reload}
      emptyTitle={filtered ? 'No matching organisations' : 'Your first organisation starts here'} emptyDescription={filtered ? 'Try another name, identifier or filter combination.' : 'Create a workspace and its first administrator to get started.'}
      pagination={{ page, pageSize: 20, total, onPage: goToPage }} />
    {creating && <OrganisationCreateDialog api={api} onCreated={resource.reload} onClose={() => { setCreating(false); if (new URLSearchParams(location.search).get('view') === 'new-organisation') { const params = new URLSearchParams(location.search); params.set('view', 'organisations'); window.history.replaceState({}, '', `?${params}`); } }} />}
  </div>;
}
