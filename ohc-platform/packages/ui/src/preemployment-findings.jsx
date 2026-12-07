import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck, PencilLine, RotateCcw, Trash2 } from 'lucide-react';
import { Button, Field } from './components.jsx';
import './preemployment-findings.css';

const wording = {
  // Most frequent wording in the 3,869 legacy pre-employment examinations.
  // The presentation omits the legacy site's address; findings stay editable.
  presentation: 'Individual presented for health-check at the workplace with no significant complaint/s or past illnesses like, epilepsy, mental depression, height phobia, headache,  vertigo,  insomnia, anxiety or drug allergy.',
  general_examination: 'Individual with normal physical appearance, stature & gait. Noted to be adequately hydrated with no fever, pallor, oedema, cyanosis, clubbing, icterus, raised venous pulse or any visible skin lesion. No sign of any communicable/ contagious disease noted.',
  physical_examination: 'Examination of the head eyes, ears, nose and throat revealed no abnormality, as follows.  The pupils were of equal size with no squint or nystagmus and reacting simultaneously to light and accomodation. The external ears were normal, with no otorrhoea. Nose had no inflammed turbinales, polyp or septal deviation.The gums (gingival lining) were normal with proper teeth contour devoid of dentures. No congestion or tonsillitis in throat with no significant lymphadenopathy on the neck.',
  central_nervous_system: 'Conscious, well oriented, coherent with normal speech, emotion, intelligence, and memory. No cranial nerve defect or dysfunction noted.',
  cardiovascular_system: 'Left sided heart with normal, regular, rhythmic heart sounds.',
  respiratory_system: 'Normal chest contour with bilateral equal expansion. Auscultation revealed normal vesicular breath sounds bilaterally, suggestive of good air entry (clear lungs) with no respiratory illness.',
  gastrointestinal_system: 'No tenderness or palpable masses suggestive of nil organomegaly.',
  genitourinary_system: 'Normal genitalia with no hernias or notable tumors.',
  musculoskeletal_system: 'Normal gait and stable stature with no deformity or disability.',
  observations: 'No additional abnormal findings on the examination performed.',
  clinical_impression: 'No clinically significant abnormality identified on the examination performed.',
  final_recommendation: 'Continue routine occupational health surveillance and follow applicable workplace precautions.',
  physical_fitness: 'No functional limitation identified on the examination performed.',
};

export const unfitReasonTemplate = 'Fitness certificate withheld. Clinical reason: [enter examined finding].';
const unfitWording = {
  clinical_impression: 'Occupational fitness requires further assessment in view of the documented findings.',
  final_recommendation: 'Further medical assessment is advised before reconsideration of fitness for these duties.',
  physical_fitness: 'Not fit for the proposed duties at this assessment.',
  reason_for_certificate_refusal: unfitReasonTemplate,
};

export function PreemploymentFindings({ fields, findings = {}, fitness, editable, prefillNormal = false, onDraftChange, onReset }) {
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
  },[fitness,editable,onDraftChange]);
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
