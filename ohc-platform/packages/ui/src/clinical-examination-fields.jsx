import { useDraftWording } from './wording-context.jsx';
import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Button, Field } from './components.jsx';
import { FieldWording } from './field-wording.jsx';
import { ExaminationWording } from './examination-wording.jsx';
import './clinical-capture.css';

export const preemploymentVitals = [
  ['temperature', 'Temperature (°F)', 0.1, 150], ['height', 'Height (cm)', 0.1, 300], ['weight', 'Weight (kg)', 0.1, 500],
  ['pulse', 'Pulse (beats/min)', 0.1, 400], ['systolic', 'Systolic BP (mmHg)', 0.1, 400], ['diastolic', 'Diastolic BP (mmHg)', 0.1, 300],
  ['respiratory_rate', 'Respiratory rate (/min)', 0.1, 150], ['spo2', 'SpO₂ (%)', 0.1, 100],
  ['chest_inspiration', 'Chest inspiration (cm)', 0.1, 250], ['chest_expiration', 'Chest expiration (cm)', 0.1, 250],
];

export const visionFields = [
  ['far_left_wo', 'Distance left without glasses'], ['far_right_wo', 'Distance right without glasses'],
  ['near_left_wo', 'Near left without glasses'], ['near_right_wo', 'Near right without glasses'],
  ['far_left_w', 'Distance left with glasses'], ['far_right_w', 'Distance right with glasses'],
  ['near_left_w', 'Near left with glasses'], ['near_right_w', 'Near right with glasses'],
  ['color_perception', 'Colour perception'], ['without_glasses_diagnosis', 'Without glasses diagnosis'], ['with_glasses_diagnosis', 'With glasses diagnosis'],
];
export const renewalMeasurements = [
  ['pulse', 'Pulse (beats/min)', 400], ['systolic', 'Systolic BP (mmHg)', 400], ['diastolic', 'Diastolic BP (mmHg)', 300],
  ['spo2', 'SpO₂ (%)', 100], ['height', 'Height (cm)', 300], ['weight', 'Weight (kg)', 500],
];

