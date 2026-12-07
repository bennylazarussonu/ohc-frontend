import { useEffect, useState } from 'react';
import { Button, Field, Notice } from './components.jsx';
import { SettingsSection } from './settings-page.jsx';
import { useResource } from './hooks.js';

export function OrganisationNameSettings({ api, session }) {
  if (!api) return null;
  return <NameSettings key={session.organisation.id || session.organisation.slug} api={api} session={session} />;
}

function NameSettings({ api, session }) {
  const resource = useResource(api, '/organisation/branding');
  const { reload } = resource;
  const [draft, setDraft] = useState(undefined), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  const [draftVersion, setDraftVersion] = useState(null);
  const organisation = resource.data?.organisation;
  const savedName = organisation?.name || session.organisation.name;
  const value = draft ?? savedName;
  const changed = value.trim() !== savedName;
  useEffect(() => api.subscribeBrandingChanged?.(change => {
    if (change.organisation_id === session.organisation.id) reload();
  }), [api, session.organisation.id, reload]);
  return <SettingsSection title="Organisation name" description="Used in your workspace, organisation lists and newly generated reports.">
    {session.user.role === 'ADMIN' ? <form className="organisation-name-form" onSubmit={async event => {
      event.preventDefault();
      if (busy || resource.loading || !changed || !organisation || organisation.id !== session.organisation.id) return;
      setBusy(true); setError(''); setMessage('');
      const sessionVersion = api.sessionVersion;
      try {
        const result = await api.patch('/organisation/branding', { version: draftVersion ?? resource.data.version, name: value.trim() });
        if (api.sessionVersion !== sessionVersion || result.organisation.id !== session.organisation.id) return;
        setDraft(result.organisation.name); setDraftVersion(null); setConflict(false); resource.reload();
        api.notifyBrandingChanged?.({ organisation_id: result.organisation.id, organisation: result.organisation });
        setMessage('Organisation name saved. Your workspace and new reports use this name.');
      } catch (failure) { setError(failure.message); setConflict(failure.status === 409); }
      finally { setBusy(false); }
    }}>
      <Field label="Organisation name" name="organisation_name" value={value} onChange={event => { setDraftVersion(old => old ?? resource.data.version); setDraft(event.target.value); setMessage(''); }} required maxLength={120} disabled={busy || resource.loading || !!resource.error} autoComplete="organization" />
      <div className="letterhead-actions"><Button type="submit" disabled={busy || resource.loading || !!resource.error || !changed || !value.trim()} busy={busy}>Save organisation name</Button>{changed && <Button variant="ghost" disabled={busy} onClick={() => { setDraft(undefined); setDraftVersion(null); setError(''); setConflict(false); }}>Cancel name change</Button>}</div>
      {conflict && <><p className="section-note">Your entered name is kept. Reload the saved details, review the latest name, then save if appropriate.</p><Button variant="secondary" onClick={() => { resource.reload(); setDraftVersion(null); setError(''); setConflict(false); }}>Reload organisation details</Button></>}
      {changed && <p className="section-note">Currently saved: {savedName}</p>}
    </form> : <><p>{savedName}</p><p className="section-note">Your Organisation Administrator can edit this name.</p></>}
    <Notice>{error || resource.error}</Notice>{resource.error && <Button variant="secondary" onClick={resource.reload}>Reload organisation details</Button>}
    {message && <p className="letterhead-status" role="status">{message}</p>}
  </SettingsSection>;
}
