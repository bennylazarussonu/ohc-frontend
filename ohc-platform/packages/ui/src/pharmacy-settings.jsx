import { useState } from 'react';
import { Button, Field, Notice, SurfacePanel } from './components.jsx';
import { useResource } from './hooks.js';

export function PharmacyTypeField({ defaultValue = '', required = false }) {
  return <Field label="Pharmacy type" name="pharmacy_mode" defaultValue={defaultValue || ''} required={required} hint="An OHC dispensary manages its own stock. A supplying pharmacy receives requests and sends quotations."><option value="">Choose pharmacy type</option><option value="internal">OHC dispensary</option><option value="commercial">Supplying pharmacy</option></Field>;
}

function PartnerNetwork({ org, api }) {
  const [search, setSearch] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const links = useResource(api, `/pharmacy/partners?organisation_id=${org.id}`);
  const candidates = useResource(api, `/pharmacy/candidates?organisation_id=${org.id}&search=${encodeURIComponent(search)}`);
  const internal = org.pharmacy_mode === 'internal';
  const save = async data => {
    if (busy) return; setBusy(true); setError('');
    try { await api.post('/pharmacy/partners', data); links.reload(); candidates.reload(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <><h3>Approved {internal ? 'supplying pharmacies' : 'OHC customers'}</h3><p className="section-note">A connection permits business requests and quotations. Accounts and clinical records remain with their own organisation.</p><Notice>{error || links.error || candidates.error}</Notice>
    {links.data?.items.map(link => <div className="pharmacy-partner-row" key={`${link.buyer_id}:${link.supplier_id}`}><div><strong>{internal ? link.supplier_name : link.buyer_name}</strong><span className="cell-subtitle">{link.active ? 'Connected' : 'Connection disabled'}</span></div><Button variant="secondary" disabled={busy} onClick={() => save({ buyer_id: link.buyer_id, supplier_id: link.supplier_id, active: !link.active })}>{link.active ? 'Disconnect' : 'Reconnect'}</Button></div>)}
    <Field label={internal ? 'Find supplying pharmacy' : 'Find OHC dispensary'} type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search organisation name" maxLength={120} />
    {candidates.data?.items.filter(candidate => !links.data?.items.some(link => link.active && (internal ? link.supplier_id : link.buyer_id) === candidate.id)).map(candidate => <div className="pharmacy-partner-row" key={candidate.id}><span>{candidate.name}</span><Button variant="secondary" disabled={busy} aria-label={`Connect ${candidate.name}`} onClick={() => save({ buyer_id: internal ? org.id : candidate.id, supplier_id: internal ? candidate.id : org.id, active: true })}>Connect</Button></div>)}
    {candidates.data?.items.length === 0 && <p className="section-note">No eligible organisations found. Configure an active {internal ? 'Commercial Pharmacy' : 'OHC with a dispensary'} first.</p>}
  </>;
}

export function PharmacyOrganisationSettings({ org, api, onSaved }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  if (!org.modules.includes('pharmacy')) return null;
  return <SurfacePanel title="Pharmacy setup"><form className="narrow-form" onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError('');
    try { await api.patch(`/organisations/${org.id}`, { pharmacy_mode: new FormData(event.currentTarget).get('pharmacy_mode') }); onSaved(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }}><PharmacyTypeField defaultValue={org.pharmacy_mode} required /><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save pharmacy type'}</Button></form><Notice>{error}</Notice>{org.pharmacy_mode && <PartnerNetwork key={`${org.id}:${org.pharmacy_mode}`} org={org} api={api} />}</SurfacePanel>;
}
