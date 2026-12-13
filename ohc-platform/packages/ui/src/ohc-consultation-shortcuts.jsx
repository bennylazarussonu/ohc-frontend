import { useDraftWording } from './wording-context.jsx';
import { useEffect, useId, useRef, useState } from 'react';
import { Bandage, CalendarCheck, Check, ClipboardPlus, Ear, Eye, FlaskConical, Hand, Moon, PersonStanding, Plus, Star, Stethoscope, Sun, Thermometer, Undo2, Wind } from 'lucide-react';
import { Field, Notice } from './components.jsx';
import { Button } from './components/ui/ohc';
import { canAccess } from './access.js';
import { OPDTemplateField } from './opd-template-field.jsx';
import { OHC_DURATIONS, OHC_WORK_LINKS, appendClinicalWording, assessmentWording, complaintWording, orderedComplaintGroups, readShortcutPreferences, shortcutPreferenceKey, updateComplaintWording } from './ohc-consultation-library.js';
import './ohc-consultation-shortcuts.css';

const icons = { body: PersonStanding, wind: Wind, hand: Hand, eye: Eye, sun: Sun, bandage: Bandage, flask: FlaskConical, ear: Ear, moon: Moon, calendar: CalendarCheck, thermometer: Thermometer };
const preferenceEvent = 'ohc:consultation-shortcut-preferences';
const emptyDraft = () => ({ symptoms: [], duration: '', activity: '', lastWording: '' });

function useShortcutPreferences(session) {
  const key = shortcutPreferenceKey(session);
  const [preferences, setPreferences] = useState(() => readShortcutPreferences(key));
  useEffect(() => {
    const refresh = event => { if (event.key === key || event.detail?.key === key) setPreferences(readShortcutPreferences(key)); };
    window.addEventListener('storage', refresh); window.addEventListener(preferenceEvent, refresh);
    return () => { window.removeEventListener('storage', refresh); window.removeEventListener(preferenceEvent, refresh); };
  }, [key]);
  const change = next => {
    setPreferences(next);
    try { localStorage.setItem(key, JSON.stringify({ enabled: next.enabled, site: next.site, favourites: next.favourites })); window.dispatchEvent(new CustomEvent(preferenceEvent, { detail: { key } })); }
    catch { /* Preferences remain usable when browser storage is unavailable. */ }
  };
  return [preferences, change];
}

