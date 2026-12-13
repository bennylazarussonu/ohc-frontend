import { documentWording } from './wording-library.js';
import { Notice } from './components.jsx';
import { ReportLetterhead } from './organisation-letterhead.jsx';
import { bloodLabel, dateOnly } from './worker-fields.jsx';
import { renewalMeasurements } from './clinical-examination-fields.jsx';
import { ReviewDetails, ReviewNote, ReviewSection, ReviewVitals, ReviewVision, ReviewWorker } from './clinical-review.jsx';

export function RenewalReview({ record, organisation, preview, letterhead }) {
  const worker = record.worker, findings = record.findings;
  return <>
    <div className="fcacc-review-letterhead"><ReportLetterhead letterhead={letterhead} organisation={organisation} /></div>
    <p className="fcacc-review-document-title">{documentWording(record, 'report.renewal.title', 'ID Renewal')}</p>
    {record.data_context === 'classroom' && <p className="clinical-saved-outcome">Generated readings · Sample record</p>}
    {record.review_flags?.length > 0 && <Notice>Corrected findings require review: {record.review_flags.join('; ')}.</Notice>}
    {worker.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Another worker has this number. Verify identity before using this renewal.</Notice>}
    <ReviewSection id="worker" title="Worker details"><ReviewWorker worker={worker} /><ReviewDetails rows={[
      ['Employee ID', worker.employee_id], ['Father’s Name', worker.fathers_name], ['Aadhaar', worker.aadhar_no],
      ['Date of birth', worker.dob ? dateOnly(worker.dob) : ''], ['Residence', worker.residence],
      ['Identification marks', worker.identification_marks?.join('; ')],
    ]} /></ReviewSection>
    <ReviewSection id="observations" title="Current observations"><ReviewVitals rows={renewalMeasurements.map(([key, label]) => [label, findings[key]])} /><ReviewNote label="Blood group">{bloodLabel(findings.blood)}</ReviewNote><ReviewNote label="Vertigo test">{findings.vertigo_test_passed}</ReviewNote></ReviewSection>
    <ReviewSection id="examination" title="Examination & renewal"><ReviewDetails rows={[
      ['Previous renewal', record.previous_renewal_date ? dateOnly(record.previous_renewal_date) : ''],
      ['Previous date source', { system: 'Recorded history', user_recorded: 'Entered legacy history', not_recorded: '—' }[record.previous_renewal_source]],
      ['Renewal date', dateOnly(record.date_of_renewal)], ['Valid through', dateOnly(record.valid_until)],
      ['Performed by', [record.handler?.name, record.handler?.role].filter(Boolean).join(' · ')],
    ]} /><ReviewNote label="General condition">{findings.general_condition}</ReviewNote><ReviewNote label="Remarks">{findings.remarks}</ReviewNote></ReviewSection>
    <ReviewSection id="vision" title="Vision Examination"><ReviewVision vision={findings.vision} /></ReviewSection>
    {record.certification && <ReviewSection id="certification" title="Doctor certification" icon="examination"><ReviewDetails rows={[
      ['Doctor', record.examiner?.name], ['Qualification', record.examiner?.qualification], ['Designation', record.examiner?.designation],
      ['Registration No.', record.examiner?.regn_no], ['Assessment', record.certification.assessment], ['Certified on', dateOnly(record.certification.certified_on)],
    ]} /><ReviewNote label="Certification statement">{record.certification.statement}</ReviewNote></ReviewSection>}
    {!preview && <p className="clinical-saved-outcome" role="status">Renewal {record.number} saved · Valid through {dateOnly(record.valid_until)}</p>}
  </>;
}
