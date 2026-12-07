import { useId, useState } from 'react';
import { KeyRound, Plus, ShieldCheck } from 'lucide-react';
import { StaffAccessDialog } from './staff-access.jsx';
import { roleLabel } from './layouts.jsx';
import { Button, CellMeta, DataTable, FilterBar, InlineNotice as Notice, PasswordField, StatusBadge, TextField as Field } from './components/ui/ohc';
import { SettingsPage } from './settings-page.jsx';
import { CredentialHandoff } from './credential-handoff.jsx';
import { goToPage, pageFromUrl, useResource } from './hooks.js';
import { FormDialog } from './components/ui/form-dialog.jsx';

function CreateStaff({ api, busy, setBusy, onSaved, onCancel, pharmacyEnabled, approvalEnabled }) {
  const formId = useId();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  return <FormDialog title="New Staff (Employee)" description="Create an Employee login for your organisation." busy={busy} finished={!!saved} onClose={saved ? () => onSaved(...saved) : onCancel} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" form={formId} disabled={busy} busy={busy}>{busy ? 'Creating…' : 'Create Staff'}</Button></>}>
    <form id={formId} onSubmit={async event => {
      event.preventDefault(); if (busy || saved) return;
      const form = new FormData(event.currentTarget);
      const payload = { username: form.get('username'), password: form.get('password'), ...(form.get('procurement_enabled') ? { procurement_enabled: true } : {}), ...(form.get('procurement_approver') ? { procurement_approver: true } : {}) };
      setError(''); setBusy(true);
      try { const user = await api.post('/staff', payload); setSaved(['Staff created successfully.', user.username, payload.password]); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}><div className="form-grid"><Field label="Username" name="username" autoComplete="off" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}" autoCapitalize="none" spellCheck="false" hint="Letters, numbers, dots, hyphens or underscores. Must be unique." autoFocus data-autofocus disabled={busy} /><PasswordField label="Password" name="password" autoComplete="new-password" required minLength={12} maxLength={256} hint="At least 12 characters. This is a temporary password." disabled={busy} /></div>
      {approvalEnabled && <label className="checkbox-label"><input type="checkbox" name="procurement_approver" disabled={busy} />Project Manager — approve procurement IOC</label>}
      {pharmacyEnabled && <label className="checkbox-label"><input type="checkbox" name="procurement_enabled" disabled={busy} />Designate for routine procurement</label>}<Notice>{error}</Notice></form>
  </FormDialog>;
}

function ResetStaff({ user, api, busy, setBusy, onSaved, onCancel }) {
  const formId = useId();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  return <FormDialog title={`Reset password for ${user.username}`} description="Set a new temporary password for this account." busy={busy} finished={!!saved} onClose={saved ? () => onSaved(...saved) : onCancel} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" form={formId} disabled={busy} busy={busy}>{busy ? 'Resetting…' : 'Confirm Reset'}</Button></>}>
    <p className="section-note">All of this account’s sessions will end. The user must change the new temporary password at next sign-in.{!user.active && ' This account is inactive; resetting the password will not activate it.'}</p>
    <form id={formId} onSubmit={async event => {
      event.preventDefault(); if (busy || saved) return;
      if (!window.confirm(`Reset the password for ${user.username}? All their sessions will end.`)) return;
      const password = new FormData(event.currentTarget).get('password');
      setError(''); setBusy(true);
      try { await api.post(`/users/${user.id}/reset-password`, { password }); setSaved(['Password reset successfully.', user.username, password]); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}><PasswordField label="New password" name="password" autoComplete="new-password" required minLength={12} maxLength={256} hint="At least 12 characters. Share it privately after resetting." autoFocus data-autofocus disabled={busy} /><Notice>{error}</Notice></form>
  </FormDialog>;
}

export function StaffPage({ api, session }) {
  const page = pageFromUrl();
  const search = new URLSearchParams(location.search).get('search') || '';
  const resource = useResource(api, `/users?page=${page}&search=${encodeURIComponent(search)}`);
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState(null);
  const [accessTarget, setAccessTarget] = useState(null);
  const [handoff, setHandoff] = useState(null);
  const [message, setMessage] = useState('');
  const [accessError, setAccessError] = useState('');
  const [busy, setBusy] = useState(false);
  const saved = (text, username, password) => {
    setAdding(false); setTarget(null); setMessage(text); setHandoff({ username, password }); resource.reload();
  };
  const updateAccess = async (user, field, enabled) => {
    setBusy(true); setMessage(''); setAccessError('');
    try { await api.patch(`/users/${user.id}`, { [field]: enabled }); setMessage(`${field === 'procurement_approver' ? 'Project Manager' : 'Procurement'} access updated. This user must sign in again.`); resource.reload(); }
    catch (failure) { setAccessError(failure.message); } finally { setBusy(false); }
  };
  const columns = [
    { id: 'person', header: 'Staff member', className: 'settings-person-column', cell: user => <><strong>{user.name || user.username}</strong>{user.id === session.user.id && <span className="inline-note">You</span>}{user.name && user.name !== user.username && <CellMeta>{user.username}</CellMeta>}</> },
    { id: 'role', header: 'Role', cell: user => roleLabel(user.role) },
    { id: 'profile', header: 'Access profile', cell: user => ({ ohc_admin: 'OHC Administrator', doctor: 'Doctor', registration: 'Registration / Clinical Staff', dispenser: 'Dispenser / Storekeeper', procurement: 'Procurement Staff', project_manager: 'Project Manager', pharmacy_admin: 'Pharmacy Administrator', pharmacy_staff: 'Pharmacy Staff' })[user.access_profile] || (user.access_configured ? 'Custom access' : 'Current access') },
    { id: 'access', header: 'Permissions', cell: user => <Button variant="secondary" disabled={busy} aria-label={`Manage access for ${user.username}`} onClick={() => { setAccessTarget(user); setHandoff(null); }}><ShieldCheck size={16} />Manage access</Button> },
    { id: 'status', header: 'Status', cell: user => <><StatusBadge tone={user.active ? 'success' : 'neutral'}>{user.active ? 'Active' : 'Inactive'}</StatusBadge>{user.must_change_password && <CellMeta>Password change required</CellMeta>}</> },
    ...(session.organisation?.pharmacy_mode ? [{ id: 'procurement', header: 'Procurement', cell: user => user.role === 'EMPLOYEE' && !user.access_configured ? <label className="checkbox-label"><input type="checkbox" aria-label={`Procurement access for ${user.username}`} checked={!!user.procurement_enabled} disabled={busy} onChange={event => updateAccess(user, 'procurement_enabled', event.target.checked)} />Designated</label> : <span className="settings-access-label">{user.access_configured ? 'Managed in profile' : user.role === 'ADMIN' ? 'Administrator access' : 'Reviews and recommends'}</span> }] : []),
    ...(session.organisation?.pharmacy_mode === 'internal' ? [{ id: 'approval', header: 'IOC approval', cell: user => user.role === 'DOCTOR' ? 'Doctor recommends' : user.access_configured ? user.procurement_approver ? 'Project Manager' : 'Not assigned' : <label className="checkbox-label"><input type="checkbox" aria-label={`Project Manager approval for ${user.username}`} checked={!!user.procurement_approver} disabled={busy || user.id === session.user.id} onChange={event => updateAccess(user, 'procurement_approver', event.target.checked)} />Project Manager</label> }] : []),
    { id: 'actions', header: 'Account', className: 'settings-row-action', cell: user => user.id === session.user.id ? <a className="text-link" href="?view=security">Change password</a> : <Button variant="secondary" disabled={busy} aria-label={`Reset password for ${user.username}`} onClick={() => { setTarget(user); setAdding(false); setHandoff(null); setMessage(''); }}><KeyRound size={16} />Reset password</Button> },
  ];
  const toolbar = <form method="get" className="settings-search-form"><input type="hidden" name="view" value="users" /><FilterBar density="compact" className="settings-search-filter"><Field label="Search staff" name="search" type="search" defaultValue={search} placeholder="Name or username" maxLength={120} /><Button type="submit" variant="secondary" disabled={busy}>Search</Button>{search && <a className="text-link" href="?view=users">Clear</a>}</FilterBar></form>;
  return <SettingsPage wide title="Staff & access" description="Staff logins, roles and procurement access for your organisation." actions={<Button disabled={busy} aria-expanded={adding} onClick={() => { setAdding(!adding); setTarget(null); setHandoff(null); setMessage(''); }}><Plus size={17} />Add Staff</Button>}>
    <Notice tone="success">{message}</Notice><Notice>{accessError}</Notice>
    {adding && <CreateStaff approvalEnabled={session.organisation?.pharmacy_mode === 'internal'} pharmacyEnabled={!!session.organisation?.pharmacy_mode} api={api} busy={busy} setBusy={setBusy} onSaved={saved} onCancel={() => setAdding(false)} />}
    {handoff && <CredentialHandoff {...handoff} onDismiss={() => setHandoff(null)} />}
    <DataTable title="Organisation accounts" caption="Organisation staff accounts" columns={columns} rows={resource.data?.items || []} rowKey={user => user.id} toolbar={toolbar} meta={resource.data ? `${resource.data.total} account${resource.data.total === 1 ? '' : 's'}` : undefined} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle={search ? 'No matching accounts' : 'No staff accounts'} emptyDescription={search ? 'Try a different username or name.' : 'Use Add Staff to create an Employee login.'} pagination={{ page, pageSize: 20, total: resource.data?.total || 0, onPage: goToPage }} />
    <p className="settings-directory-note">Choose Manage access to apply a profile or customise permissions. Existing accounts keep Current access until you save. Doctors are added in the Doctors section.</p>
    {accessTarget && <StaffAccessDialog api={api} user={accessTarget} session={session} onClose={() => setAccessTarget(null)} onSaved={text => { setAccessTarget(null); setMessage(text); resource.reload(); }} />}
    {target && <ResetStaff key={target.id} user={target} api={api} busy={busy} setBusy={setBusy} onSaved={saved} onCancel={() => setTarget(null)} />}
  </SettingsPage>;
}
