import { documentWording } from './wording-library.js';
import { lazy, Suspense, useRef, useState } from 'react';
import { Button, Loading, Notice } from './components.jsx';
import { ReviewNavigation } from './clinical-review.jsx';
import { RenewalReview } from './renewal-review.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { bloodLabel, dateOnly } from './worker-fields.jsx';
import { renewalMeasurements, visionFields } from './clinical-examination-fields.jsx';
import { ReportLetterhead, useLetterhead } from './organisation-letterhead.jsx';
import { RenewalPrintContent, clinicalDocumentPrintStyle } from './clinical-document.jsx';

const ClinicalPrintDialog = lazy(() => import('./clinical-print.jsx').then(module => ({ default: module.ClinicalPrintDialog })));

export function RenewalReportContent({ record, organisation, preview = false, letterhead }) {
  return <section className="certificate-section" aria-label="ID renewal report"><header>{record.data_context === 'classroom' && <p className="clinical-saved-outcome">Generated readings · Sample record</p>}<ReportLetterhead letterhead={letterhead} organisation={organisation} /><h2>{documentWording(record, 'report.renewal.title', 'ID Renewal')} {preview ? 'Preview — Not saved' : `Report · ${record.number}`}</h2></header>
    {record.review_flags?.length > 0 && <Notice>Corrected findings require review: {record.review_flags.join('; ')}.</Notice>}
    {record.worker.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Another worker has this number. Verify identity before using this renewal.</Notice>}
    <dl className="worker-details">{[
      ['Name', record.worker.name], ['Employee ID', record.worker.employee_id || 'Not recorded'], ['Father’s Name', record.worker.fathers_name || 'Not recorded'],
      ['Aadhaar', record.worker.aadhar_no || 'Not recorded'], ['Date of birth', dateOnly(record.worker.dob)], ['Designation', record.worker.designation || 'Not recorded'],
      ['Agency', record.worker.contractor_name || 'Not recorded'], ['Residence', record.worker.residence || 'Not recorded'],
      ['Previous renewal', dateOnly(record.previous_renewal_date)], ['Previous date source', { system: 'Recorded history', user_recorded: 'Entered legacy history', not_recorded: 'Not recorded' }[record.previous_renewal_source]],
      ['Renewal date', dateOnly(record.date_of_renewal)], ['Valid through', dateOnly(record.valid_until)], ['General condition', record.findings.general_condition],
      ...renewalMeasurements.map(([key, label]) => [label, record.findings[key]]), ['Blood group', bloodLabel(record.findings.blood)], ['Vertigo test', record.findings.vertigo_test_passed],
      ['Remarks', record.findings.remarks || 'Not recorded'], ['Performed by', `${record.handler.name} · ${record.handler.role}`],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {record.worker.identification_marks?.length > 0 && <section aria-label="Identification marks"><h3>Identification marks</h3><ol>{record.worker.identification_marks.map((description, index) => <li key={index}>{description}</li>)}</ol></section>}
    <h3>Vision</h3>{record.findings.vision ? <dl className="worker-details">{visionFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{record.findings.vision[key] || 'Not recorded'}</dd></div>)}</dl> : <p>Not Done</p>}
    {record.certification && <section aria-label="Doctor certification"><h3>Doctor certification</h3><p>{record.certification.statement}</p><dl className="worker-details">{[['Doctor',record.examiner?.name],['Qualification',record.examiner?.qualification],['Designation',record.examiner?.designation],['Registration No.',record.examiner?.regn_no],['Assessment',record.certification.assessment],['Certified on',dateOnly(record.certification.certified_on)]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className="section-note">Saved with this renewal. Later profile changes do not replace these details.</p></section>}
    <div className="signed"><p className="signature-line">{documentWording(record, 'report.renewal.worker_signature')}</p><p className="signature-line">{documentWording(record, 'report.renewal.staff_signature')}</p></div>
  </section>;
}

function RenewalReportActions({ preview, busy, onClose, onPrint, onConfirm }) {
  const [reviewed, setReviewed] = useState(false);
  return <div className="clinical-review-footer">
    {preview && <label className="capture-confirm"><input type="checkbox" checked={reviewed} disabled={busy} onChange={event => setReviewed(event.target.checked)} /><span>I have checked these readings against the examination and corrected any differences.</span></label>}
    <div className="worker-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>{preview ? 'Back to form' : 'Close'}</Button><Button variant="secondary" disabled={busy} onClick={onPrint}>{preview ? 'Print Preview' : 'Print Report'}</Button>{preview && <Button busy={busy} disabled={busy || !reviewed} onClick={() => { if (reviewed && !busy) onConfirm?.(); }}>Confirm &amp; Save</Button>}</div>
  </div>;
}

export function RenewalReportDialog({ api, record, organisation, preview = false, onConfirm, onClose, busy = false, error = '' }) {
  const [printing, setPrinting] = useState(false);
  const body = useRef(null);
  const header = useLetterhead(api, organisation.id || organisation.slug || organisation.name);
  const content = header.loading ? <p role="status">Loading organisation letterhead…</p> : <RenewalReview record={record} organisation={organisation} preview={preview} letterhead={header.value} />;
  if (printing) return <Suspense fallback={<Loading />}><ClinicalPrintDialog api={api} organisation={organisation} title="Print ID Renewal" className="fcacc-review-dialog clinical-review-print" styles={clinicalDocumentPrintStyle} onClose={() => setPrinting(false)}>{letterhead => <RenewalPrintContent record={record} organisation={organisation} preview={preview} letterhead={letterhead} />}</ClinicalPrintDialog></Suspense>;
  return <RecordDialog className="fcacc-review-dialog" title={preview ? 'ID Renewal Preview' : 'ID Renewal Report'} description={preview ? 'Review the findings before confirming this renewal.' : `Renewal ${record.number} · ${dateOnly(record.date_of_renewal)}`} busy={busy} onClose={onClose} footer={<><Notice>{error}</Notice><RenewalReportActions key={JSON.stringify({ record, preview })} preview={preview} busy={busy} onClose={onClose} onPrint={() => setPrinting(true)} onConfirm={onConfirm} /></>}>
    <ReviewNavigation bodyRef={body} disabled={busy} items={[[ 'worker', 'Worker' ], ['observations', 'Observations'], ['examination', 'Examination'], ['vision', 'Vision'], ...(record.certification ? [['certification', 'Certification', 'examination']] : [])]} />
    <div className="fcacc-review-body" ref={body}>{header.error && <><Notice>{header.error}</Notice><Button variant="secondary" onClick={header.reload}>Reload letterhead</Button></>}{content}</div>
  </RecordDialog>;
}
