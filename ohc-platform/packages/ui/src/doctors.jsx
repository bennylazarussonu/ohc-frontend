import { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, CellMeta, DataTable, InlineNotice as Notice, StatusBadge, TextField as Field } from './components/ui/ohc';
import { SettingsPage } from './settings-page.jsx';
import { CredentialHandoff } from './credential-handoff.jsx';
import { goToPage, pageFromUrl, useResource } from './hooks.js';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { DoctorSelfProfile } from './doctor-self-profile.jsx';

function AddDoctor({ api, onSaved, onStarting, onClose }) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null);
  return <FormDialog title="Add new doctor" description="Create a doctor record and its linked login." busy={busy} finished={!!saved} onClose={saved ? () => onSaved(saved) : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" form={formId} busy={busy} disabled={busy}>{busy ? 'Saving…' : 'Add Doctor'}</Button></>}>
    <form id={formId} onSubmit={async event => {
      event.preventDefault(); if (busy || saved) return;
      const form = event.currentTarget;
      const values = new FormData(form);
      const payload = Object.fromEntries(['name', 'qualification', 'designation', 'regn_no'].map(key => [key, values.get(key)]));
      setBusy(true); setError(''); onStarting();
      try { const result = await api.post('/doctors', payload); form.reset(); setSaved(result); }
      catch (e) { setError(e.message); } finally { setBusy(false); }
    }}><div className="form-grid">
      <Field label="Doctor Name" name="name" required maxLength={120} autoComplete="off" disabled={busy} autoFocus data-autofocus />
      <Field label="Qualification" name="qualification" maxLength={200} autoComplete="off" disabled={busy} />
      <Field label="Designation" name="designation" maxLength={200} autoComplete="off" disabled={busy} />
      <Field label="Registration No" name="regn_no" required maxLength={100} autoComplete="off" disabled={busy} />
    </div><Notice>{error}</Notice><p className="section-note">A Doctor login and a unique temporary password will be created. Share the credentials privately; the doctor must change the password at first sign-in.</p>
    </form>
  </FormDialog>;
}

export function DoctorsPage({ api, session }) {
  const page = pageFromUrl();
  const resource = useResource(api, `/doctors?page=${page}`);
  const [handoff, setHandoff] = useState(null);
  const [message, setMessage] = useState('');
  const [created, setCreated] = useState(null);
  const [adding, setAdding] = useState(false);
  const pinned = created && resource.data && !resource.data.items.some(doctor => doctor.id === created.id) ? created : null;
  const rows = pinned ? [pinned, ...resource.data.items] : resource.data?.items || [];
  const columns = [
    { id: 'name', header: 'Doctor', className: 'settings-person-column', cell: doctor => <><strong>{doctor.name}</strong><CellMeta>Doctor #{doctor.number}</CellMeta>{doctor === pinned && <CellMeta>Just added</CellMeta>}</> },
    { id: 'qualification', header: 'Qualification', cell: doctor => doctor.qualification || 'Not recorded' },
    { id: 'designation', header: 'Designation', cell: doctor => doctor.designation || 'Not recorded' },
    { id: 'registration', header: 'Registration number', cell: doctor => doctor.regn_no },
    { id: 'availability', header: 'Clinical selection', cell: doctor => <StatusBadge tone={doctor.available ? 'success' : 'neutral'}>{doctor.available ? 'Available' : 'Unavailable'}</StatusBadge> },
  ];
  return <SettingsPage wide title="Doctors" description="Doctor records, qualifications and clinical registration details." actions={session.permissions.includes('users:manage') && <Button onClick={() => { setAdding(true); setHandoff(null); setMessage(''); }}><Plus size={17} />Add Doctor</Button>}>
    {session.user?.role === 'ADMIN' && <DoctorSelfProfile api={api} user={session.user} onSaved={() => resource.reload()} />}
    {adding && session.permissions.includes('users:manage') && <AddDoctor api={api} onClose={() => setAdding(false)} onStarting={() => { setHandoff(null); setMessage(''); }} onSaved={result => {
      setAdding(false); setHandoff(result.credentials); setCreated(result.doctor); setMessage(`${result.doctor.name}: doctor and login created successfully.`); resource.reload();
    }} />}
    <Notice tone="success">{message}</Notice>
    {handoff && <CredentialHandoff {...handoff} onDismiss={() => setHandoff(null)} />}
    {pinned && <p className="section-note">The newly added doctor is pinned above this page of the directory.</p>}
    <DataTable title="Doctor directory" caption="Doctors" columns={columns} rows={rows} rowKey={doctor => doctor.id} meta={resource.data ? `${resource.data.total} doctor${resource.data.total === 1 ? '' : 's'}` : undefined} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle="No doctors added yet" emptyDescription={session.permissions.includes('users:manage') ? 'Use Add Doctor to create a record and login.' : 'Available doctors will appear here after an administrator adds them.'} pagination={{ page, pageSize: 20, total: resource.data?.total || 0, onPage: goToPage }} />
    <p className="settings-directory-note">A linked login is created when a doctor is added. Password resets are available in Staff &amp; access.</p>
  </SettingsPage>;
}