export function VisionFields({ vision = {}, wordingContext, wordingOutcome = 'fit', compact = false, onValuesChange }) {
  const text = useDraftWording();
  const [values, setValues] = useState(() => Object.fromEntries(visionFields.map(([key]) => [key, vision[key] || ''])));
  const previousValues = useRef(values);
  useEffect(() => { if (previousValues.current !== values) { previousValues.current = values; onValuesChange?.(); } }, [values, onValuesChange]);
  const [replacement, setReplacement] = useState(null);
  const replacementRef = useRef(null);
  useEffect(() => { if (replacement) replacementRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [replacement]);
  const applyUpdates = updates => {
    if (Object.entries(updates).some(([key, value]) => values[key].trim() && values[key].trim() !== value)) { setReplacement(updates); return; }
    setValues(old => ({ ...old, ...updates })); setReplacement(null);
  };
  const normalShortcut = suffix => applyUpdates({ [`far_right_${suffix}`]: '6/6', [`far_left_${suffix}`]: '6/6', [`near_right_${suffix}`]: 'N6', [`near_left_${suffix}`]: 'N6', ...(suffix === 'wo' ? { color_perception: 'Normal' } : {}) });
  const visionNote = suffix => {
    const keys = [`far_right_${suffix}`, `far_left_${suffix}`, `near_right_${suffix}`, `near_left_${suffix}`];
    return keys.every(key => values[key].trim()) ? text('vision.note', { distance_right: values[keys[0]].trim(), distance_left: values[keys[1]].trim(), near_right: values[keys[2]].trim(), near_left: values[keys[3]].trim() }) : '';
  };

  const apply = (keys, value) => {
    applyUpdates(Object.fromEntries(keys.map(key => [key, value])));
  };
  const input = key => {
    const label = visionFields.find(([name]) => name === key)[1];
    if (key.includes('diagnosis')) return <FieldWording wordingKey={wordingContext ? `${wordingContext}${wordingContext === 'preemployment' ? '.' + wordingOutcome : ''}.${key}` : undefined} readings={['far_right_', 'far_left_', 'near_right_', 'near_left_'].map(prefix => values[prefix + (key === 'without_glasses_diagnosis' ? 'wo' : 'w')])} key={key} name={key} label={label} multiline rows={3} maxLength={1000} value={values[key]} contextKey={visionNote(key === 'without_glasses_diagnosis' ? 'wo' : 'w')} shortcuts={[{ label: 'Use entered readings', value: visionNote(key === 'without_glasses_diagnosis' ? 'wo' : 'w') }]} wordingHint="Wording uses this result's entered distance and near readings only. Review before applying." onChange={value => { setReplacement(null); setValues(old => ({ ...old, [key]: value })); }} />;
    return <Field key={key} name={key} label={label} value={values[key]} onChange={event => { setReplacement(null); setValues(old => ({ ...old, [key]: event.target.value })); }} required={key.endsWith('_wo') || key === 'color_perception'} maxLength={key === 'color_perception' ? 200 : 30} />;
  };
  const pair = (title, right, left, action) => <div className="capture-vision-row"><strong>{title}</strong>{input(right)}{input(left)}{action && <div className="capture-vision-row-actions">{action}</div>}</div>;
  const heading = <div className="capture-vision-columns" aria-hidden="true"><span>Test</span><span>Right eye</span><span>Left eye</span><span>Tested result</span></div>;
  const replacementNotice = replacement && <div ref={replacementRef} className="capture-replace" role="status"><p>A different result is already entered. Review these replacements before applying:</p><ul>{Object.entries(replacement).map(([key, value]) => <li key={key}>{visionFields.find(([name]) => name === key)[1]}: {values[key] || '—'} → {value}</li>)}</ul><div className="worker-actions"><Button variant="secondary" onClick={() => setReplacement(null)}>Keep current results</Button><Button onClick={() => { setValues(old => ({ ...old, ...replacement })); setReplacement(null); }}>Replace results</Button></div></div>;
  if (compact) return <div className="preemp-combined-vision">
    <div className="preemp-section-heading"><h3>Vision</h3>{input('color_perception')}</div>
    {replacementNotice}
    <div className="preemp-vision-panels">{[['wo','Without glasses'],['w','With glasses · if tested']].map(([suffix,title]) => <section key={suffix} className="preemp-vision-panel" aria-label={`Vision ${suffix === 'wo' ? 'without' : 'with'} glasses`}>
      <div className="preemp-section-heading"><h4>{title}</h4><Button variant="secondary" aria-label={`Tested ${suffix === 'wo' ? 'without' : 'with'} glasses: normal vision`} onClick={() => normalShortcut(suffix)}><Check size={14} aria-hidden="true" />Tested: normal</Button></div>
      <div className="preemp-vision-labels" aria-hidden="true"><span>Test</span><span>Right eye</span><span>Left eye</span></div>
      {pair('Distance',`far_right_${suffix}`,`far_left_${suffix}`)}{pair('Near',`near_right_${suffix}`,`near_left_${suffix}`)}
      {input(suffix === 'wo' ? 'without_glasses_diagnosis' : 'with_glasses_diagnosis')}
      {suffix === 'w' && <p className="section-note">Enter all four corrected results or leave all four blank.</p>}
    </section>)}</div>
  </div>;
  return <div className="capture-vision-fields">
    {replacementNotice}
    <section className="capture-vision-matrix" aria-label="Vision without glasses"><div className="capture-vision-heading"><h3>Without glasses</h3><Button variant="secondary" aria-label="Tested without glasses: normal vision" onClick={() => normalShortcut('wo')}><Check size={14} aria-hidden="true" />Tested: normal</Button><span className="section-note">6/6 · N6 · Normal colour</span></div>{heading}
      {pair('Distance','far_right_wo','far_left_wo',<Button variant="secondary" aria-label="Tested: both eyes 6/6" onClick={() => apply(['far_right_wo','far_left_wo'],'6/6')}><Check size={14} aria-hidden="true" />Tested: 6/6</Button>)}
      {pair('Near','near_right_wo','near_left_wo',<Button variant="secondary" aria-label="Tested: both eyes N6" onClick={() => apply(['near_right_wo','near_left_wo'],'N6')}><Check size={14} aria-hidden="true" />Tested: N6</Button>)}
      <div className="capture-vision-row capture-vision-colour"><strong>Colour</strong>{input('color_perception')}<div className="capture-vision-row-actions"><Button variant="secondary" aria-label="Tested: normal colour perception" onClick={() => apply(['color_perception'],'Normal')}><Check size={14} aria-hidden="true" />Tested: normal</Button><Button variant="ghost" onClick={() => apply(['color_perception'],'Not tested')}>Not tested</Button></div></div>
      <p className="section-note">Distance: e.g. 6/6 or 6/9 · Near: e.g. N6 or N8. Use shortcuts only after testing.</p>
    </section>
    <details className="clinical-reference" open={Object.entries(vision).some(([key,value]) => key.endsWith('_w') && value) || undefined}><summary>With glasses · if tested</summary><div className="capture-shortcuts"><Button variant="secondary" aria-label="Tested with glasses: normal vision" onClick={() => normalShortcut('w')}><Check size={14} aria-hidden="true" />Tested: normal</Button><span className="section-note">6/6 distance · N6 near · Both eyes</span></div><div className="capture-vision-matrix">{heading}{pair('Distance','far_right_w','far_left_w')}{pair('Near','near_right_w','near_left_w')}</div><p className="section-note">Enter all four corrected results or leave all four blank.</p></details>
    <details className="clinical-reference"><summary>Vision notes</summary><div className="form-grid">{input('without_glasses_diagnosis')}{input('with_glasses_diagnosis')}</div></details>
  </div>;
}

export function RenewalFields({ findings = {} }) {
  const blood = findings.blood ? findings.blood.group + (findings.blood.rh_factor === 'POSITIVE' ? '+' : '-') : '';
  return <><div className="form-grid clinical-findings"><ExaminationWording label="General condition" name="general_condition" defaultValue={findings.general_condition || ''} /></div><div className="form-grid clinical-measurements">
    {renewalMeasurements.map(([key, label, max]) => <Field key={key} name={key} label={label} type="number" min="0.1" max={max} step="0.1" required defaultValue={findings[key] ?? ''} />)}</div><div className="form-grid clinical-findings">
    <Field label="Blood group" name="exam_blood" defaultValue={blood} hint="An unrecorded result does not erase a known worker blood group."><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => <option key={group}>{group}</option>)}</Field>
    <Field label="Vertigo test" name="vertigo_test_passed" defaultValue={findings.vertigo_test_passed || ''} required><option value="">Select test status</option><option>Passed</option><option>Failed</option><option>Not Done</option></Field>
    <Field label="Remarks" name="remarks" multiline rows={3} maxLength={5000} defaultValue={findings.remarks || ''} />
  </div></>;
}

export function renewalFindings(form, vision) {
  const data = new FormData(form);
  const blood = data.get('exam_blood');
  return {
    general_condition: data.get('general_condition'), remarks: data.get('remarks'), vertigo_test_passed: data.get('vertigo_test_passed'),
    ...Object.fromEntries(renewalMeasurements.map(([key]) => [key, data.get(key) ? Number(data.get(key)) : null])),
    blood: blood ? { group: blood.slice(0, -1), rh_factor: blood.endsWith('+') ? 'POSITIVE' : 'NEGATIVE' } : null,
    vision,
  };
}
