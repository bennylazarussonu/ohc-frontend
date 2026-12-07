import { useEffect, useRef, useState } from 'react';
import { CheckSquare2, FileSpreadsheet, ListFilter, Users } from 'lucide-react';
import { Button, Checkbox, DownloadMenu, InlineNotice, SelectField } from './components/ui/ohc';

const MAX_DOWNLOAD = 10000;

export function WorkerSelectionCheckbox({ label, mixed = false, ...props }) {
  const input = useRef(null);
  useEffect(() => { if (input.current) input.current.indeterminate = mixed; }, [mixed]);
  return <span className="worker-selection"><Checkbox ref={input} label={<span className="sr-only">{label}</span>} {...props} /></span>;
}

export function WorkerDownloads({ api, filters, selected, count, ready, active, detailed, onSuccess }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [columns, setColumns] = useState('register'), [error, setError] = useState('');
  const [register, setRegister] = useState(null), [countRevision, setCountRevision] = useState(0);
  const alive = useRef(true), controller = useRef(null), saving = useRef(false);
  const context = JSON.stringify(filters);
  const applied = !!(filters.search || filters.contractor || filters.validity !== 'all');
  const countKey = `${context}:${countRevision}`;
  const [previous, setPrevious] = useState({ context, active, ready });
  if (previous.context !== context || previous.active !== active || previous.ready !== ready) {
    setPrevious({ context, active, ready });
    if (open && (!active || !ready || previous.context !== context)) setOpen(false);
  }
  const changeOpen = value => { setOpen(value); if (value) { setCountRevision(revision => revision + 1); setError(''); } };
  useEffect(() => { alive.current = true; return () => { alive.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => {
    if (!open || !applied) return;
    let current = true;
    api.request('/workers?page=1&page_size=1').then(data => { if (current) setRegister({ key: countKey, count: data.total, error: '' }); }).catch(failure => { if (current) setRegister({ key: countKey, count: null, error: failure.message }); });
    return () => { current = false; };
  }, [api, open, applied, countKey]);
  const total = applied ? register?.key === countKey ? register.count : null : count;
  const countError = register?.key === countKey ? register.error : '';
  const download = async scope => {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError(''); controller.current = new AbortController();
    const version = api.sessionVersion;
    const payload = { scope, columns: detailed ? columns : 'register', ...(scope === 'selected' ? { worker_ids: [...selected] } : scope === 'filtered' ? { filters } : {}) };
    try {
      const blob = await api.request('/workers/export', { method: 'POST', responseType: 'blob', body: JSON.stringify(payload), signal: controller.current.signal });
      if (!alive.current || controller.current.signal.aborted || api.sessionVersion !== version) return;
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `workers-${scope}.xlsx`; document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setOpen(false); onSuccess('Your Workers download is ready.');
    } catch (failure) { if (alive.current && failure.name !== 'AbortError') setError(failure.message); }
    finally { saving.current = false; if (alive.current) setBusy(false); }
  };
  const choices = [
    { scope: 'selected', label: 'Selected workers', count: selected.size, icon: CheckSquare2, hint: 'Only the workers you ticked, across pages.' },
    { scope: 'filtered', label: 'All matching workers', count, icon: ListFilter, hint: 'Every matching result, across all pages.' },
    { scope: 'all', label: 'Complete register', count: total, icon: Users, hint: 'Every worker in this OHC register.' },
  ];
  return <DownloadMenu label="Download workers" open={open} onOpenChange={changeOpen} busy={busy} disabled={!ready}>
    <div role="group" aria-label="Worker downloads" className="worker-download-options">
      <div className="worker-download-heading"><FileSpreadsheet size={19} aria-hidden="true" /><div><strong>Download workers</strong><small>Excel workbook (.xlsx)</small></div></div>
      {detailed ? <SelectField label="Download columns" value={columns} disabled={busy} onChange={event => setColumns(event.target.value)}><option value="register">Register</option><option value="detailed">Detailed identity</option></SelectField> : <p>Register columns</p>}
      <p className="worker-download-note">{columns === 'detailed' && detailed ? 'Includes full Aadhaar, address and identification marks.' : 'Excludes full Aadhaar, address and identification marks.'}</p>
      <div className="worker-download-choices">{choices.map(({ scope, label, count: size, icon: Icon, hint }) => <Button key={scope} variant="ghost" disabled={busy || size === null || size < 1 || size > MAX_DOWNLOAD} onClick={() => download(scope)} aria-label={size === null ? `${label} (counting)` : `${label} (${size})`}><Icon size={18} aria-hidden="true" /><span><strong>{label} {size === null ? '(counting…)' : `(${size.toLocaleString()})`}</strong><small>{hint}</small></span></Button>)}</div>
      {countError && <><InlineNotice>{`Complete register count unavailable: ${countError}`}</InlineNotice><Button variant="secondary" onClick={() => setCountRevision(value => value + 1)}>Retry register count</Button></>}
      <InlineNotice>{error}</InlineNotice>
      {((total || 0) > MAX_DOWNLOAD || count > MAX_DOWNLOAD || selected.size > MAX_DOWNLOAD) && <p className="worker-download-note">Up to 10,000 workers per file. Narrow the filters or select fewer workers.</p>}
    </div>
  </DownloadMenu>;
}
