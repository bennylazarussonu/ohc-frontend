import { useEffect, useRef, useState } from 'react';
import { History, RotateCcw, Save } from 'lucide-react';
import { Button, Field, Loading, Notice } from './components.jsx';
import { SettingsPage } from './settings-page.jsx';
import { useResource } from './hooks.js';
import { useWording } from './wording-context.jsx';
import { previewValues, renderWording, wordingCatalogue } from './wording-library.js';
import './template-wording-settings.css';

function WordingHistory({ api, template }) {
  const [page, setPage] = useState(1);
  const resource = useResource(api, `/wording-templates/history?key=${encodeURIComponent(template.key)}&page=${page}`);
  return <section className="wording-history" aria-label="Wording change history"><h3>Change history</h3>{resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry history</Button></> : <>{!resource.data.items.length && <p>No changes yet. This organisation uses the standard wording.</p>}{resource.data.items.map(row => <details key={row.version}><summary>{row.action === 'reset' ? 'Restored standard wording' : 'Updated wording'} Â· {row.changed_by_name} Â· {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(row.changed_at))}</summary><div><strong>Previous wording</strong><p>{row.before || 'Empty'}</p><strong>Saved wording</strong><p>{row.after || 'Empty'}</p></div></details>)}{resource.data.total > 20 && <div className="worker-actions"><Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span><Button variant="secondary" disabled={page * 20 >= resource.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>}</>}</section>;
}

