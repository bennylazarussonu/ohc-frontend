import { useEffect, useId, useRef, useState } from 'react';
import { Check, ArrowUpRight } from 'lucide-react';
import { Button, Field, moduleNames, Notice } from './components.jsx';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { CredentialHandoff } from './credential-handoff.jsx';
import { PharmacyTypeField } from './pharmacy-settings.jsx';

export function OrganisationCreateDialog({ api, onClose, onCreated }) {
  const formId = useId();
  const resultRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);
  const [handoff, setHandoff] = useState(null);
  const [pharmacyEnabled, setPharmacyEnabled] = useState(false);
  useEffect(() => { if (created) resultRef.current?.focus(); }, [created]);
  const footer = close => created ? <><Button variant="secondary" onClick={close}>Done</Button><a className="button button-secondary" href={`?view=organisation&id=${created.id}&section=users`}>Manage users</a><a className="button button-primary" href={`?view=organisation&id=${created.id}`}>View organisation<ArrowUpRight size={16} /></a></> : <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" form={formId} busy={busy} disabled={busy}>{busy ? 'Creating…' : 'Create organisation'}</Button></>;
  return <FormDialog title={created ? 'Organisation created' : 'Create organisation'} description={created ? 'The workspace and its first administrator are ready.' : 'Create a workspace and its first administrator.'} busy={busy} onClose={onClose} footer={footer}>
    {created ? <><div className="organisation-created-summary" ref={resultRef} tabIndex={-1}><span className="organisation-created-icon"><Check size={22} aria-hidden="true" /></span><div><h3>{created.name}</h3><p>{created.slug}</p></div></div><p className="section-note">The administrator must change their temporary password at first sign-in.</p>{handoff && <CredentialHandoff {...handoff} loginUrl={created.organisation_login_url} onDismiss={() => setHandoff(null)} />}</> : <form id={formId} onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      const payload = Object.fromEntries(data);
      payload.modules = data.getAll('modules');
      if (!payload.pharmacy_mode) delete payload.pharmacy_mode;
      setBusy(true); setError('');
      try {
        const result = await api.post('/organisations', payload);
        form.reset();
        setHandoff({ username: payload.admin_username.trim().toLowerCase(), password: payload.admin_password });
        setCreated(result); onCreated?.(result);
      } catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>
      <fieldset className="form-dialog-fields" disabled={busy}>
        <section className="form-dialog-section"><h3>Organisation details</h3><Field label="Organisation name" name="name" autoComplete="organization" required maxLength={120} autoFocus hint="An organisation identifier is assigned automatically." /></section>
        <section className="form-dialog-section"><h3>Services</h3><p>Enable the areas this organisation needs. You can change these later.</p><fieldset className="module-options organisation-create-modules"><legend className="sr-only">Available services</legend>{Object.entries(moduleNames).map(([id, name]) => <label key={id}><input type="checkbox" name="modules" value={id} onChange={event => { if (id === "pharmacy") setPharmacyEnabled(event.target.checked); }} /><span>{name}</span></label>)}</fieldset>{pharmacyEnabled && <PharmacyTypeField required />}</section>
        <section className="form-dialog-section"><h3>First administrator</h3><div className="form-grid"><Field label="Administrator name" name="admin_name" autoComplete="name" required maxLength={120} /><Field label="Administrator username" name="admin_username" autoComplete="off" required minLength={3} maxLength={64} pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,63}" /><Field label="Administrator password" name="admin_password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required hint="At least 12 characters. Share the temporary password privately." /></div></section>
      </fieldset><Notice>{error}</Notice>
    </form>}
  </FormDialog>;
}
