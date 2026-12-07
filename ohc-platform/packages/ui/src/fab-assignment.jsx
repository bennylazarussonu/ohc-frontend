import { useState } from 'react';
import { useResource } from './hooks.js';
import { Button, Field, Notice } from './components.jsx';

export function FABAssignment({ api, zone, onSaved, onBusyChange }) {
  const people = useResource(api, '/fab/custodians');
  const [person, setPerson] = useState(zone.custodian?.id || '');
  const [phone, setPhone] = useState(zone.holder_phone || '');
  const [note, setNote] = useState('');
  const [attempt, setAttempt] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form onSubmit={async event => {
    event.preventDefault(); if (busy) return;
    setBusy(true); onBusyChange?.(true); setError('');
    try {
      const payload = attempt || {request_key: crypto.randomUUID(), zone_version: zone.version, custodian_id: person || null, holder_phone: person ? phone : '', note};
      setAttempt(payload);
      await api.post(`/fab/zones/${zone.id}/assignment`, payload);
      onSaved();
    } catch (failure) { setError(failure.message); if(failure.status && failure.status<500)setAttempt(null); } finally { setBusy(false); onBusyChange?.(false); }
  }}><p className="section-note">Current holder: {zone.holder_name || zone.custodian?.name || 'Unassigned'}{zone.holder_phone ? ` · ${zone.holder_phone}` : ''}</p><Field label="Box custodian" value={person} disabled={busy || people.loading || !!attempt} onChange={event => {const id=event.target.value;setPerson(id);setPhone(id===zone.custodian?.id ? zone.holder_phone || '' : people.data?.items.find(user=>user.id===id)?.phone || '');}}>
    <option value="">Unassigned</option>
    {(people.data?.items || []).map(user => <option key={user.id} value={user.id}>{user.name} · {user.username}</option>)}
  </Field>{person && <><Field label="New holder" readOnly value={people.data?.items.find(user=>user.id===person)?.name || zone.custodian?.name || ''} /><Field label="Holder phone" type="tel" required maxLength={30} value={phone} disabled={busy || !!attempt} onChange={event=>setPhone(event.target.value)} /></>}
    <Field label="Handover note (optional)" multiline rows={2} maxLength={1000} value={note} disabled={busy || !!attempt} onChange={event=>setNote(event.target.value)} />
    <p className="section-note">Saving updates the holder and phone together with access. Previous contact details are retained in Handover history.{!person && ' Unassigning clears the current holder and phone.'}</p>
    <Notice>{error || people.error}</Notice><Button type="submit" disabled={busy || people.loading || !!people.error} busy={busy}>{attempt && error ? 'Confirm handover save' : 'Save custodian'}</Button>
  </form>;
}
