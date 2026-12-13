import { useDraftWording } from './wording-context.jsx';
import { Activity, ClipboardCheck, Eye } from 'lucide-react';
import { contradictsOutcome } from './frequent-wording-library.js';
import { useRef, useState } from 'react';
import { Field } from './components.jsx';
import { renewalMeasurements } from './clinical-examination-fields.jsx';
import { FieldWording } from './field-wording.jsx';

export function RenewalExaminationFields({ findings = {}, vision, visionReviewed, visionActions, onAssessmentChange, onDraftChange }) {
  const text = useDraftWording();
  const [templates] = useState(() => ({ general: text('examination.general'), normal: text('renewal.remarks'), deferred: text('renewal.deferred') }));
  const [general, setGeneral] = useState(findings.general_condition || templates.general);
  const [remarks, setRemarks] = useState(findings.remarks || (onAssessmentChange ? templates.normal : ''));
  const [assessment, setAssessment] = useState('');
  const applied = useRef({});
  const changeAssessment = value => {
    setAssessment(value); onAssessmentChange?.(value);
    if (applied.current.general === general && contradictsOutcome(general, value)) setGeneral('');
    if (applied.current.remarks === remarks && contradictsOutcome(remarks, value)) setRemarks('');
    if (value === 'Fit') setRemarks(old => old.split('\n').filter(line => line !== templates.deferred).join('\n'));
  };
  const deferredRemarks = !remarks.trim() || remarks === templates.normal ? templates.deferred : remarks.includes(templates.deferred) ? remarks : remarks + '\n' + templates.deferred;
  const blood = findings.blood ? findings.blood.group + (findings.blood.rh_factor === 'POSITIVE' ? '+' : '-') : '';
  return <><div className="renewal-assessment-layout">
    <section className="fcacc-assessment-block renewal-observations"><h3><Activity size={17} aria-hidden="true" />Current observations</h3><div className="fcacc-measurement-fields">
      {renewalMeasurements.map(([key, label, max]) => <Field key={key} name={key} label={label} type="number" min="0.1" max={max} step="0.1" required defaultValue={findings[key] ?? ''} />)}
    </div><div className="renewal-test-fields"><Field label="Blood group" name="exam_blood" defaultValue={blood} hint="A known blood group is kept when this is left unrecorded."><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => <option key={group}>{group}</option>)}</Field>
      <Field label="Vertigo test" name="vertigo_test_passed" defaultValue={findings.vertigo_test_passed || ''} required><option value="">Select test status</option><option>Passed</option><option>Failed</option><option>Not Done</option></Field>
    </div></section>
    <section className="fcacc-assessment-block renewal-vision-section" aria-label="Vision examination"><div className="renewal-vision-heading"><h3><Eye size={18} aria-hidden="true" />Vision examination</h3><span className={`renewal-vision-status ${vision && visionReviewed ? 'is-reviewed' : ''}`} role="status">{!vision ? 'Pending' : visionReviewed ? 'Reviewed' : visionReviewed === false ? 'Review required' : 'Saved results'}</span>{visionActions}</div>
      {vision ? <div className="renewal-vision-summary"><table><caption className="sr-only">Current vision readings</caption><thead><tr><th>Test</th><th>Right eye</th><th>Left eye</th></tr></thead><tbody>{[['Distance · without glasses','far_right_wo','far_left_wo'],['Near · without glasses','near_right_wo','near_left_wo'],['Distance · with glasses','far_right_w','far_left_w'],['Near · with glasses','near_right_w','near_left_w']].map(([label,right,left]) => <tr key={right}><th>{label}</th><td>{vision[right] || '—'}</td><td>{vision[left] || '—'}</td></tr>)}</tbody></table><p className="section-note">Colour perception: <strong>{vision.color_perception || '—'}</strong>{visionReviewed === false && ' · Review these readings for this examination.'}</p></div> : <p className="section-note">Enter distance, near vision and colour perception for this examination.</p>}
    </section>
    <section className="fcacc-assessment-block renewal-notes"><div className="renewal-notes-heading"><h3><ClipboardCheck size={17} aria-hidden="true" />Examination &amp; remarks</h3></div>
      <div className="renewal-notes-fields"><FieldWording wordingKey="renewal.general_condition" wordingOutcome={assessment} label="General condition" name="general_condition" multiline rows={2} maxLength={3000} required value={general} onChange={setGeneral} onApplied={(value, frequent) => { applied.current.general = frequent ? value : undefined; onDraftChange?.(); }} shortcuts={[{ label: 'Use standard wording', value: templates.general }]} />
        <FieldWording wordingKey="renewal.remarks" wordingOutcome={assessment} label="Remarks" name="remarks" multiline rows={2} maxLength={5000} value={remarks} onChange={setRemarks} onApplied={(value, frequent) => { applied.current.remarks = frequent ? value : undefined; onDraftChange?.(); }} contextKey={assessment} shortcuts={[
          { label: 'Normal wording', value: templates.normal, disabled: assessment === 'Unfit' },
          ...(onAssessmentChange ? [{ label: 'Unfit wording', value: deferredRemarks, disabled: assessment !== 'Unfit' }] : []),
        ]} wordingHint={onAssessmentChange ? 'Choose the renewal assessment on the examination form. Wording changes only these remarks.' : undefined} />
        {onAssessmentChange && <Field label="Renewal assessment" name="renewal_assessment" value={assessment} onChange={event => changeAssessment(event.target.value)}><option value="" disabled>Select assessment</option><option value="Fit">Fit - proceed after review</option><option value="Unfit">Unfit - defer renewal</option></Field>}
        {assessment === 'Unfit' && <p className="section-note renewal-deferred-note" role="status">Renewal is deferred. Existing ID validity is unchanged. These notes remain a draft; this screen does not save an Unfit outcome.</p>}
      </div>
    </section>
  </div></>;
}
