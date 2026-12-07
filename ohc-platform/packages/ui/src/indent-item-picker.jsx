import { useEffect, useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Field, Notice } from './components.jsx';
import './indent-item-picker.css';

export function IndentItemPicker({ api, items, onAdd }) {
  const [search, setSearch] = useState(''), [kind, setKind] = useState('all');
  const [open, setOpen] = useState(!items.length), [revision, setRevision] = useState(0);
  const [state, setState] = useState({ key: null });
  const root = useRef(null), results = useRef(null), listId = useId();
  const key = JSON.stringify([search, kind, revision]);
  useEffect(() => {
    if (!open) return;
    const closeOutside = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.request(`/pharmacy/catalogue?search=${encodeURIComponent(search)}&kind=${kind}`, { signal: controller.signal })
        .then(data => { if (active) setState({ key, data }); })
        .catch(error => { if (active && error.name !== 'AbortError') setState({ key, error: error.message }); });
    }, 200);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [api, open, search, kind, key]);
  const show = () => { if (!open) { setRevision(value => value + 1); setOpen(true); } };
  const current = state.key === key;
  return <div ref={root} className="indent-item-picker" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => {
    const searchInput = root.current?.querySelector('input[type="search"]');
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); searchInput?.focus(); setOpen(false); }
    if (event.key === 'Enter' && event.target === searchInput) event.preventDefault();
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && open && current) {
      const buttons = [...(results.current?.querySelectorAll('button[data-add-item]:not(:disabled)') || [])];
      if (!buttons.length) return;
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowUp' && index <= 0) searchInput?.focus();
      else buttons[Math.min(buttons.length - 1, event.key === 'ArrowDown' ? index + 1 : index - 1)]?.focus();
    }
  }}>
    <div className="indent-search-row"><Field label="Find item" type="search" placeholder="Search medicines, consumables or devices" autoComplete="off" value={search} autoFocus={!items.length} aria-expanded={open} aria-controls={open ? listId : undefined} onFocus={show} onClick={show} onChange={event => { setSearch(event.target.value); show(); }} /><Field label="Item type" value={kind} onFocus={show} onChange={event => { setKind(event.target.value); show(); }}><option value="all">All items</option><option value="medicine">Medicines</option><option value="consumable">Medical consumables</option><option value="device">Medical devices</option></Field></div>
    {open && <div id={listId} ref={results} className="indent-picker-results" role="region" aria-label="Item search results">
      {!current ? <p role="status">Finding items…</p> : state.error ? <><Notice>{state.error}</Notice><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Try item search again</Button></> : state.data?.items.length ? <ul>{state.data.items.map(item => {
        const selected = items.some(line => (line.medicine_id || line.supply_id) === item.id);
        return <li key={item.id}><span>{item.name}<small>{{ medicine: 'Medicine', consumable: 'Consumable', device: 'Device' }[item.kind || 'medicine']}</small></span><Button variant="secondary" data-add-item disabled={selected} aria-label={`Add ${item.name}`} onClick={() => { setOpen(false); setSearch(''); onAdd(item); }}><Plus size={15} aria-hidden="true" />{selected ? 'Added' : 'Add'}</Button></li>;
      })}</ul> : <p>No matching items. Add medicines in the medicine list, or supplies in Item master.</p>}
    </div>}
  </div>;
}
