import { useDraftWording } from './wording-context.jsx';
import { Activity, ClipboardCheck, ClipboardPlus } from 'lucide-react';
import { useState } from 'react';
import { Button, Field } from './components.jsx';
import { renewalMeasurements } from './clinical-examination-fields.jsx';
import { RenewalWordingDrawer } from './renewal-wording-drawer.jsx';

export function RenewalExaminationFields({ findings = {}, visionActions, onAssessmentChange, onDraftChange }) {
  const text = useDraftWording();
  const [templates] = useState(() => ({ general: text('examination.general'), normal: text('renewal.remarks'), deferred: text('renewal.deferred') }));
  const [general, setGeneral] = useState(findings.general_condition || templates.general);
  const [remarks, setRemarks] = useState(findings.remarks || (onAssessmentChange ? templates.normal : ''));
  const [assessment, setAssessment] = useState(''), [wordingOpen, setWordingOpen] = useState(false);
  const changeAssessment = value => {
    setAssessment(value); onAssessmentChange?.(value);
    if (value === 'Fit') setRemarks(old => old.split('\n').filter(line => line !== templates.deferred).join('\n'));
  };
  const blood = findings.blood ? findings.blood.group + (findings.blood.rh_factor === 'POSITIVE' ? '+' : '-') : '';
  return <><div className="renewal-assessment-layout">
    <section className="fcacc-assessment-block renewal-observations"><h3><Activity size={17} aria-hidden="true" />Current observations</h3><div className="fcacc-measurement-fields">
      {renewalMeasurements.map(([key, label, max]) => <Field key={key} name={key} label={label} type="number" min="0.1" max={max} step="0.1" required defaultValue={findings[key] ?? ''} />)}
    </div><div className="renewal-test-fields"><Field label="Blood group" name="exam_blood" defaultValue={blood} hint="A known blood group is kept when this is left unrecorded."><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => <option key={group}>{group}</option>)}</Field>
      <Field label="Vertigo test" name="vertigo_test_passed" defaultValue={findings.vertigo_test_passed || ''} required><option value="">Select test status</option><option>Passed</option><option>Failed</option><option>Not Done</option></Field>
    </div>{visionActions}</section>
    <section className="fcacc-assessment-block renewal-notes"><div className="renewal-notes-heading"><h3><ClipboardCheck size={17} aria-hidden="true" />Examination &amp; remarks</h3><Button variant="icon" data-renewal-wording-toggle aria-label="Renewal wording shortcuts" title="Wording shortcuts" aria-expanded={wordingOpen} onClick={() => setWordingOpen(true)}><ClipboardPlus size={17} aria-hidden="true" /></Button></div>
      <div className="renewal-notes-fields"><Field label="General condition" name="general_condition" multiline rows={2} maxLength={3000} required value={general} onChange={event => setGeneral(event.target.value)} />
        <Field label="Remarks" name="remarks" multiline rows={2} maxLength={5000} value={remarks} onChange={event => setRemarks(event.target.value)} />
        {onAssessmentChange && <Field label="Renewal assessment" name="renewal_assessment" value={assessment} onChange={event => changeAssessment(event.target.value)}><option value="" disabled>Select assessment</option><option value="Fit">Fit - proceed after review</option><option value="Unfit">Unfit - defer renewal</option></Field>}
        {assessment === 'Unfit' && <p className="section-note renewal-deferred-note" role="status">Renewal is deferred. Existing ID validity is unchanged. These notes remain a draft; this screen does not save an Unfit outcome.</p>}
      </div>
    </section>
  </div><RenewalWordingDrawer open={wordingOpen} values={{ general, remarks, assessment }} templates={templates} allowAssessment={!!onAssessmentChange} onClose={() => setWordingOpen(false)} onApply={draft => {
    setGeneral(draft.general); setRemarks(draft.remarks); setAssessment(draft.assessment);
    onAssessmentChange?.(draft.assessment); onDraftChange?.();
  }} /></>;
}
