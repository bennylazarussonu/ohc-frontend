import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Button, Notice } from './components.jsx';
import { SettingsSection } from './settings-page.jsx';
import './organisation-letterhead.css';

export const letterheadPath = '/organisation/letterhead';

export function useLetterhead(api, organisationKey = '') {
  const sessionVersion = api?.sessionVersion;
  const [state, setState] = useState({ api, organisationKey, sessionVersion, revision: 0, loading: !!api, value: null, error: '' });
  const [revision, setRevision] = useState(0);
  useEffect(() => api?.subscribeBrandingChanged?.(change => {
    if (change.organisation_id !== organisationKey) return;
    setState(old => ({ ...old, loading: true }));
    setRevision(value => value + 1);
  }), [api, organisationKey]);
  useEffect(() => {
    if (!api) return;
    let current = true;
    const owner = { api, organisationKey, sessionVersion, revision };
    api.request(letterheadPath).then(value => { if (current && api.sessionVersion === sessionVersion) setState({ ...owner, loading: false, value, error: '' }); })
      .catch(() => { if (current && api.sessionVersion === sessionVersion) setState({ ...owner, loading: false, value: null, error: 'The organisation letterhead could not be loaded.' }); });
    return () => { current = false; };
  }, [api, organisationKey, sessionVersion, revision]);
  const owned = state.api === api && state.organisationKey === organisationKey && state.sessionVersion === sessionVersion && state.revision === revision;
  return { ...(owned ? state : { loading: !!api, value: null, error: '' }), reload: () => { setState(old => ({ ...old, loading: true })); setRevision(value => value + 1); } };
}

export function ReportLetterhead({ letterhead, organisation }) {
  return letterhead?.image_data_url ? <div className="organisation-report-letterhead"><img src={letterhead.image_data_url} alt={`${organisation.name} letterhead`} /><p className="report-organisation-name">{organisation.name}</p></div> : <h1>{organisation.name}</h1>;
}

export async function readLetterheadImage(file) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024) throw new Error('Choose a PNG or JPG image smaller than 2 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 24_000_000) throw new Error('Choose a smaller image of the organisation header.');
    const scale = Math.min(1, 2200 / image.naturalWidth, 800 / image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', .94);
  } finally { URL.revokeObjectURL(url); }
}

export function OrganisationLetterhead({ api, session }) {
  return <OrganisationLetterheadSettings key={session.organisation.id || session.organisation.slug || session.organisation.name} api={api} session={session} />;
}

function OrganisationLetterheadSettings({ api, session }) {
  const resource = useLetterhead(api, session.organisation.id || session.organisation.slug || session.organisation.name), file = useRef(null), lock = useRef(false);
  const [draft, setDraft] = useState(undefined), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [draftVersion, setDraftVersion] = useState(null);
  const [conflict, setConflict] = useState(false), [reviewLatest, setReviewLatest] = useState(false);
  const canEdit = session.user.role === 'ADMIN', image = draft === undefined ? resource.value?.image_data_url : draft;
  const changed = draft !== undefined && draft !== (resource.value?.image_data_url ?? null);
  if (!api) return null;
  return <SettingsSection title="Report letterhead / letter pad" description="Upload once for your organisation. Used automatically on Pre-employment, ID Renewal, FCACC and OPD reports.">
    <div className="organisation-letterhead">
      <div className={`letterhead-preview${image ? '' : ' is-empty'}`} aria-label="Letterhead preview">{image ? <img src={image} alt={`${session.organisation.name} letterhead`} /> : <><ImagePlus size={25} aria-hidden="true" /><strong>{session.organisation.name}</strong><span>{resource.loading ? 'Loading letterhead…' : 'The organisation name is used until a header is added.'}</span></>}</div>
      <Notice>{error || resource.error}</Notice>{resource.error && <Button variant="secondary" onClick={resource.reload}>Reload letterhead</Button>}
      {conflict && <Button variant="secondary" onClick={() => { resource.reload(); setDraftVersion(null); setConflict(false); setReviewLatest(true); setError(''); setMessage('Your selected change is kept. Review the latest saved header before saving again.'); }}>Reload saved version</Button>}
      {reviewLatest && !resource.loading && <details><summary>Current saved letterhead</summary><div className="letterhead-preview">{resource.value?.image_data_url ? <img src={resource.value.image_data_url} alt="Current saved letterhead" /> : <span>The organisation name is currently used.</span>}</div></details>}
      <p className="letterhead-hint">This setting belongs only to {session.organisation.name}. Other organisations keep their own letter pad. Upload the blank header without patient details or signatures.</p>
      {canEdit ? <><p className="letterhead-hint">PNG or JPG · up to 2 MB · use a wide image of the header, rather than a full-page scan.</p><input ref={file} type="file" hidden accept="image/png,image/jpeg" aria-label="Choose letterhead image" disabled={busy || resource.loading || !!resource.error} onChange={async event => {
        const selected = event.target.files[0]; event.target.value = ''; if (!selected || lock.current) return;
        lock.current = true; setBusy(true); setError(''); setMessage('');
        try { const baselineVersion = resource.value.version; setDraft(await readLetterheadImage(selected)); setDraftVersion(old => old ?? baselineVersion); } catch (failure) { setError(failure.message || 'The image could not be opened. Choose another PNG or JPG.'); }
        finally { lock.current = false; setBusy(false); }
      }} /><div className="letterhead-actions"><Button variant="secondary" disabled={busy || resource.loading || !!resource.error} onClick={() => file.current?.click()}><ImagePlus size={16} aria-hidden="true" />{image ? 'Replace image' : 'Upload letterhead'}</Button>{image && <Button variant="ghost" disabled={busy || resource.loading || !!resource.error} onClick={() => { setDraftVersion(old => old ?? resource.value.version); setDraft(null); setMessage(''); setError(''); }}><Trash2 size={16} aria-hidden="true" />Remove</Button>}{changed && <><Button disabled={busy || resource.loading || !!resource.error} onClick={async () => {
        if (lock.current) return; lock.current = true; setBusy(true); setError('');
        try { const sessionVersion = api.sessionVersion; await api.post(letterheadPath, { version: draftVersion ?? resource.value.version, image_data_url: draft }); if (api.sessionVersion !== sessionVersion) return; setDraft(undefined); setDraftVersion(null); setConflict(false); setReviewLatest(false); resource.reload(); api.notifyBrandingChanged?.({ organisation_id: session.organisation.id }); setMessage('Letterhead saved. New printouts will use this header.'); }
        catch (failure) { setError(failure.message); if (failure.status === 409) setConflict(true); }
        finally { lock.current = false; setBusy(false); }
      }}>{busy ? 'Saving…' : 'Save letterhead'}</Button><Button variant="ghost" disabled={busy} onClick={() => { setDraft(undefined); setDraftVersion(null); setError(''); setConflict(false); setReviewLatest(false); }}>Cancel</Button></>}</div></> : <p className="letterhead-hint">Your Organisation Administrator can update this header.</p>}
      {message && <p className="letterhead-status" role="status">{message}</p>}
    </div>
  </SettingsSection>;
}
