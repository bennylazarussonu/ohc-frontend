import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { Button } from './components.jsx';
import './preemployment-findings.css';
import { FieldWording } from './field-wording.jsx';

import { useDraftWording, useDraftFrequentWordings } from './wording-context.jsx';
import { frequentOptions } from './frequent-wording-library.js';
import { wordingDefaults } from './wording-library.js';

export const unfitReasonTemplate = wordingDefaults['preemployment.unfit.reason_for_certificate_refusal'];
export function PreemploymentFindings({ fields, examinationDate, findings = {}, fitness, editable, prefillNormal = false, onDraftChange, onReset }) {
  const text = useDraftWording();
  const library = useDraftFrequentWordings();
  const sourceKey = key => `preemployment.${fitness === 'Unfit' ? 'unfit' : 'fit'}.${key}`;
  const [wording] = useState(() => Object.fromEntries(fields.map(([key]) => [key, text('preemployment.normal.' + key)])));
  const [unfitWording] = useState(() => Object.fromEntries(['clinical_impression', 'final_recommendation', 'physical_fitness', 'reason_for_certificate_refusal'].map(key => [key, text('preemployment.unfit.' + key)])));
  const [values, setValues] = useState(() => Object.fromEntries(fields.map(([key]) => [key, findings[key] || (editable && prefillNormal ? wording[key] || '' : '')])));
  const previousFitness = useRef(fitness);
  const appliedWording = useRef({});
  useEffect(()=>{
    if(previousFitness.current===fitness)return;
    const previous=previousFitness.current;previousFitness.current=fitness;
    if(!editable)return;
    setValues(old=>Object.fromEntries(Object.entries(old).map(([key,value])=>[key,
      Object.hasOwn(unfitWording,key) && appliedWording.current[key]?.fitness===previous && appliedWording.current[key]?.value===value ? '' :
      fitness==='Unfit' && Object.hasOwn(unfitWording,key) && (value===wording[key] || frequentOptions(library, 'preemployment.fit.'+key).some(o=>o.text===value)) ? '' :
      previous==='Unfit' && fitness!=='Unfit' && (value===unfitWording[key] || Object.hasOwn(unfitWording,key) && frequentOptions(library, 'preemployment.unfit.'+key).some(o=>o.text===value)) ? '' : value])));
    onDraftChange?.();
  },[fitness,editable,onDraftChange,wording,unfitWording,library]);
  const change = (key, value) => { setValues(old => ({ ...old, [key]: value })); onDraftChange?.(); };
  return <section className="preemployment-findings" aria-label="Medical examination findings">
    {editable && <div className="exam-wording-toolbar"><div><strong>Examination findings</strong><p className="section-note">Review each finding before declaring fitness. Use its clipboard icon for wording.</p></div><div className="exam-wording-toolbar-actions"><Button variant="ghost" onClick={() => { if (!window.confirm('Clear all report wording and the fitness decision? Worker details and saved measurements will be kept.')) return; setValues(Object.fromEntries(fields.map(([key]) => [key, '']))); onReset?.(); }}><RotateCcw size={15} aria-hidden="true" />Reset all</Button></div></div>}
    <div className="form-grid">{fields.map(([key, label]) => <div className="exam-wording-field" key={key}>
      <FieldWording wordingKey={!fitness && Object.hasOwn(unfitWording, key) ? undefined : sourceKey(key)} examinationDate={examinationDate} name={key} editable={editable} contextKey={fitness} shortcuts={fitness === 'Unfit' && Object.hasOwn(unfitWording, key) ? [{ label: 'Unfit wording', value: unfitWording[key] }] : [{ label: 'Normal wording', value: wording[key] }]} label={label} multiline rows={key === 'physical_examination' ? 6 : ['presentation', 'general_examination', 'respiratory_system'].includes(key) ? 4 : 3} maxLength={key.includes('system') || ['physical_fitness', 'reason_for_certificate_refusal'].includes(key) ? 3000 : 5000} value={values[key]} onChange={value => change(key, value)} onApplied={(value, frequent) => { if (frequent) appliedWording.current[key] = { value, fitness }; else delete appliedWording.current[key]; }} hint={key === 'reason_for_certificate_refusal' ? 'Complete only when declaring Unfit.' : undefined} required={!['observations', 'reason_for_certificate_refusal'].includes(key) || (key === 'reason_for_certificate_refusal' && fitness === 'Unfit')} />
      {editable && <div className="exam-wording-field-actions"><Button variant="ghost" className="exam-wording-clear" aria-label={`Clear ${label}`} title={`Clear ${label}`} onClick={() => change(key, '')}><Trash2 size={14} aria-hidden="true" /></Button></div>}
    </div>)}</div>
  </section>;
}
