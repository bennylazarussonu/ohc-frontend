import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ArrowDownWideNarrow, Check, ClipboardCheck, Pill, Plus, Search, SlidersHorizontal, Star, Trash2 } from 'lucide-react';
import { Field, Notice } from './components.jsx';
import { Button } from './components/ui/ohc';
import { RecordDialog } from './record-dialog.jsx';
import { calculatedQuantity, directionFields, doseUnitChange, suggestedRouteForUnit, frequencyLabel, prescriptionDoseUnits, prescriptionFrequencies, prescriptionRoutes, supplyQuantity, validDirections } from './prescription-directions.js';
import './prescription-editor.css';

const base = '/opd/prescribing';
export const editorRows = rows => rows.map(row => ({ ...row, medicine_name: row.medicine_name || '', brand: row.brand || '', route_of_administration: row.route_of_administration || '', _route_source: row._route_source || (row.route_of_administration ? 'saved' : ''), frequency: row.frequency || '', days: row.days ?? '', dose: row.dose ?? '', dose_unit: row.dose_unit || '', quantity: row.quantity ?? '', instructions: row.instructions || '', dispense_on_save: false, dispense_quantity: '', _structured: row.dose != null || row.quantity != null, _key: crypto.randomUUID() }));
export const prescriptionPayload = rows => rows.map(row => ({ ...(row.id ? { id: row.id } : {}), medicine_id: row.medicine_id || null, medicine_name: row.medicine_name, brand: row.brand || '', days: row.days ? Number(row.days) : null, route_of_administration: row.route_of_administration || null, frequency: row.frequency || null,
  ...(row._structured ? { ...directionFields(row), ...(row.saved_directions_version ? { saved_directions_version: row.saved_directions_version, directions_reviewed: !!row.directions_reviewed } : {}) } : row.instructions ? { instructions: row.instructions } : {}) }));

function availableStock(medicine, brand) {
  if (!medicine) return 0;
  return brand ? (medicine.stock_brands || []).filter(value => value.brand === brand).reduce((sum, value) => sum + value.available_units, 0) : medicine.available_units || 0;
}
function Availability({ medicine, brand, quantity }) {
  if (!medicine) return null;
  const units = availableStock(medicine, brand);
  const short = units > 0 && Number(quantity) > units;
  return <span className={`rx-stock-note${units ? short ? ' is-short' : ' is-available' : ' is-empty'}`}>{units ? `${units} in stock${short ? ` · ${quantity} prescribed` : ''}` : 'Out of stock'}</span>;
}

