import { useDraftWording } from './wording-context.jsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Accessibility, Check, Focus, Pencil, Plus, RotateCcw, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { Button, Field, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import './clinical-capture.css';
import { bodyRegionLabel, bodySiteOptions, bodyMarkDescription, bodyViewLabels } from './body-anatomy.js';
import { bodyLocationLabel } from './body-location-language.js';
export { bodyRegionLabel } from './body-anatomy.js';

let bodyModule;
function warmBodyModel() {
  if (!bodyModule) bodyModule=import('./body-model-engine.js').then(async module => { await module.preloadBodyModel();return module; }).catch(error => {bodyModule=null;throw error;});
  return bodyModule;
}
const types = ['mole', 'scar', 'birthmark', 'tattoo', 'other'];
const parts = ['head', 'chest', 'abdomen', ...['right', 'left'].flatMap(side => ['upper-arm', 'forearm', 'hand', 'thigh', 'shin', 'foot'].map(part => `${side}-${part}`))];
const locations = ['front', 'back'].flatMap(side => parts.map(part => `${side}-${part}`));
const indexMarks = rows => rows.flatMap((row, index) => row.point ? [{ ...row.point, id: row.id, text_index: index, description: row.description, mark_type: row.mark_type || 'other' }] : []);

function BodyMapDialog({ texts, marks, onClose, onApply, active = true }) {
  const text = useDraftWording();
  const [rows, setRows] = useState(() => texts.map((description, index) => {
    const point = marks.find(mark => mark.text_index === index && mark.description === description);
    return { id: point?.id || crypto.randomUUID(), description, point: point || null, mark_type: point?.mark_type || 'other' };
  }));
  const bodyType = 'male';
  const [modelHint, setModelHint] = useState('Tap an area to zoom · drag to rotate'), [manualLocation, setManualLocation] = useState(false);
  const [view, setView] = useState('front'), [point, setPoint] = useState(null), [region, setRegion] = useState(''), [site, setSite] = useState(''), [automaticLocation, setAutomaticLocation] = useState('');
  const [markType, setMarkType] = useState('mole'), [colour, setColour] = useState(''), [size, setSize] = useState(''), [note, setNote] = useState('');
  const [typed, setTyped] = useState(false), [description, setDescription] = useState(''), [error, setError] = useState(''), [editing, setEditing] = useState(null);
  const [modelState, setModelState] = useState('loading');
  const engine = useRef(null), stage = useRef(null), currentRows = useRef(rows);
  const locationArea = useRef(null), descriptionArea = useRef(null);
  const previouslyActive = useRef(active);
  useEffect(() => { currentRows.current = rows; }, [rows]);
  useEffect(() => {
    const reopened = active && !previouslyActive.current;
    previouslyActive.current = active;
    if (!reopened) return;
    setRows(texts.map((description, index) => {
      const point = marks.find(mark => mark.text_index === index && mark.description === description);
      return { id: point?.id || crypto.randomUUID(), description, point: point || null, mark_type: point?.mark_type || 'other' };
    }));
    setPoint(null);setRegion('');setSite('');setAutomaticLocation('');setView('front');setError('');setEditing(null);setTyped(false);setDescription('');setColour('');setSize('');setNote('');setManualLocation(false);setMarkType('mole');
    setModelHint('Tap an area to zoom · drag to rotate');engine.current?.clearSelection();engine.current?.view('front');
  }, [active, texts, marks]);
  useEffect(() => {
    let active = true; const controller = new AbortController();
    warmBodyModel().then(module => module.createBodyModel(stage.current, { signal: controller.signal,
      onFocus: value => { if (active) { setPoint(null); setRegion(value.region);setSite('');setAutomaticLocation(bodyLocationLabel(value.anatomy?.label || bodyRegionLabel(value.region))); setTyped(false); setManualLocation(false); setError(''); setModelHint('Area focused. Tap the exact spot to place the mark.'); } },
      onBlocked: message => { if (active) { setPoint(null); setRegion('');setSite('');setAutomaticLocation(''); engine.current?.clearSelection(); setError(message); } },
      onPick: value => { if (active) { const surface = { ...value };delete surface.anatomy;setPoint(surface); setRegion(value.region);setSite('');setAutomaticLocation(bodyLocationLabel(value.anatomy?.label || bodyRegionLabel(value.region))); setManualLocation(false); setTyped(false); setError(''); setModelHint('Point selected. Choose the mark type and add it.'); } } }))
      .then(instance => { if (!active) { instance.dispose(); return; } engine.current = instance; instance.setMarks(indexMarks(currentRows.current)); setModelState('ready'); })
      .catch(error => { if (active) { console.error('Body map could not start:', error.message); setModelState('unavailable'); } });
    return () => { active = false; controller.abort(); engine.current?.dispose(); engine.current = null; };
    // Keep the model and all unsaved entries alive while editing this dialog.
  }, []);
  useEffect(() => { engine.current?.setMarks(indexMarks(rows)); }, [rows]);
  const generated = bodyMarkDescription({ region, site, markType, colour, size, note, location: automaticLocation }, text('identification.description'));
  const draft = typed ? description.trim() : generated;
  const displayedLocation = automaticLocation || bodyLocationLabel(bodySiteOptions(region).find(value => value.id === site)?.label || bodyRegionLabel(region));
  useLayoutEffect(() => {
    if (!active) return;
    for (const ref of [locationArea, descriptionArea]) {
      const field=ref.current;
      if (field) { field.style.height='auto';field.style.height=`${field.scrollHeight + field.offsetHeight - field.clientHeight}px`; }
    }
  }, [displayedLocation, draft, active]);
  const chooseView = value => { setView(value); setPoint(null); setRegion('');setSite('');setAutomaticLocation('');setTyped(false); setError(''); setModelHint('Tap an area to zoom · drag to rotate'); engine.current?.view(value); };
  const chooseRegion = value => {
    setRegion(value);setSite('');setAutomaticLocation('');setPoint(null);setManualLocation(true);setTyped(false);setError('');engine.current?.clearSelection();
    if (value) { const surface = value.startsWith('back-') ? 'back' : 'front';setView(surface);engine.current?.view(surface); }
  };
  const add = () => {
    if (!draft || draft.length > 200) { setError('Enter a description of up to 200 characters.'); return; }
    if (rows.length >= 10) { setError('You can record up to 10 identification marks.'); return; }
    setRows(old => [...old.filter(row => !row.noVisible), { id: crypto.randomUUID(), description: draft, mark_type: markType, point: point ? { ...point, region, body_type: bodyType } : null }]);
    setPoint(null); setRegion('');setSite('');setAutomaticLocation(''); setDescription(''); setColour(''); setSize(''); setNote(''); setTyped(false); setError(''); setModelHint('Tap another exact spot, or choose Full body.'); engine.current?.clearSelection();
  };
  return <div onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault(); }}><RecordDialog title="Identification marks" description="Tap an area to zoom in, then tap the exact spot to mark it." wide trapFocus className="body-mark-dialog clinical-compact" onClose={onClose} footer={<div className="body-mark-footer"><span className="section-note">Changes stay in this form until the worker or examination is saved.</span><div className="worker-actions"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => onApply(rows.map(row => row.description), indexMarks(rows))}><Check size={16} aria-hidden="true" />Use {rows.length ? `${rows.length} mark${rows.length === 1 ? '' : 's'}` : 'marks'}</Button></div></div>}>
    <div className="body-mark-layout"><section className="body-map-panel" aria-label="Identification body model"><div className="capture-section-heading"><span className="section-note">Male location guide · covered lower body</span></div><div className="capture-body-views">{['front', 'back', 'left', 'right'].map(value => <button type="button" key={value} aria-pressed={view === value} onClick={() => chooseView(value)}>{bodyLocationLabel(bodyViewLabels[value])}</button>)}</div>
      <div className="capture-body-stage" ref={stage} data-model-state={modelState}>{modelState !== 'ready' && <div className="capture-model-status" role="status">{modelState === 'loading' ? 'Preparing body model…' : '3D is unavailable on this device. Choose the location from the list or type a description.'}</div>}<div className="capture-model-hint" aria-live="polite">{modelHint}</div></div>
      <div className="capture-model-tools"><div><Button variant="secondary" aria-label="Zoom body in" disabled={modelState !== 'ready'} onClick={() => engine.current?.zoom(.77)}><ZoomIn size={16} /></Button><Button variant="secondary" aria-label="Zoom body out" disabled={modelState !== 'ready'} onClick={() => engine.current?.zoom(1.3)}><ZoomOut size={16} /></Button><Button variant="secondary" disabled={modelState !== 'ready'} onClick={() => chooseView('front')}><RotateCcw size={16} aria-hidden="true" />Full body</Button></div><Button variant="secondary" disabled={!point} onClick={() => engine.current?.focus(point)}><Focus size={16} aria-hidden="true" />Focus point</Button></div><p className="section-note capture-body-note">Left and right refer to the worker. Model shape does not represent the worker’s measurements.</p>
    </section><section className="body-mark-entry" aria-label="Mark description">
      <Field label="Location on the body" ref={locationArea} multiline rows={2} value={displayedLocation} onChange={event => { setAutomaticLocation(event.target.value);setManualLocation(true);setTyped(false); }} maxLength={200} placeholder="Tap the exact spot on the body" />
      <details className="capture-manual-location"><summary>Choose location without the map</summary>
        <Field label="Body region" value={region} onChange={event => chooseRegion(event.target.value)}><option value="">Tap the body or choose a location</option>{locations.map(value => <option key={value} value={value}>{bodyLocationLabel(bodyRegionLabel(value))}</option>)}</Field>
        <Field label="Anatomical site" value={site} disabled={!region} onChange={event => { setSite(event.target.value);setAutomaticLocation('');setManualLocation(true); setTyped(false); }}><option value="">Use body region, or specify a site</option>{bodySiteOptions(region).map(value => <option key={value.id} value={value.id}>{bodyLocationLabel(value.label)}</option>)}</Field>
      </details><div className="field"><label>Mark type</label><div className="capture-mark-types">{types.map(value => <button type="button" key={value} aria-pressed={markType === value} onClick={() => { setMarkType(value); setTyped(false); }}>{value.charAt(0).toUpperCase() + value.slice(1)}</button>)}</div></div>
      <details className="capture-mark-extra"><summary>Colour, approximate size or a note</summary><div className="form-grid"><Field label="Colour" value={colour} onChange={event => setColour(event.target.value)} maxLength={30} /><Field label="Approximate size" value={size} onChange={event => setSize(event.target.value)} maxLength={30} placeholder="e.g. 5 mm" /></div><Field label="Landmark / additional detail" placeholder="e.g. 2 cm above the elbow" value={note} onChange={event => setNote(event.target.value)} maxLength={100} /></details>
      <Field label="Description for the worker record" ref={descriptionArea} value={typed ? description : generated} onChange={event => { setTyped(true); setDescription(event.target.value); }} multiline rows={2} maxLength={200} placeholder="Choose a location or type a description." /><div className="worker-actions"><Button onClick={add} disabled={!draft || rows.length >= 10 || (!typed && !point && !manualLocation && modelState === 'ready')}><Plus size={16} aria-hidden="true" />Add mark</Button></div><Notice>{error}</Notice>
      <div className="capture-recorded-marks"><h3>Recorded marks <small>{rows.length}</small></h3>{rows.length ? rows.map((row, index) => <div className="capture-mark-row" key={row.id}><span className="capture-mark-number">{index + 1}</span>{editing === row.id ? <input aria-label={`Description for mark ${index + 1}`} value={row.description} maxLength={200} onChange={event => setRows(old => old.map(value => value.id === row.id ? { ...value, description: event.target.value } : value))} onBlur={() => setEditing(null)} /> : <span>{row.description}</span>}<Button variant="icon" aria-label={`Edit mark ${index + 1}`} onClick={() => setEditing(row.id)}><Pencil size={15} /></Button><Button variant="icon" aria-label={`Remove mark ${index + 1}`} onClick={() => setRows(old => old.filter(value => value.id !== row.id))}><Trash2 size={15} /></Button></div>) : <><p className="section-note">No marks added.</p><Button variant="ghost" onClick={() => setRows([{ id: crypto.randomUUID(), description: 'No visible identification mark found on examination.', point: null, noVisible: true }])}>Examined: no visible identification mark</Button></>}</div>
    </section></div>
  </RecordDialog></div>;
}

