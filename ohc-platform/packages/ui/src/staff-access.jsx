import { useMemo, useState } from 'react';
import { ArrowLeft, Check, ShieldCheck } from 'lucide-react';
import { Button, Field, Loading, Notice } from './components.jsx';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { useResource } from './hooks.js';
import './staff-access.css';

export function accessChoices(data, profile, overrides) {
  let rights = new Set(data.profiles.find(item => item.id === profile)?.permissions || []);
  for (const [key, enabled] of Object.entries(overrides)) enabled ? rights.add(key) : rights.delete(key);
  const entries = data.groups.flatMap(group => group.permissions);
  let changed = true;
  while (changed) {
    const before = rights.size;
    rights = new Set([...rights].filter(key => !entries.find(item => item.id === key)?.requires.some(parent => !rights.has(parent))));
    changed = rights.size !== before;
  }
  return rights;
}

function AccessForm({ api, data, self, onClose, onSaved, onReload }) {
  const [profile, setProfile] = useState(data.profile_id);
  const [overrides, setOverrides] = useState(data.overrides);
  const [review, setReview] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const entries = useMemo(() => data.groups.flatMap(group => group.permissions), [data]);
  const rights = accessChoices(data, profile, overrides);
  const original = new Set(data.effective_permissions);
  const changes = entries.filter(item => rights.has(item.id) !== original.has(item.id));
  const dirty = profile !== data.profile_id || JSON.stringify(overrides) !== JSON.stringify(data.overrides);
  const title = `Manage access — ${data.user.name || data.user.username}`;
  const toggle = (item, enabled) => {
    const next = { ...overrides, [item.id]: enabled };
    const visit = key => {
      if (enabled) for (const parent of entries.find(entry => entry.id === key)?.requires || []) {
        if (next[parent] !== true) { next[parent] = true; visit(parent); }
      }
      else for (const child of entries.filter(entry => entry.requires.includes(key))) {
        if (next[child.id] !== false) { next[child.id] = false; visit(child.id); }
      }
    };
    visit(item.id); setOverrides(next); setError('');
  };
  const reload = () => { if (!dirty || window.confirm('Discard these unsaved access changes and load the latest settings?')) onReload(); };
  return <FormDialog title={title} description={`${data.user.username} · ${data.user.role === 'ADMIN' ? 'Administrator' : data.user.role === 'DOCTOR' ? 'Doctor' : 'Staff'}`} className="staff-access-dialog" busy={busy} onClose={onClose} beforeClose={() => !dirty || window.confirm('Discard these unsaved access changes?')} footer={close => <>
    {review && <Button variant="secondary" disabled={busy} onClick={() => setReview(false)}><ArrowLeft size={16} />Back to permissions</Button>}
    <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
    {review ? <Button disabled={busy || self} busy={busy} onClick={async () => {
      if (busy || self) return; setBusy(true); setError('');
      try { await api.patch(`/users/${data.user.id}`, { access_version: data.version, access_profile: profile, access_overrides: overrides }); onSaved('Access updated. This person must sign in again.'); }
      catch (failure) { setError(failure.message); } finally { setBusy(false); }
    }}><Check size={16} />Save access</Button> : <Button disabled={!dirty || busy || self} onClick={() => setReview(true)}>Review changes</Button>}
  </>}>
    <div className="access-person-note"><ShieldCheck size={19} aria-hidden="true" /><span>{self ? 'Another Administrator must change your access. You can review it here.' : 'Changes apply only to this person in this organisation. Their current access stays in place until you save.'}</span></div>
    <Notice>{error}</Notice>{error && <Button variant="secondary" disabled={busy} onClick={reload}>Reload latest access</Button>}
    {review ? <section aria-label="Review access changes" className="access-review">
      <h3>{data.profiles.find(item => item.id === profile)?.label}</h3>
      <p>{changes.length} permission change{changes.length === 1 ? '' : 's'}. Existing records and passwords stay unchanged. Active sessions for this person will end.</p>
      {changes.length ? <ul>{changes.map(item => <li key={item.id}><span>{item.label}</span><strong>{rights.has(item.id) ? 'Enable' : 'Disable'}</strong></li>)}</ul> : <p>The profile changes; the effective permissions stay the same.</p>}
    </section> : <>
      <Field label="Role profile" value={profile} disabled={busy || self} onChange={event => { setProfile(event.target.value); setOverrides({}); setError(''); }}>
        {data.profiles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Field>
      <p className="section-note">{data.profiles.find(item => item.id === profile)?.description} You can customise the permissions below.</p>
      <div className="access-groups">{data.groups.map(group => <details key={group.id} className="access-group">
        <summary><span>{group.label}</span><small>{group.permissions.filter(item => rights.has(item.id)).length} of {group.permissions.length} enabled</small></summary>
        <div className="access-toggle-grid">{group.permissions.map(item => <label key={item.id} className="access-toggle">
          <input type="checkbox" role="switch" aria-label={item.label} checked={rights.has(item.id)} disabled={busy || self || !item.eligible} onChange={event => toggle(item, event.target.checked)} />
          <span><strong>{item.label}</strong>{item.description && <small>{item.description}</small>}{item.requires.length > 0 && <small>Includes access to: {item.requires.map(id => entries.find(entry => entry.id === id)?.label || id).join(', ')}.</small>}</span>
        </label>)}</div>
      </details>)}</div>
    </>}
  </FormDialog>;
}

export function StaffAccessDialog({ api, user, session, onClose, onSaved }) {
  const resource = useResource(api, `/users/${user.id}/access`);
  const [generation, setGeneration] = useState(0);
  if (resource.loading || resource.error) return <FormDialog title="Manage access" onClose={onClose} footer={close => <Button variant="secondary" onClick={close}>Close</Button>}>
    {resource.loading ? <Loading /> : <><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Try access again</Button></>}
  </FormDialog>;
  return <AccessForm key={`${user.id}:${resource.data.version}:${generation}`} api={api} data={resource.data} self={user.id === session.user.id} onClose={onClose} onSaved={onSaved} onReload={() => { setGeneration(value => value + 1); resource.reload(); }} />;
}