function MedicineSearch({ api, value, onInput, onSelect, disabled, label = 'Search medicine or brand', favouritesOnly = false, onToggleFavourites, onFavourite, onResults, autoFocus = false, compact = false, selected = false }) {
  const id = useId(), root = useRef(null), [open, setOpen] = useState(false), [state, setState] = useState({}), [retry, setRetry] = useState(0), [active, setActive] = useState(0);
  const key = `${favouritesOnly}:${value.trim()}:${retry}`;
  const searchable = favouritesOnly || value.trim().length > 0;
  useEffect(() => {
    if (!open || selected || !searchable) return;
    let current = true;
    const timer = setTimeout(() => api.request(`${base}/medicines?q=${encodeURIComponent(value.trim())}&favourites_only=${favouritesOnly}&limit=20`).then(items => {
      if (current) { const matches = Array.isArray(items) ? items : []; setState({ key, items: matches }); onResults?.(matches); }
    }).catch(error => { if (current) setState({ key, error: error.message }); }), 200);
    return () => { current = false; clearTimeout(timer); };
  }, [api, key, open, value, favouritesOnly, selected, searchable, onResults]);
  useEffect(() => { const close = event => { if (!root.current?.contains(event.target)) setOpen(false); }; document.addEventListener('click', close); return () => document.removeEventListener('click', close); }, []);
  const items = state.key === key ? state.items || [] : [];
  const choose = medicine => { setOpen(false); setActive(0); onSelect(medicine); };
  return <div ref={root} className={`rx-medicine-search${compact ? ' is-inline' : ''}`}><label htmlFor={id} className={compact ? 'sr-only' : 'rx-search-label'}>{label}</label><div className="rx-search-control">{!compact && <Search size={17} aria-hidden="true" />}<input id={id} autoFocus={autoFocus} aria-expanded={open && !selected && searchable} aria-controls={open && !selected && searchable ? `${id}-results` : undefined} type={compact ? 'text' : 'search'} disabled={disabled} value={value} required={compact} autoComplete="off" maxLength={300} placeholder={compact ? 'Medicine name' : 'Medicine, strength or brand'} onFocus={() => setOpen(true)} onChange={event => { setActive(0); setOpen(true); onInput(event.target.value); }} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActive(index => Math.min(Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)), Math.max(0, items.length - 1))); }
    if (event.key === 'Enter' && open && !selected) { event.preventDefault(); event.stopPropagation(); if (items[active]) choose(items[active]); }
  }} />{onToggleFavourites && <Button variant="icon" className="rx-search-favourites" disabled={disabled} aria-label={favouritesOnly ? 'Show all medicines' : 'Show favourites'} title={favouritesOnly ? 'Show all medicines' : 'Show favourites'} aria-pressed={favouritesOnly} onClick={() => { onToggleFavourites(); setOpen(true); setActive(0); root.current?.querySelector('input')?.focus(); }}><Star size={17} fill={favouritesOnly ? 'currentColor' : 'none'} aria-hidden="true" /></Button>}</div>
    {open && !selected && searchable && <div id={`${id}-results`} className="rx-medicine-results" role="region" aria-label={`${label} results`}><p><ArrowDownWideNarrow size={14} aria-hidden="true" />Available stock first</p>{state.key !== key ? <span role="status">Finding medicines…</span> : state.error ? <><Notice>{state.error}</Notice><Button variant="ghost" onClick={() => setRetry(value => value + 1)}>Retry medicines</Button></> : items.length ? items.map((medicine, index) => <div key={medicine.id} className={index === active ? 'is-active' : ''}><Button variant="ghost" className="rx-medicine-option" onClick={() => choose(medicine)}><span><strong>{medicine.drug_name_and_dose}</strong><small>{medicine.stock_brands?.filter(item => item.brand).map(item => item.brand).join(' · ') || 'Generic / listed brands'}</small></span><Availability medicine={medicine} /><Plus size={15} aria-hidden="true" /></Button>{onFavourite && <Button variant="icon" aria-label={`${medicine.preference?.favourite ? 'Remove' : 'Add'} ${medicine.drug_name_and_dose} ${medicine.preference?.favourite ? 'from' : 'to'} favourites`} onClick={async () => { const preference = await onFavourite(medicine); if (preference) setState(old => ({ ...old, items: old.items?.map(item => item.id === medicine.id ? { ...item, preference } : item).filter(item => !favouritesOnly || item.preference?.favourite) })); }}><Star size={16} fill={medicine.preference?.favourite ? 'currentColor' : 'none'} /></Button>}</div>) : <span>{favouritesOnly ? 'No matching favourites. Search all medicines and star a result to save it.' : 'No matching medicines. You can add an unlisted medicine by name.'}</span>}</div>}
  </div>;
}

