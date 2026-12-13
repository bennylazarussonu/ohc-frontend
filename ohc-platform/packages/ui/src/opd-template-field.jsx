import { useEffect, useRef, useState } from 'react';
import { FileSearch } from 'lucide-react';
import { Field, Notice } from './components.jsx';
import { Button } from './components/ui/ohc';
import { RecordDialog } from './record-dialog.jsx';

export function OPDTemplateField({ api, field, label, value, onChange, onTemplate, disabled, compact = false, suggestions = true, shortcut }) {
  const [state, setState] = useState({}), [review, setReview] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const version = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!suggestions || disabled || value.trim().length < 2) return;
    let current = true;
    const timer = setTimeout(() => api.post('/opd/suggestions', { field, query: value }).then(items => { if (current) setState({ value, items: Array.isArray(items) ? items : [] }); }).catch(() => { if (current) setState({ value, items: [] }); }), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [api, field, value, suggestions, disabled]);
  return <div className={`template-field opd-template-field${compact ? ' is-compact' : ''}`}>{shortcut}<Field label={label} name={field === 'complaint' ? 'presenting_complaint' : 'diagnosis'} value={value} disabled={disabled} onChange={event => { version.current += 1; setLoading(false); setReview(null); setError(''); onChange(event.target.value); }} multiline rows={compact ? 1 : 2} required={field === 'complaint'} maxLength={3000} />
    {suggestions && state.value === value && value.trim().length >= 2 && state.items?.length > 0 && <div className="opd-text-suggestions" role="list" aria-label={`${label} suggestions`}>{state.items.map(suggestion => <Button variant="ghost" key={suggestion} disabled={disabled || loading} onClick={async () => {
      const request = ++version.current; onChange(suggestion); setError(''); setLoading(true);
      try { const rows = await api.post('/opd/prescription-template', { field, query: suggestion }); if (mounted.current && request === version.current) { if (Array.isArray(rows) && rows.length) setReview({ rows, source: suggestion }); else setError('No medicines were recorded with this previous entry. Your current prescription is unchanged.'); } }
      catch (e) { if (mounted.current && request === version.current) setError(`Unable to load the saved prescription: ${e.message}`); }
      finally { if (mounted.current && request === version.current) setLoading(false); }
    }}><FileSearch size={14} aria-hidden="true" />{suggestion}</Button>)}</div>}
    {loading && <small role="status">Loading previous prescription…</small>}<Notice>{error}</Notice>
    {review && <RecordDialog title="Review previous prescription" description={`Previous matching ${field}: ${review.source}`} onClose={() => setReview(null)} className="opd-template-review"><p>Review these medicines for this visit. Replacing changes the current prescription; it does not save the OPD.</p><ul className="opd-template-lines">{review.rows.map((row, index) => <li key={index}><strong>{row.medicine_name}</strong><span>{row.brand || 'Brand not recorded'} · {row.route_of_administration || 'Route not recorded'} · {row.frequency || 'Frequency not recorded'} · {row.days ? `${row.days} days` : 'Days not recorded'}</span>{row.dose != null && <span>Dose {row.dose} {row.dose_unit} · quantity {row.quantity ?? 'not recorded'}</span>}{row.instructions && <span>{row.instructions}</span>}</li>)}</ul><div className="worker-actions"><Button variant="secondary" onClick={() => setReview(null)}>Keep current prescription</Button><Button permission="opd:prescribe" onClick={() => { onTemplate(review.rows.map(({ id: _id, ...row }) => row)); setReview(null); }}>Replace prescription</Button></div></RecordDialog>}
  </div>;
}
