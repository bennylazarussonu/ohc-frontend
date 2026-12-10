import { useDraftWording } from './wording-context.jsx';
import { Activity, ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { Button, Field } from './components.jsx';
import { ExaminationWording } from './examination-wording.jsx';
import { renewalMeasurements } from './clinical-examination-fields.jsx';


export function RenewalExaminationFields({ findings = {}, visionActions, onAssessmentChange }) {
  const text = useDraftWording();
  const [normalRemarks] = useState(() => text('renewal.remarks'));
  const [deferredRemarks] = useState(() => text('renewal.deferred'));
  const [remarks,setRemarks]=useState(findings.remarks || (onAssessmentChange ? normalRemarks : ''));
  const [assessment,setAssessment]=useState('');
  const changeAssessment=value=>{setAssessment(value);onAssessmentChange?.(value);if(value==='Fit')setRemarks(old=>old.split('\n').filter(line=>line!==deferredRemarks).join('\n'));};
  const blood = findings.blood ? findings.blood.group + (findings.blood.rh_factor === 'POSITIVE' ? '+' : '-') : '';
  return <div className="renewal-assessment-layout"><section className="fcacc-assessment-block"><h3><ClipboardCheck size={17} aria-hidden="true" />Examination &amp; remarks</h3><div className="renewal-notes-fields">
    <ExaminationWording label="General condition" name="general_condition" defaultValue={findings.general_condition || ''} />
    <div><Field label="Remarks" name="remarks" multiline rows={3} maxLength={5000} value={remarks} onChange={event=>setRemarks(event.target.value)} /><div className="exam-wording-field-actions"><Button variant="ghost" disabled={assessment==='Unfit'||(!!remarks.trim()&&remarks!==normalRemarks)} onClick={()=>setRemarks(normalRemarks)}>Normal wording</Button>{onAssessmentChange && <Button variant="secondary" onClick={()=>{changeAssessment('Unfit');setRemarks(old=>!old.trim()||old===normalRemarks?deferredRemarks:old.includes(deferredRemarks)?old:old+'\n'+deferredRemarks);}}>Unfit wording</Button>}</div><p className="section-note">Suggested wording—review and edit it to match the examination.</p></div>
    {assessment && <><Field label="Renewal assessment" name="renewal_assessment" value={assessment} onChange={event=>changeAssessment(event.target.value)}><option value="Unfit">Unfit — defer renewal</option><option value="Fit">Fit — proceed after review</option></Field>{assessment==='Unfit' && <p className="section-note" role="status">Renewal is deferred. Existing ID validity is unchanged. These notes remain a draft; this screen does not save an Unfit outcome.</p>}</>}
  </div></section><section className="fcacc-assessment-block"><h3><Activity size={17} aria-hidden="true" />Current observations</h3><div className="fcacc-measurement-fields">
    {renewalMeasurements.map(([key, label, max]) => <Field key={key} name={key} label={label} type="number" min="0.1" max={max} step="0.1" required defaultValue={findings[key] ?? ''} />)}
  </div><div className="renewal-test-fields"><Field label="Blood group" name="exam_blood" defaultValue={blood} hint="A known blood group is kept when this is left unrecorded."><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => <option key={group}>{group}</option>)}</Field>
    <Field label="Vertigo test" name="vertigo_test_passed" defaultValue={findings.vertigo_test_passed || ''} required><option value="">Select test status</option><option>Passed</option><option>Failed</option><option>Not Done</option></Field>
  </div>{visionActions}</section></div>;
}