function DirectionSummary({ row }) {
  return <dl className="rx-direction-summary">{[['Dose', row.dose ? `${row.dose} ${row.dose_unit || ''}` : 'Not recorded'], ['Route', row.route_of_administration || 'Not recorded'], ['Frequency', frequencyLabel(row.frequency)], ['Duration', row.frequency === 'stat' ? 'Once only' : row.days ? `${row.days} days` : 'Not recorded'], ['Supply quantity', supplyQuantity(row) || 'Not recorded'], ['Instructions', row.instructions || 'None recorded']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function MedicineRow({ row, index, medicine, onChange, onRemove, disabled, onFavourite, onReview, focus, canDispense, supplied = 0 }) {
  const [expanded, setExpanded] = useState(false), root = useRef(null), id = useId();
  useEffect(() => { if (focus) root.current?.querySelector(row.medicine_id ? '.rx-dose-cell input' : 'input')?.focus({ preventScroll: true }); }, [focus, row.medicine_id]);
  const change = values => onChange({ ...values, ...(['dose', 'dose_unit', 'quantity', 'frequency', 'days', 'route_of_administration', 'instructions'].some(key => key in values) ? { saved_directions_version: null, directions_reviewed: false } : {}) });
  const quantity = supplyQuantity(row), automatic = row._structured ? calculatedQuantity(row) !== null : !!quantity;
  const directionsReady = Number(row.dose) > 0 && row.dose_unit && row.frequency && (row.frequency === 'stat' || Number(row.days) > 0);
  const needsQuantity = row._structured && !automatic && (!!quantity || directionsReady);
  const countUnit = row._structured && automatic && ['tablet', 'capsule'].includes(row.dose_unit) ? row.dose_unit : 'unit';
  const totalText = quantity ? `Total: ${quantity} ${countUnit}${Number(quantity) === 1 ? '' : 's'}` : needsQuantity ? 'Supply quantity needed' : 'Total calculated from directions';
  const remaining = Math.max(0, Number(quantity || 0) - supplied);
  const maximum = Math.floor(Math.min(remaining, availableStock(medicine, row.brand)));
  const give = Number(row.dispense_quantity), validGive = Number.isInteger(give) && give > 0 && give <= maximum;
  const preference = medicine?.preference;
  const hasMedicine = Boolean(row.medicine_name.trim());
  return <div className="rx-prescription-line" ref={root}>
    <div className="rx-line-medicine">{row.medicine_id ? <strong className="rx-medicine-name">{row.medicine_name}</strong> : <input aria-label={`Medicine ${index + 1}`} className="rx-unlisted-name" placeholder="Medicine name" value={row.medicine_name} onChange={event => onChange({ medicine_name: event.target.value })} required maxLength={300} disabled={disabled} />}
      {hasMedicine && <div className="rx-medicine-meta"><label className="rx-brand-label" htmlFor={`${id}-brand`}>Brand (optional)</label><input id={`${id}-brand`} className="rx-brand-input" placeholder="Brand (optional)" list={`${id}-brands`} value={row.brand} disabled={disabled} onChange={event => onChange({ brand: event.target.value })} maxLength={200} aria-label={`Brand ${index + 1}`} /><datalist id={`${id}-brands`}>{(medicine?.brands || []).map(brand => <option key={brand} value={brand} />)}</datalist><Availability medicine={medicine} brand={row.brand} quantity={quantity} /></div>}
    </div>
    <div className="rx-line-header-actions">{row.medicine_id && <Button variant="icon" className="rx-favourite-toggle" disabled={disabled || !medicine} title={preference?.favourite ? 'Remove from favourites' : 'Add to favourites'} aria-label={`${preference?.favourite ? 'Remove' : 'Add'} medicine ${index + 1} ${preference?.favourite ? 'from' : 'to'} favourites`} aria-pressed={!!preference?.favourite} onClick={() => onFavourite(medicine)}><Star size={17} fill={preference?.favourite ? 'currentColor' : 'none'} aria-hidden="true" /></Button>}<Button variant="icon" className="rx-remove-line" title="Remove medicine" aria-label={`Remove medicine ${index + 1}`} disabled={disabled} onClick={onRemove}><Trash2 size={16} aria-hidden="true" /></Button></div>
    {hasMedicine && <><div className="rx-dose-cell"><Field label="Dose" aria-label={`Dose ${index + 1}`} type="number" min="0.001" max="100000" step="any" value={row.dose} required={row._structured} onChange={event => change({ dose: event.target.value, _structured: true })} /><label className="sr-only" htmlFor={`${id}-dose-unit`}>Dose unit {index + 1}</label><select id={`${id}-dose-unit`} aria-label={`Dose unit ${index + 1}`} value={row.dose_unit} disabled={disabled} required={row._structured} onChange={event => change(doseUnitChange(row, event.target.value))}><option value="">Unit</option>{prescriptionDoseUnits.map(unit => <option key={unit} value={unit}>{unit === 'application' ? 'apply' : unit}</option>)}</select></div>
    <Field label={row._route_source === 'unit' ? 'Route (auto)' : 'Route'} title={row._route_source === 'unit' ? 'Suggested from dose unit. Review and change if needed.' : undefined} aria-label={`Route ${index + 1}`} value={row.route_of_administration} required={row._structured} onChange={event => change({ route_of_administration: event.target.value, _route_source: 'manual' })}><option value="">Select</option>{prescriptionRoutes.map(route => <option key={route}>{route}</option>)}</Field>
    <Field label="Frequency" aria-label={`Frequency ${index + 1}`} value={row.frequency} required={row._structured} onChange={event => change({ frequency: event.target.value, ...(event.target.value === 'stat' ? { days: '' } : {}), ...(event.target.value === 'PRN' || event.target.value === 'As directed' ? { quantity: '' } : {}) })}><option value="">Select</option>{prescriptionFrequencies.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Field>
    <Field label="Days" aria-label={`Days ${index + 1}`} type="number" min="1" max="365" step="1" value={row.days} disabled={row.frequency === 'stat'} required={row._structured && row.frequency !== 'stat'} onChange={event => change({ days: event.target.value })} />
    {needsQuantity && <div className="rx-manual-supply"><Field label="Supply quantity" aria-label={`Supply quantity ${index + 1}`} type="number" min="1" max="1000000000" step="1" value={quantity} required onChange={event => change({ quantity: event.target.value, _structured: true })} hint="Stock units to supply, for example bottles or tubes." /></div>}
    <div className="rx-line-tools"><div className="rx-line-summary"><output className="rx-supply-summary" aria-label={`Total supply for medicine ${index + 1}`}>{totalText}</output>{canDispense && <><label className="rx-dispense-now" title={!row.medicine_id ? 'Select a master medicine to dispense from OHC stock.' : maximum < 1 ? 'Enter a prescription quantity and check the remaining balance and usable stock.' : undefined}><input type="checkbox" checked={!!row.dispense_on_save} disabled={disabled || (!row.dispense_on_save && (!row.medicine_id || maximum < 1))} onChange={event => onChange({ dispense_on_save: event.target.checked, dispense_quantity: '' })} /><span>Dispense now from OHC stock</span></label>{row.dispense_on_save && <div className="rx-partial-dispense"><label htmlFor={`${id}-give`}>Give now</label><input id={`${id}-give`} aria-label={`Give now for medicine ${index + 1}`} aria-describedby={`${id}-give-hint`} aria-invalid={row.dispense_quantity !== '' && !validGive} type="number" min="1" max={maximum} step="1" required disabled={disabled} value={row.dispense_quantity} onChange={event => onChange({ dispense_quantity: event.target.value })} /><small id={`${id}-give-hint`}>{maximum > 0 ? `Max ${maximum}${validGive ? ` · ${remaining - give} pending` : ''}` : 'No stock or balance available'}</small></div>}</>}</div><div className="rx-direction-actions">
      <Button variant="secondary" aria-label={`Instructions ${index + 1}`} aria-expanded={expanded} aria-controls={expanded ? `${id}-instructions` : undefined} onClick={() => setExpanded(value => !value)}><SlidersHorizontal size={15} aria-hidden="true" />Instructions</Button>
      {row.medicine_id && <>{preference?.directions && <Button variant="secondary" aria-label={`Use saved directions for medicine ${index + 1}`} onClick={() => onReview('apply', row, medicine)}><ClipboardCheck size={15} aria-hidden="true" />Use saved directions</Button>}<Button variant="ghost" className="rx-save-directions" title="Save these directions for future prescriptions" aria-label={`Save directions for medicine ${index + 1}`} disabled={!validDirections(row) || !medicine} onClick={() => onReview('save', row, medicine)}><ClipboardCheck size={15} aria-hidden="true" />Save directions</Button></>}
    </div></div>
    {((row.id && !row._structured) || row.directions_reviewed) && <div className="rx-line-feedback">{row.id && !row._structured && <small>Existing prescription · dose not recorded</small>}{row.directions_reviewed && <small><Check size={12} aria-hidden="true" />Saved directions reviewed</small>}</div>}
    {expanded && <div id={`${id}-instructions`} className="rx-line-instructions"><Field label={`Directions for medicine ${index + 1}`} multiline rows={2} maxLength={1000} value={row.instructions} onChange={event => change({ instructions: event.target.value })} hint="Timing, food instructions or as-needed limits for this visit." /></div>}</>}
  </div>;
}

export function PrescriptionEditor({ api, rows, onChange, disabled, onBusyChange, canDispense = false, suppliedById = {} }) {
  const [query, setQuery] = useState(''), [catalogue, setCatalogue] = useState({}), [favouritesOnly, setFavouritesOnly] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [review, setReview] = useState(null), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [added, setAdded] = useState(null), [retry, setRetry] = useState(0);
  const mounted = useRef(true), lock = useRef(false), loaded = useRef(new Set()), editor = useRef(null);
  const [adding, setAdding] = useState(() => rows.length === 0), [pickerFocus, setPickerFocus] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const cacheResults = useCallback(items => setCatalogue(old => ({ ...old, ...Object.fromEntries(items.map(item => [item.id, { ...item, preference: (old[item.id]?.preference?.version || 0) > (item.preference?.version || 0) ? old[item.id].preference : item.preference }])) })), []);
  useEffect(() => {
    const ids = [...new Set(rows.map(row => row.medicine_id).filter(Boolean))];
    for (const id of ids) if (!loaded.current.has(id) && !catalogue[id]) {
      loaded.current.add(id);
      api.request(`${base}/medicines/${id}`).then(item => { if (mounted.current && item?.id) cacheResults([item]); }).catch(() => { if (mounted.current) { loaded.current.delete(id); setError('Current medicine details could not be refreshed. Your prescription is kept. Retry before using favourites or saved directions.'); } });
    }
  }, [api, rows, retry, cacheResults, catalogue]);
  const working = value => { setBusy(value); onBusyChange?.(value); };
  async function changePreference(medicine, values) {
    if (lock.current || disabled) return null;
    lock.current = true; working(true); setError('');
    try {
      const preference = await api.patch(`${base}/preferences/${medicine.id}`, { version: medicine.preference?.version || 0, ...values });
      if (!mounted.current) return null;
      const updated = { ...medicine, preference }; cacheResults([updated]);
      setMessage(values.directions ? 'Your reviewed directions are saved. Review them again before using them for another visit.' : preference.favourite ? 'Added to your favourites.' : 'Removed from your favourites.');
      return preference;
    } catch (failure) { if (mounted.current) setError(failure.message); return null; }
    finally { lock.current = false; if (mounted.current) working(false); }
  }
  const favourite = medicine => changePreference(catalogue[medicine.id] || medicine, { favourite: !(catalogue[medicine.id] || medicine).preference?.favourite });
  const select = (medicine, key) => {
    cacheResults([medicine]); setQuery(''); setMessage('');
    if (!key && rows.some(row => row.medicine_id === medicine.id)) { setMessage('This medicine is already in the prescription. Review its existing row.'); return; }
    const masterRoute = medicine.route_of_administration || '', unitRoute = suggestedRouteForUnit(medicine.dose_unit);
    const [value] = editorRows([{ medicine_id: medicine.id, medicine_name: medicine.drug_name_and_dose, brand: '', route_of_administration: masterRoute || unitRoute, _route_source: masterRoute ? 'catalogue' : unitRoute ? 'unit' : '', dose_unit: medicine.dose_unit || '' }]);
    value._structured = true; if (key) value._key = key;
    setAdded(value._key); setAdding(false); onChange(key ? rows.map(row => row._key === key ? value : row) : [...rows, value]);
  };
  const showReview = (mode, row, medicine) => { setConfirmed(false); setError(''); setReview({ mode, key: row._key, row: { ...row }, medicine: catalogue[medicine.id] || medicine, directions: mode === 'apply' ? medicine.preference.directions : directionFields(row) }); };
  return <fieldset ref={editor} className="worker-fieldset rx-prescription" disabled={disabled || busy}><legend className="sr-only">Prescription</legend>
    <div className="rx-prescription-heading"><div><h3><Pill size={18} aria-hidden="true" />Prescription <small>{rows.length ? `${rows.length} medicine${rows.length === 1 ? '' : 's'}` : ''}</small></h3></div>{!adding && <Button variant="secondary" className="rx-add-medicine" onClick={() => { setQuery(''); setMessage(''); setFavouritesOnly(false); setAdded(null); setPickerFocus(true); setAdding(true); }}><Plus size={16} aria-hidden="true" />Add medicine</Button>}</div>
    {rows.map((row, index) => <MedicineRow key={row._key} row={row} index={index} medicine={catalogue[row.medicine_id]} focus={added === row._key} disabled={disabled || busy} canDispense={canDispense} supplied={suppliedById[row.id] || 0} onChange={values => onChange(rows.map(item => item._key === row._key ? { ...item, ...values } : item))} onRemove={() => onChange(rows.filter(item => item._key !== row._key))} onFavourite={favourite} onReview={showReview} />)}
    {adding && <section className="rx-add-picker" aria-label="Add a medicine">
      <MedicineSearch api={api} value={query} onInput={setQuery} onSelect={medicine => select(medicine)} onFavourite={favourite} onResults={cacheResults} disabled={disabled || busy} favouritesOnly={favouritesOnly} onToggleFavourites={() => setFavouritesOnly(value => !value)} autoFocus={pickerFocus} />
      <div className="rx-add-picker-actions"><Button variant="ghost" onClick={() => { const [row] = editorRows([{ medicine_name: query.trim() }]); setAdded(row._key); onChange([...rows, row]); setQuery(''); setAdding(false); }}>Add unlisted medicine</Button><Button variant="ghost" onClick={() => { setAdding(false); setQuery(''); requestAnimationFrame(() => editor.current?.querySelector('.rx-add-medicine')?.focus()); }}>Cancel</Button></div>
    </section>}
    <Notice>{error}</Notice>{error && <Button variant="ghost" onClick={() => { loaded.current.clear(); setError(''); setRetry(value => value + 1); }}>Retry medicine list</Button>}{message && <p className="rx-prescription-message" role="status">{message}</p>}
    <p className="rx-prescription-note">Stock stays unchanged by default. Selected medicines open a separate, reviewable OHC dispensing step after saving.</p>
    {review && <div onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter' && ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)) event.preventDefault(); }}><RecordDialog title={review.mode === 'apply' ? 'Review saved directions' : 'Save directions'} description={review.row.medicine_name} trapFocus busy={busy} onClose={() => setReview(null)}>
      <p>{review.mode === 'apply' ? 'Check these personal directions for this worker and this visit. Applying replaces directions in this row only.' : 'Save these directions for your own future use. This medicine will also be added to your favourites. Review again before reuse.'}</p>
      {review.mode === 'apply' && <details className="clinical-reference"><summary>Current directions in this visit</summary><DirectionSummary row={review.row} /></details>}
      <DirectionSummary row={{ ...review.directions, _structured: true }} />
      <label className="rx-review-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I have reviewed these directions{review.mode === 'apply' ? ' for this visit' : ' for reuse'}.</label>
      <Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" disabled={busy} onClick={() => setReview(null)}>Keep current prescription</Button><Button disabled={!confirmed || busy} onClick={async () => {
        if (review.mode === 'save') { if (await changePreference(review.medicine, { favourite: true, directions: review.directions, reviewed: true })) setReview(null); }
        else { const existing = rows.find(row => row._key === review.key); if (existing) onChange(rows.map(row => row._key === review.key ? { ...row, ...review.directions, _route_source: 'reviewed', _structured: true, saved_directions_version: review.medicine.preference.version, directions_reviewed: true } : row)); setReview(null); setMessage('Saved directions applied to this row. The OPD has not been saved.'); }
      }}>{review.mode === 'apply' ? 'Use these directions' : 'Save reviewed directions'}</Button></div>
    </RecordDialog></div>}
  </fieldset>;
}
