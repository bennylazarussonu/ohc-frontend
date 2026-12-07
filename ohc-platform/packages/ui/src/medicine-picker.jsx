import { useEffect, useState } from 'react';
import { Button, Field, Loading, Notice } from './components.jsx';

export function MedicinePicker({ api, value, onSelect, disabled = false }) {
  const [query, setQuery] = useState(''); const [state, setState] = useState({ key: null });
  useEffect(() => {
    if (value || query.trim().length < 2) return;
    let active = true;
    const timer = setTimeout(() => api.request(`/medicines/suggestions?q=${encodeURIComponent(query.trim().slice(0, 250))}&limit=25`)
      .then(items => { if (active) setState({ key: query, items }); }).catch(e => { if (active) setState({ key: query, error: e.message }); }), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [api, query, value]);
  return <div><Field label="Search template medicine" type="search" maxLength={250} value={value?.drug_name_and_dose || query} disabled={disabled} onChange={event => { setQuery(event.target.value); onSelect(null); }} />
    {!value && query.trim().length >= 2 && (state.key !== query ? <Loading /> : state.error ? <Notice>{state.error}</Notice> : <div className="form-actions">{state.items?.map(item => <Button variant="secondary" key={item.id} disabled={disabled} onClick={() => onSelect(item)}>{item.drug_name_and_dose}</Button>)}{!state.items?.length && <p>No medicines found.</p>}</div>)}
  </div>;
}
