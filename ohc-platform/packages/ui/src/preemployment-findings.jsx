import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck, PencilLine, RotateCcw, Trash2 } from 'lucide-react';
import { Button, Field } from './components.jsx';
import './preemployment-findings.css';

import { useDraftWording } from './wording-context.jsx';
import { wordingDefaults } from './wording-library.js';

export const unfitReasonTemplate = wordingDefaults['preemployment.unfit.reason_for_certificate_refusal'];
export function PreemploymentFindings({ fields, findings = {}, fitness, editable, prefillNormal = false, onDraftChange, onReset }) {
  const text = useDraftWording();
  const [wording] = useState(() => Object.fromEntries(fields.map(([key]) => [key, text('preemployment.normal.' + key)])));
  const [unfitWording] = useState(() => Object.fromEntries(['clinical_impression', 'final_recommendation', 'physical_fitness', 'reason_for_certificate_refusal'].map(key => [key, text('preemployment.unfit.' + key)])));
  const [values, setValues] = useState(() => Object.fromEntries(fields.map(([key]) => [key, findings[key] || (editable && prefillNormal ? wording[key] || '' : '')])));
  const previousFitness = useRef(fitness);
  useEffect(()=>{
    if(previousFitness.current===fitness)return;
    const previous=previousFitness.current;previousFitness.current=fitness;
    if(!editable)return;
    setValues(old=>Object.fromEntries(Object.entries(old).map(([key,value])=>[key,
      fitness==='Unfit' && Object.hasOwn(unfitWording,key) && value===wording[key] ? '' :
      previous==='Unfit' && fitness!=='Unfit' && value===unfitWording[key] ? '' : value])));
    onDraftChange?.();
  },[fitness,editable,onDraftChange,wording,unfitWording]);
  const change = (key, value) => { setValues(old => ({ ...old, [key]: value })); onDraftChange?.(); };
  return <section className="preemployment-findings" aria-label="Medical examination findings">
    {editable && <div className="exam-wording-toolbar"><div><strong>Examination findings</strong><p className="section-note">Standard wording is pre-filled. Review and edit every finding before declaring fitness.</p></div><div className="exam-wording-toolbar-actions"><Button variant="secondary" onClick={() => { setValues(old => Object.fromEntries(fields.map(([key]) => [key, old[key]?.trim() ? old[key] : fitness==='Unfit' && Object.hasOwn(unfitWording,key) ? '' : wording[key] || '']))); onDraftChange?.(); }}><ClipboardCheck size={15} aria-hidden="true" />Use normal findings</Button><Button variant="ghost" onClick={() => { if (!window.confirm('Clear all report wording and the fitness decision? Worker details and saved measurements will be kept.')) return; setValues(Object.fromEntries(fields.map(([key]) => [key, '']))); onReset?.(); }}><RotateCcw size={15} aria-hidden="true" />Reset all</Button></div></div>}
    <div className="form-grid">{fields.map(([key, label]) => <div className="exam-wording-field" key={key}>
      <Field name={key} label={label} multiline rows={key === 'physical_examination' ? 6 : ['presentation', 'general_examination', 'respiratory_system'].includes(key) ? 4 : 3} maxLength={key.includes('system') || ['physical_fitness', 'reason_for_certificate_refusal'].includes(key) ? 3000 : 5000} value={values[key]} onChange={event => change(key, event.target.value)} hint={key === 'reason_for_certificate_refusal' ? 'Complete only when declaring Unfit.' : undefined} required={!['observations', 'reason_for_certificate_refusal'].includes(key) || (key === 'reason_for_certificate_refusal' && fitness === 'Unfit')} />
      {editable && wording[key] && !(fitness==='Unfit' && Object.hasOwn(unfitWording,key)) && <div className="exam-wording-field-actions"><Button variant="ghost" className="exam-wording-single" aria-label={`Use wording for ${label}`} onClick={() => change(key, wording[key])}><PencilLine size={13} aria-hidden="true" />Wording shortcut</Button><Button variant="ghost" className="exam-wording-clear" aria-label={`Clear ${label}`} title={`Clear ${label}`} onClick={() => change(key, '')}><Trash2 size={14} aria-hidden="true" /></Button></div>}
      {editable && fitness==='Unfit' && key==='reason_for_certificate_refusal' && <div className="exam-wording-field-actions"><Button variant="secondary" onClick={()=>{setValues(old=>({...old,...Object.fromEntries(Object.entries(unfitWording).map(([field,text])=>[field,!old[field]?.trim() || old[field]===wording[field] ? text : old[field]]))}));onDraftChange?.();}}><PencilLine size={14} aria-hidden="true" />Unfit wording</Button><Button variant="ghost" className="exam-wording-clear" aria-label={`Clear ${label}`} onClick={()=>change(key,'')}><Trash2 size={14} aria-hidden="true" /></Button></div>}
    </div>)}</div>
  </section>;
}
