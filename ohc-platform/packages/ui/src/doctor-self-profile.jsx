import { useEffect, useId, useState } from 'react';
import { Button, TextField as Field, InlineNotice, LoadingState } from './components/ui/ohc';
import { FormDialog } from './components/ui/form-dialog.jsx';
import './opd-compact-flow.css';

export function DoctorSelfProfile({ api, user, onSaved }) {
  const [state, setState] = useState({ loading: true });
  const [editing, setEditing] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api.request('/doctors/me').then(profile => { if (active) setState({ profile }); })
      .catch(error => { if (active) setState(error.status === 404 ? { profile: null } : { error: error.message }); });
    return () => { active = false; };
  }, [api, retry]);
  return <section className="doctor-self-profile" aria-label="My clinical profile"><div><h2>My clinical profile</h2><p>{state.profile ? `${state.profile.name} · ${state.profile.qualification} · ${state.profile.regn_no}` : 'Save your qualification and registration to use your own name as treating doctor with this login.'}</p></div>
    {state.loading ? <LoadingState /> : state.error ? <><InlineNotice>{state.error}</InlineNotice><Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Retry my clinical profile</Button></> : <Button variant="secondary" onClick={() => setEditing(true)}>{state.profile ? 'Edit my clinical profile' : 'Add my clinical profile'}</Button>}
    {editing && <SelfProfileForm api={api} profile={state.profile} user={user} onClose={() => { setEditing(false); setState(previous => ({ ...previous, loading: true })); setRetry(value => value + 1); }} onSaved={profile => { setState({ profile }); setEditing(false); window.dispatchEvent(new CustomEvent('ohc:doctor-profile-changed', { detail: { userId: user.id } })); onSaved(); }} />}
  </section>;
}

function SelfProfileForm({ api, profile, user, onClose, onSaved }) {
  const id = useId(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <FormDialog title="My clinical profile" description="These credentials identify you on new consultations. Your login and password stay the same." busy={busy} onClose={onClose}
    footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" form={id} busy={busy} disabled={busy}>Save clinical profile</Button></>}>
    <form id={id} onSubmit={async event => {
      event.preventDefault(); if (busy) return;
      const data = new FormData(event.currentTarget);
      const payload = { version: profile?.version || 0, ...Object.fromEntries(['name', 'qualification', 'designation', 'regn_no'].map(key => [key, data.get(key)])) };
      setBusy(true); setError('');
      try { onSaved(await api.request('/doctors/me', { method: 'PUT', body: JSON.stringify(payload) })); }
      catch (failure) { setError(failure.message); } finally { setBusy(false); }
    }}><fieldset className="form-grid" disabled={busy}>
      <Field label="Clinical name" name="name" required maxLength={120} defaultValue={profile?.name || user.name} data-autofocus />
      <Field label="Qualification" name="qualification" required maxLength={200} defaultValue={profile?.qualification || ''} />
      <Field label="Designation" name="designation" maxLength={200} defaultValue={profile?.designation || ''} />
      <Field label="Registration No" name="regn_no" required maxLength={100} defaultValue={profile?.regn_no || ''} />
    </fieldset><InlineNotice>{error}</InlineNotice></form>
  </FormDialog>;
}