export function IdentificationMarksField({ worker, required = false, rows = 2 }) {
  useEffect(() => {
    const run=()=>{warmBodyModel().catch(()=>{});};
    if (window.requestIdleCallback) { const job=window.requestIdleCallback(run,{timeout:1500});return()=>window.cancelIdleCallback(job); }
    const timer=setTimeout(run,300);return()=>clearTimeout(timer);
  },[]);

  const [text, setText] = useState(() => worker.identification_marks?.join('\n') || '');
  const [marks, setMarks] = useState(() => worker.identification_body_marks || []);
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  return <div className="identification-marks-field"><div className="capture-section-heading"><label>Identification marks</label><Button variant="ghost" onPointerEnter={() => warmBodyModel().catch(()=>{})} onFocus={() => warmBodyModel().catch(()=>{})} onClick={() => { setVisited(true);setOpen(true); }}><Accessibility size={16} aria-hidden="true" />Mark on 3D body</Button></div><Field label="Identification marks" name="identification_marks" multiline rows={rows} required={required} maxLength={2009} value={text} onChange={event => {
    const value = event.target.value, lines = value.split('\n').map(line => line.trim()).filter(Boolean);
    setText(value); setMarks(old => old.filter(mark => lines[mark.text_index] === mark.description));
  }} hint="Type a description or use the body map. Existing descriptions stay available." /><input type="hidden" name="identification_body_marks" value={JSON.stringify(marks)} />
  {visited && <div hidden={!open}><BodyMapDialog active={open} texts={text.split('\n').map(line => line.trim()).filter(Boolean)} marks={marks} onClose={() => setOpen(false)} onApply={(descriptions, points) => { if (descriptions.some(value => !value.trim())) return; setText(descriptions.join('\n')); setMarks(points); setOpen(false); }} /></div>}</div>;
}