export function TemplateWordingSettings({ api, session }) {
  const wording = useWording();
  const pharmacyOnly = !session.organisation.modules.includes('ohc');
  const library = wordingCatalogue.filter(item => !pharmacyOnly || item.group === 'Supplying pharmacy' || item.document === 'quotation');
  const groups = [...new Set(library.map(item => item.group))];
  const [group, setGroup] = useState(groups[0]), [query, setQuery] = useState(''), [key, setKey] = useState(library[0].key);
  const template = library.find(item => item.key === key);
  const [draft, setDraft] = useState(wording.values[key]), [base, setBase] = useState({ version: wording.version, text: wording.values[key] });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [history, setHistory] = useState(false);
  const input = useRef(null);
  const dirty = draft !== base.text;
  useEffect(() => {
    if (!dirty) return;
    const unload = event => { event.preventDefault(); event.returnValue = ''; };
    const navigate = event => {
      const link = event.target.closest?.('a[href]');
      if (link && link.getAttribute('href') !== '#' && !window.confirm('Discard your unsaved wording edit?')) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    window.addEventListener('beforeunload', unload);
    window.addEventListener('click', navigate, true);
    return () => { window.removeEventListener('beforeunload', unload); window.removeEventListener('click', navigate, true); };
  }, [dirty]);
  const matching = library.filter(item => item.group === group && `${item.label} ${item.default}`.toLowerCase().includes(query.toLowerCase()));
  const choose = next => {
    if (dirty && !window.confirm('Discard your unsaved wording edit?')) return false;
    setKey(next); setDraft(wording.values[next]); setBase({ version: wording.version, text: wording.values[next] }); setMessage(''); setError(''); setHistory(false); return true;
  };
  const insert = token => {
    const field = input.current, start = field.selectionStart, end = field.selectionEnd, placeholder = `{${token}}`;
    setDraft(value => value.slice(0, start) + placeholder + value.slice(end));
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + placeholder.length, start + placeholder.length); });
  };
  const tokens = [...draft.matchAll(/\{([^{}]*)\}/g)].map(match => match[1]);
  const expandedTooLong = template.render_limit && renderWording(draft, Object.fromEntries(Object.entries(template.token_limits).map(([key, length]) => [key, 'x'.repeat(length)]))).length > template.render_limit;
  const invalid = expandedTooLong || tokens.some(token => !template.tokens.includes(token)) || template.required.some(token => !tokens.includes(token)) || /[{}]/.test(draft.replace(/\{[^{}]*\}/g, ''));
  return <SettingsPage wide title="Template wording" description={`Shared wording for ${session.organisation.name}. Changes apply to new drafts and selected shortcuts.`}>
    <div className="wording-settings">
      <div className="wording-selectors"><Field label="Module" value={group} disabled={busy} onChange={event => { const next = library.find(item => item.group === event.target.value); if (choose(next.key)) { setGroup(event.target.value); setQuery(''); } }}>{groups.map(value => <option key={value}>{value}</option>)}</Field><Field label="Find wording" type="search" value={query} disabled={busy} placeholder="Search within this module" onChange={event => setQuery(event.target.value)} /><Field label="Template" value={key} disabled={busy} onChange={event => choose(event.target.value)}>{!matching.some(item => item.key === key) && <option value={key}>{template.label}</option>}{matching.map(item => <option key={item.key} value={item.key}>{item.label}{wording.overrides.includes(item.key) ? ' Â· customised' : ''}</option>)}</Field></div>
      {query && !matching.length && <p role="status">No wording matches this search in {group}.</p>}
      <form className="wording-editor" onSubmit={async event => {
        event.preventDefault(); if (busy || !dirty || invalid) return;
        setBusy(true); setError(''); setMessage('');
        try {
          const saved = await api.post('/wording-templates', { key, version: base.version, text: draft === template.default ? null : draft });
          wording.adopt(saved); setBase({ version: saved.version, text: saved.values[key] }); setDraft(saved.values[key]); setMessage(`Saved for ${session.organisation.name}.`); setHistory(false);
        } catch (e) { setError(e.message); } finally { setBusy(false); }
      }}>
        <div className="wording-editor-heading"><h2>{template.label}</h2><span className={`wording-source${wording.overrides.includes(key) ? ' customised' : ''}`}>{wording.overrides.includes(key) ? 'Organisation wording' : 'Standard wording'}</span></div>
        <div className="wording-edit-grid"><div><Field ref={input} label="Wording" multiline rows={9} value={draft} maxLength={template.limit} disabled={busy} onChange={event => { setDraft(event.target.value); setMessage(''); }} /><div className="wording-field-meta"><small>{draft.length} / {template.limit}</small>{dirty && <strong>Unsaved changes</strong>}</div>{template.tokens.length > 0 && <div className="wording-placeholders"><span>Insert a detail:</span>{template.tokens.map(token => <Button key={token} variant="ghost" disabled={busy} onClick={() => insert(token)}>{`{${token}}`}</Button>)}</div>}{invalid && <p className="wording-validation" role="alert">{expandedTooLong ? `Shorten the wording to leave room for the patient details (${template.render_limit} characters after insertion). ` : 'Use the listed placeholders and keep: '}{template.required.map(token => `{${token}}`).join(', ')}.</p>}</div><section className="wording-preview" aria-label="Wording preview"><h3>Preview</h3><small>Example details Â· not a patient record</small><p>{renderWording(draft, { ...previewValues, ...(template.key === 'opd.duration_other' ? { duration: '2 days' } : {}) }) || 'No wording set. The field will start empty.'}</p><details><summary>View standard wording</summary><p>{template.default || 'Starts empty by default.'}</p></details></section></div>
        <Notice>{error}</Notice>{message && <p role="status" className="wording-saved">{message}</p>}
        {error && <Button variant="secondary" disabled={busy} onClick={async () => { if (!window.confirm('Reload the saved wording? Your unsaved edit will be discarded.')) return; setBusy(true); try { const saved = await api.request('/wording-templates'); wording.adopt(saved); setBase({ version: saved.version, text: saved.values[key] }); setDraft(saved.values[key]); setError(''); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>Reload saved wording</Button>}
        <div className="wording-actions"><div><Button variant="secondary" disabled={busy || draft === template.default} onClick={() => { setDraft(template.default); setMessage(''); }}> <RotateCcw size={15} aria-hidden="true" />Use standard wording</Button><Button variant="ghost" disabled={busy} aria-expanded={history} onClick={() => setHistory(!history)}><History size={15} aria-hidden="true" />History</Button></div><Button type="submit" busy={busy} disabled={busy || !dirty || invalid || (!!template.default && !draft.trim())}><Save size={15} aria-hidden="true" />Save wording</Button></div>
      </form>
      <p className="wording-footnote">Shared with staff in this organisation. Saved records keep their reviewed wording. Doctors can edit individual notes before saving.</p>
      {history && <WordingHistory key={`${key}:${wording.version}`} api={api} template={template} />}
    </div>
  </SettingsPage>;
}