export function OHCConsultationFields({ api, session, complaint, diagnosis, onComplaintChange, onDiagnosisChange, onTemplate, disabled = false, compact = false, shortcutsOpen: controlledOpen, showShortcutToggle = true, shortcutPanelId, suggestions = true, complaintLabel = 'Presenting Complaint', diagnosisLabel = 'Diagnosis', scope = 'both', showPreview = true, complaintAction, diagnosisAction }) {
  const text = useDraftWording();
  const id = useId();
  const [localShortcutsOpen, setShortcutsOpen] = useState(!compact);
  const shortcutsOpen = controlledOpen ?? localShortcutsOpen;
  const [preferences, setPreferences] = useShortcutPreferences(session);
  const [selected, setSelected] = useState('pain'), [more, setMore] = useState(false), [favouritesOnly, setFavouritesOnly] = useState(false);
  const [drafts, setDrafts] = useState({}), [held, setHeld] = useState(null), [error, setError] = useState('');
  const [assessmentNames, setAssessmentNames] = useState([]), [status, setStatus] = useState('Provisional'), [workLink, setWorkLink] = useState('');
  const [customAssessment, setCustomAssessment] = useState('');
  const [undo, setUndo] = useState(null);
  const current = useRef({ complaint, diagnosis });
  useEffect(() => { current.current = { complaint, diagnosis }; }, [complaint, diagnosis]);
  const enabled = import.meta.env.VITE_OHC_CONSULTATION_SHORTCUTS !== 'false' && preferences.enabled;
  const expanded = enabled && shortcutsOpen;
  const available = orderedComplaintGroups(preferences.site);
  const group = available.find(item => item.id === selected) || available[0];
  const draft = drafts[group.id] || emptyDraft();
  const favourites = available.filter(item => preferences.favourites.includes(item.id));
  const visible = favouritesOnly ? favourites : more ? available : available.slice(0, preferences.site === 'both' ? 5 : 4);
  const clinician = ['ADMIN', 'DOCTOR'].includes(session?.user?.role);
  const canAssess = canAccess(session, 'opd:consult', clinician) || canAccess(session, 'opd:complete', clinician);
  const starred = preferences.favourites.includes(group.id);
  const ignoreFormChange = event => event.stopPropagation();
  const applyValue = (field, next, previousDrafts) => {
    const previous = current.current[field];
    if (next === previous) return;
    setUndo({ field, previous, applied: next, previousDrafts });
    current.current = { ...current.current, [field]: next };
    (field === 'complaint' ? onComplaintChange : onDiagnosisChange)(next);
  };
  const changeComplaint = change => {
    const next = { ...draft, ...change }, wording = complaintWording(next, text);
    const result = updateComplaintWording(complaint, draft.lastWording, wording);
    setError(result.error || '');
    setDrafts(previous => ({ ...previous, [group.id]: { ...next, lastWording: result.error || result.needsReview ? draft.lastWording : wording } }));
    setHeld(result.needsReview ? { groupId: group.id, wording } : null);
    if (result.changed) applyValue('complaint', result.value, drafts);
  };
  const addAssessment = () => {
    const names = [...assessmentNames, ...(customAssessment.trim() ? [customAssessment.trim()] : [])];
    const result = appendClinicalWording(diagnosis, assessmentWording(names, status, workLink, text));
    setError(result.error || '');
    if (result.changed) applyValue('diagnosis', result.value);
  };
  const undoWording = () => {
    if (!undo || current.current[undo.field] !== undo.applied) { setError('Your note has changed. Edit the wording directly; Undo will not replace your changes.'); return; }
    current.current = { ...current.current, [undo.field]: undo.previous };
    (undo.field === 'complaint' ? onComplaintChange : onDiagnosisChange)(undo.previous);
    setUndo(null); setHeld(null); setError('');
    if (undo.field === 'complaint' && undo.previousDrafts) setDrafts(undo.previousDrafts);
  };
  return <>
    {compact && showShortcutToggle && import.meta.env.VITE_OHC_CONSULTATION_SHORTCUTS !== 'false' && <Button variant="ghost" className="compact-shortcut-toggle" aria-expanded={shortcutsOpen} disabled={disabled} onClick={() => setShortcutsOpen(value => !value)}><ClipboardPlus size={15} aria-hidden="true" />{shortcutsOpen ? 'Close wording shortcuts' : 'Wording shortcuts'}</Button>}
    {(!compact || shortcutsOpen) && import.meta.env.VITE_OHC_CONSULTATION_SHORTCUTS !== 'false' && <div id={shortcutPanelId} className="ohc-consultation-shortcut-toolbar">
      <div className="ohc-consultation-shortcut-title"><ClipboardPlus size={17} aria-hidden="true" /><strong>OHC shortcuts</strong><span>For doctor review</span></div>
      <div className="ohc-consultation-shortcut-settings">
        {expanded && <Field label="Shortcut library" value={preferences.site} disabled={disabled} onChange={event => { ignoreFormChange(event); setPreferences({ ...preferences, site: event.target.value }); setMore(false); setHeld(null); }}><option value="both">Both site types</option><option value="construction">Construction</option><option value="chemical">Chemical / manufacturing</option></Field>}
        <Button variant="ghost" aria-pressed={preferences.enabled} disabled={disabled} onClick={() => setPreferences({ ...preferences, enabled: !preferences.enabled })}>{preferences.enabled ? 'Hide shortcuts' : 'Show shortcuts'}</Button>
      </div>
      {expanded && <div className="ohc-consultation-group-row" role="group" aria-label={scope === 'diagnosis' ? 'OHC diagnosis groups' : 'OHC complaint groups'}>
        {visible.map(item => { const Icon = icons[item.icon]; return <Button key={item.id} variant="secondary" aria-pressed={item.id === group.id} disabled={disabled} onClick={() => { setSelected(item.id); setHeld(null); setError(''); }}><Icon size={15} aria-hidden="true" />{item.label}</Button>; })}
        {!favouritesOnly && <Button variant="ghost" disabled={disabled} aria-expanded={more} onClick={() => setMore(!more)}><Plus size={14} aria-hidden="true" />{more ? 'Less' : 'More'}</Button>}
        <Button variant="ghost" disabled={disabled} aria-pressed={favouritesOnly} onClick={() => setFavouritesOnly(!favouritesOnly)}><Star size={14} aria-hidden="true" />My shortcuts</Button>
        {favouritesOnly && !visible.length && <small>No favourites in this library. Turn off My shortcuts to choose a group.</small>}
      </div>}
    </div>}
    {scope !== 'diagnosis' && <div className="ohc-consultation-complaint">
      {expanded && <section className="ohc-consultation-quick-section" aria-label="Complaint shortcuts" onChange={ignoreFormChange}>
        <div className="ohc-consultation-heading"><h3>{group.label}</h3><Button variant="ghost" aria-label={`${starred ? 'Remove' : 'Add'} ${group.label} ${starred ? 'from' : 'to'} my shortcuts`} aria-pressed={starred} disabled={disabled} onClick={() => setPreferences({ ...preferences, favourites: starred ? preferences.favourites.filter(value => value !== group.id) : [...preferences.favourites, group.id] })}><Star size={16} fill={starred ? 'currentColor' : 'none'} aria-hidden="true" /></Button></div>
        <div className="ohc-consultation-chip-row" role="group" aria-label="Reported complaints">{group.complaints.map(name => <Button key={name} variant="secondary" disabled={disabled} aria-pressed={draft.symptoms.includes(name)} onClick={() => changeComplaint({ symptoms: draft.symptoms.includes(name) ? draft.symptoms.filter(value => value !== name) : [...draft.symptoms, name] })}>{draft.symptoms.includes(name) && <Check size={13} aria-hidden="true" />}{name}</Button>)}</div>
        <div className="ohc-consultation-prompt-grid"><Field label="For how long?" value={draft.duration} disabled={disabled} onChange={event => changeComplaint({ duration: event.target.value })}><option value="">Not recorded</option>{OHC_DURATIONS.map(value => <option key={value}>{value}</option>)}</Field><Field label="Started / worsened during" value={draft.activity} disabled={disabled} onChange={event => changeComplaint({ activity: event.target.value })}><option value="">Not recorded</option>{group.activities.map(value => <option key={value}>{value}</option>)}</Field></div>
        {held?.groupId === group.id && <div className="ohc-consultation-held" role="status"><span>Your edited wording is kept.</span><Button variant="secondary" disabled={disabled} onClick={() => {
          const result = appendClinicalWording(complaint, held.wording); setError(result.error || '');
          if (!result.error) { if (result.changed) applyValue('complaint', result.value, drafts); setDrafts(previous => ({ ...previous, [group.id]: { ...draft, lastWording: held.wording } })); setHeld(null); }
        }}>Add selected wording</Button><small>{held.wording}</small></div>}
      </section>}
      {showPreview && <OPDTemplateField suggestions={suggestions} compact={compact} api={api} field="complaint" shortcut={complaintAction} label={complaintLabel} value={complaint} onChange={onComplaintChange} onTemplate={onTemplate} disabled={disabled} />}
    </div>}
    {scope !== 'complaint' && <div className="ohc-consultation-assessment">
      {expanded && <section className="ohc-consultation-quick-section" aria-label="Assessment shortcuts" onChange={ignoreFormChange}>
        <div className="ohc-consultation-heading"><h3><Stethoscope size={16} aria-hidden="true" />Doctor’s assessment</h3></div>
        {canAssess ? <><div className="ohc-consultation-chip-row" role="group" aria-label="Choose an assessment">{group.assessments.map(name => <Button key={name} variant="secondary" disabled={disabled} aria-pressed={assessmentNames.includes(name)} onClick={() => setAssessmentNames(previous => previous.includes(name) ? previous.filter(value => value !== name) : [...previous, name])}>{assessmentNames.includes(name) && <Check size={13} aria-hidden="true" />}{name}</Button>)}</div>
          {assessmentNames.filter(name => !group.assessments.includes(name)).length > 0 && <div className="ohc-consultation-chip-row ohc-consultation-kept-assessments">{assessmentNames.filter(name => !group.assessments.includes(name)).map(name => <Button key={name} variant="secondary" aria-pressed="true" disabled={disabled} aria-label={`Remove ${name} from draft assessment`} onClick={() => setAssessmentNames(previous => previous.filter(value => value !== name))}>{name} ×</Button>)}</div>}
          <Field label="Other assessment" value={customAssessment} maxLength={500} disabled={disabled} onChange={event => setCustomAssessment(event.target.value)} placeholder="Optional diagnosis / symptom assessment" />
          <div className="ohc-consultation-prompt-grid"><Field label="Assessment status" value={status} disabled={disabled} onChange={event => setStatus(event.target.value)}><option>Provisional</option><option>Confirmed</option></Field><Field label="Link to work" value={workLink} disabled={disabled} onChange={event => setWorkLink(event.target.value)}><option value="">Not assessed</option>{OHC_WORK_LINKS.map(value => <option key={value}>{value}</option>)}</Field></div>
          <Button variant="secondary" disabled={disabled || (!assessmentNames.length && !customAssessment.trim())} onClick={addAssessment}><Plus size={15} aria-hidden="true" />Add assessment</Button>
          <small className="ohc-consultation-help">Add after assessment. Complaint choices never assign a diagnosis.</small>
        </> : <p className="ohc-consultation-help">An authorised clinician completes the assessment. Record the worker’s complaint and send the visit for consultation.</p>}
      </section>}
      {showPreview && <OPDTemplateField suggestions={suggestions} compact={compact} api={api} field="diagnosis" shortcut={diagnosisAction} label={diagnosisLabel} value={diagnosis} onChange={onDiagnosisChange} onTemplate={onTemplate} disabled={disabled} />}
    </div>}
    {enabled && (error || undo) && <div className="ohc-consultation-feedback" id={`${id}-feedback`}><Notice>{error}</Notice>{undo && <Button variant="ghost" disabled={disabled} onClick={undoWording}><Undo2 size={14} aria-hidden="true" />Undo last wording</Button>}</div>}
  </>;
}
