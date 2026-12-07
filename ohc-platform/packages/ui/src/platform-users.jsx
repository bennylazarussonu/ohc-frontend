import { useId, useState } from 'react';
import { KeyRound, Plus, Search, Settings } from 'lucide-react';
import { Button, Field, Notice, PageTitle, roleLabel } from './components.jsx';
import { DataTable } from './components/ui/animate-table-motion';
import { useResource, goToPage, pageFromUrl } from './hooks.js';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { CredentialHandoff } from './credential-handoff.jsx';
import { directoryBackLink, directoryReturnSuffix } from './organisation-navigation.js';

function CreateAccount({ org, api, onClose, onSaved }) {
  const formId = useId();
  const [role, setRole] = useState('EMPLOYEE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  const doctor = role === 'DOCTOR';
  return <FormDialog title={`Add user — ${org.name}`} description="Create a login for this organisation." busy={busy} finished={!!saved} onClose={saved ? () => onSaved(...saved) : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" form={formId} busy={busy} disabled={busy}>{doctor ? 'Create Doctor' : 'Create user'}</Button></>}>
    <form id={formId} onSubmit={async event => {
      event.preventDefault(); if (busy || saved) return;
      const form = new FormData(event.currentTarget);
      const data = Object.fromEntries(form);
      setBusy(true); setError('');
      try {
        if (doctor) {
          const result = await api.post(`/organisations/${org.id}/doctors`, { name: data.name, qualification: data.qualification, designation: data.designation, regn_no: data.regn_no });
          setSaved(['Doctor and linked login created.', result.credentials]);
        } else {
          const result = await api.post(`/organisations/${org.id}/users`, { name: data.name, username: data.username, password: data.password, role, ...(data.procurement_enabled ? { procurement_enabled: true } : {}), ...(data.procurement_approver ? { procurement_approver: true } : {}) });
          setSaved(['User created.', { username: result.username, password: data.password }]);
        }
      } catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>
      <div className="form-grid">
        <Field label="Role" value={role} onChange={event => setRole(event.target.value)} disabled={busy}><option value="EMPLOYEE">Employee</option><option value="ADMIN">Administrator</option><option value="DOCTOR">Doctor</option></Field>
        <Field label="Name" name="name" required maxLength={120} autoComplete="off" disabled={busy} />
        {doctor ? <><Field label="Qualification" name="qualification" maxLength={200} disabled={busy} /><Field label="Designation" name="designation" maxLength={200} disabled={busy} /><Field label="Registration number" name="regn_no" required maxLength={100} disabled={busy} /></> : <><Field label="Username" name="username" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}" autoComplete="off" disabled={busy} /><Field label="Temporary password" name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password" disabled={busy} hint="At least 12 characters. The user must change it at first sign-in." /></>}
      </div>
      {!doctor && org.pharmacy_mode === 'internal' && <label className="checkbox-label"><input type="checkbox" name="procurement_approver" disabled={busy} />Project Manager — approve procurement IOC</label>}
      {doctor && <p className="section-note">Creates a clinical Doctor record and a linked login. A unique username and temporary password will be shown once.</p>}
      {role === 'EMPLOYEE' && <label className="checkbox-label"><input type="checkbox" name="procurement_enabled" disabled={busy} />Designate for routine procurement</label>}
      <Notice>{error}</Notice>
    </form>
  </FormDialog>;
}

function AccountEditor({ org, user, reset, api, onClose, onSaved }) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  const [role, setRole] = useState(user.role);
  return <FormDialog title={`${reset ? 'Reset password' : 'Manage account'} — ${user.username}`} description={`${org.name} · ${user.name}`} busy={busy} finished={!!saved} onClose={saved ? () => onSaved(...saved) : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" form={formId} busy={busy} disabled={busy}>{reset ? 'Reset password' : 'Save account'}</Button></>}>
    <p>{org.name} · {user.name}</p><p className="section-note">{reset ? 'Resetting revokes all existing sessions. Share the new temporary password privately; this user must change it before continuing.' : 'Saving a role or status change signs this user out. Deactivating blocks sign-in. The organisation must retain an active Administrator.'}</p>
    <form id={formId} onSubmit={async event => {
      event.preventDefault(); if (busy || saved) return;
      const data = Object.fromEntries(new FormData(event.currentTarget));
      setBusy(true); setError('');
      try {
        const path = `/organisations/${org.id}/users/${user.id}`;
        if (reset) {
          await api.post(`${path}/reset-password`, { password: data.password });
          setSaved(['Password reset. Existing sessions were revoked.', { username: user.username, password: data.password }]);
        } else {
          const changes = {};
          if (data.role !== user.role) changes.role = data.role;
          if ((data.active === 'active') !== user.active) changes.active = data.active === 'active';
          if (data.role === 'EMPLOYEE' && (data.procurement_enabled === 'on') !== !!user.procurement_enabled) changes.procurement_enabled = data.procurement_enabled === 'on';
          if (['ADMIN', 'EMPLOYEE'].includes(data.role) && (data.procurement_approver === 'on') !== !!user.procurement_approver) changes.procurement_approver = data.procurement_approver === 'on';
          if (!Object.keys(changes).length) { onClose(); return; }
          await api.patch(path, changes);
          setSaved(['Account updated. Existing sessions were revoked.']);
        }
      } catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>
      {reset ? <Field label="New temporary password" name="password" type="password" required minLength={12} maxLength={256} autoComplete="new-password" disabled={busy} /> : <div className="form-grid"><Field label="Role" name="role" value={role} onChange={event => setRole(event.target.value)} disabled={busy}><option value="ADMIN">Administrator</option><option value="EMPLOYEE">Employee</option>{(user.has_doctor_record || user.role === 'DOCTOR') && <option value="DOCTOR">Doctor</option>}</Field><Field label="Account status" name="active" defaultValue={user.active ? 'active' : 'inactive'} disabled={busy}><option value="active">Active</option><option value="inactive">Inactive</option></Field></div>}
      {!reset && role !== "DOCTOR" && org.pharmacy_mode === 'internal' && <label className="checkbox-label"><input type="checkbox" name="procurement_approver" defaultChecked={!!user.procurement_approver} disabled={busy} />Project Manager — approve procurement IOC</label>}
      {!reset && role === "EMPLOYEE" && <label className="checkbox-label"><input type="checkbox" name="procurement_enabled" defaultChecked={user.role === "EMPLOYEE" && user.procurement_enabled} disabled={busy} />Designate for routine procurement</label>}<Notice>{error}</Notice>
    </form>
  </FormDialog>;
}

export function OrganisationUsers({ org, api }) {
  const page = pageFromUrl();
  const search = new URLSearchParams(location.search).get('search') || '';
  const returnSuffix = directoryReturnSuffix(location.search);
  const resource = useResource(api, `/organisations/${org.id}/users?page=${page}&search=${encodeURIComponent(search)}`);
  const [editor, setEditor] = useState(null);
  const [handoff, setHandoff] = useState(null);
  const [message, setMessage] = useState('');
  const saved = (text, credentials = null) => { setEditor(null); setHandoff(credentials); setMessage(text); resource.reload(); };
  const open = value => { setHandoff(null); setMessage(''); setEditor(value); };
  const columns = [
    { id: 'person', header: 'User', cell: user => <><strong>{user.name}</strong><span className="cell-subtitle">{user.username}</span></> },
    { id: 'role', header: 'Role', cell: user => roleLabel(user.role) },
    { id: 'status', header: 'Status', cell: user => <><span className={`status ${user.active ? 'status-active' : ''}`}>{user.active ? 'Active' : 'Inactive'}</span>{user.must_change_password && <span className="cell-subtitle">Password change required</span>}</> },
    { id: 'actions', header: 'Action', cell: user => <div className="form-actions"><Button variant="secondary" aria-label={`Manage ${user.username}`} onClick={() => open({ user })}><Settings size={16} />Manage</Button><Button variant="secondary" aria-label={`Reset password for ${user.username}`} onClick={() => open({ user, reset: true })}><KeyRound size={16} />Reset password</Button></div> },
  ];
  return <><PageTitle title={org.name} description="Users and access for this organisation." action={<Button onClick={() => open({ create: true })}><Plus size={17} />Add user</Button>} />
    {!org.active && <Notice>This organisation is suspended. You can manage its accounts here; its users cannot sign in until the organisation is reactivated.</Notice>}
    <Notice success>{message}</Notice>
    {handoff && <CredentialHandoff {...handoff} loginUrl={org.organisation_login_url} onDismiss={() => setHandoff(null)} />}
    <DataTable title="Organisation users" caption="Organisation users" columns={columns} rows={resource.data?.items || []} rowKey={user => user.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle={search ? 'No matching users' : 'No users found'}
      toolbar={<form method="get" className="search-form"><input type="hidden" name="view" value="organisation" /><input type="hidden" name="id" value={org.id} /><input type="hidden" name="section" value="users" />{returnSuffix && <input type="hidden" name="return_to" value={directoryBackLink(location.search)} />}<label className="search-field"><Search size={17} aria-hidden="true" /><span className="sr-only">Search users</span><input name="search" type="search" defaultValue={search} maxLength={120} placeholder="Search by name or username" /></label><Button type="submit" variant="secondary">Search</Button>{search && <a href={`?view=organisation&id=${org.id}&section=users${returnSuffix}`}>Clear</a>}</form>}
      pagination={{ page, pageSize: 20, total: resource.data?.total || 0, onPage: goToPage }} />
    {editor?.create && <CreateAccount org={org} api={api} onClose={() => setEditor(null)} onSaved={saved} />}
    {editor?.user && <AccountEditor org={org} api={api} {...editor} onClose={() => setEditor(null)} onSaved={saved} />}
  </>;
}
