import { documentWording } from './wording-library.js';
import { lazy, Suspense, useState } from 'react';
import { Button, Loading, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';
import { renewalMeasurements, visionFields } from './clinical-examination-fields.jsx';
import { ReportLetterhead, useLetterhead } from './organisation-letterhead.jsx';

const ClinicalPrintDialog = lazy(() => import('./clinical-print.jsx').then(module => ({ default: module.ClinicalPrintDialog })));

export function FCACCReportContent({ record, organisation, preview = false, letterhead }) {
  return <section className="certificate-section" aria-label="FCACC certificate"><header><ReportLetterhead letterhead={letterhead} organisation={organisation} /><h2>{documentWording(record, 'report.fcacc.title')}</h2><p>{preview ? 'Preview — Not saved' : `FCACC · ${record.number}`}</p></header>
    {record.worker.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Verify worker identity before using this clearance.</Notice>}
    <dl className="worker-details">{[
      ['Name', record.worker.name], ['Employee ID', record.worker.employee_id || 'Not recorded'], ['Father’s Name', record.worker.fathers_name || 'Not recorded'],
      ['Aadhaar', record.worker.aadhar_no || 'Not recorded'], ['Date of birth', dateOnly(record.worker.dob)], ['Designation', record.worker.designation || 'Not recorded'],
      ['Agency', record.worker.contractor_name || 'Not recorded'], ['Residence', record.worker.residence || 'Not recorded'],
      ['Medical examination date', dateOnly(record.date_of_medical_examination)], ['Competency certificate issuance date', dateOnly(record.date_of_issuance)],
      ['Competency Assessment By', record.competency_assessment_by], ['General Examination', record.findings.general_examination],
      ...renewalMeasurements.map(([key, label]) => [label, record.findings[key]]), ['Vertigo Test', record.findings.vertigo_test_passed], ['Recorded by', `${record.handler.name} · ${record.handler.role}`],
    ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <h3>Vision Examination</h3>{record.findings.vision ? <dl className="worker-details">{visionFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{record.findings.vision[key] || 'Not recorded'}</dd></div>)}</dl> : <p>Not Done</p>}
    <h3>Certificate / clearance statement</h3><p className="clinical-statement">{record.clearance_statement || 'Not recorded'}</p>
    <div className="signed"><p className="signature-line">{documentWording(record, 'report.fcacc.worker_signature')}</p><p className="signature-line">{documentWording(record, 'report.clinical.examiner_signature')}</p></div>
  </section>;
}

export function FCACCReportDialog({ api, record, organisation, preview = false, busy = false, error = '', onClose, onConfirm }) {
  const [printing, setPrinting] = useState(false);
  const header = useLetterhead(api, organisation.id || organisation.slug || organisation.name);
  const content = header.loading ? <p role="status">Loading organisation letterhead…</p> : <FCACCReportContent record={record} organisation={organisation} preview={preview} letterhead={header.value} />;
  if (printing) return <Suspense fallback={<Loading />}><ClinicalPrintDialog api={api} organisation={organisation} title="Print FCACC" onClose={() => setPrinting(false)}>{letterhead => <FCACCReportContent record={record} organisation={organisation} preview={preview} letterhead={letterhead} />}</ClinicalPrintDialog></Suspense>;
  return <RecordDialog title={preview ? 'FCACC Preview' : 'FCACC Certificate'} onClose={onClose} busy={busy}>{header.error && <><Notice>{header.error}</Notice><Button variant="secondary" onClick={header.reload}>Reload letterhead</Button></>}{content}<Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" disabled={busy} onClick={onClose}>{preview ? 'Back to form' : 'Close'}</Button><Button variant="secondary" disabled={busy} onClick={() => setPrinting(true)}>Print</Button>{preview && <Button disabled={busy} busy={busy} onClick={onConfirm}>Confirm &amp; Save</Button>}</div></RecordDialog>;
}
