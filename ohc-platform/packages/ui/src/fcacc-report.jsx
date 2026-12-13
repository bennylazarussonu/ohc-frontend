import { documentWording } from './wording-library.js';
import { lazy, Suspense, useRef, useState } from 'react';
import { Activity, ArrowLeft, ClipboardCheck, Eye, Printer, Save, UserRound } from 'lucide-react';
import './fcacc-review.css';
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
  const sections = useRef({});
  const body = useRef(null);
  const [active, setActive] = useState('worker');
  const jump = key => {
    setActive(key);
    const target = sections.current[key], container = body.current;
    if (!target || !container) return;
    container.scrollTo({ top: container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 12, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    target.focus({ preventScroll: true });
  };
  const findings = record.findings;
  const detailList = rows => <dl className="fcacc-review-details">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>;
  const block = (key, title, Icon, children) => <section className="fcacc-review-section" tabIndex={-1} ref={node => { sections.current[key] = node; }} aria-label={title}><h3><Icon size={18} aria-hidden="true" />{title}</h3>{children}</section>;
  if (printing) return <Suspense fallback={<Loading />}><ClinicalPrintDialog api={api} organisation={organisation} title="Print FCACC" onClose={() => setPrinting(false)}>{letterhead => <FCACCReportContent record={record} organisation={organisation} preview={preview} letterhead={letterhead} />}</ClinicalPrintDialog></Suspense>;
  return <RecordDialog className="fcacc-review-dialog" title={preview ? 'FCACC Preview' : 'FCACC Certificate'} description={preview ? 'Review the findings before confirming this certificate.' : `FCACC ${record.number} · ${dateOnly(record.date_of_medical_examination)}`} onClose={onClose} busy={busy} footer={<><span className="fcacc-review-save-note">{preview ? 'Preview — Not saved' : 'Saved certificate'}</span><Button variant="secondary" disabled={busy} onClick={onClose}><ArrowLeft size={16} aria-hidden="true" />{preview ? 'Back to form' : 'Close'}</Button><Button variant="secondary" disabled={busy || header.loading || !!header.error} onClick={() => setPrinting(true)}><Printer size={16} aria-hidden="true" />Print</Button>{preview && <Button disabled={busy || header.loading || !!header.error} busy={busy} onClick={onConfirm}><Save size={16} aria-hidden="true" />Confirm &amp; Save</Button>}</>}>
    <nav className="fcacc-review-nav" aria-label="Certificate sections">{[['worker', 'Worker', UserRound], ['observations', 'Observations', Activity], ['examination', 'Examination', ClipboardCheck], ['vision', 'Vision', Eye]].map(([key, label, Icon]) => <Button key={key} variant="ghost" aria-pressed={active === key} onClick={() => jump(key)}><Icon size={16} aria-hidden="true" />{label}</Button>)}</nav>
    <div className="fcacc-review-body" ref={body}>
      {header.loading ? <p role="status">Loading organisation letterhead…</p> : <div className="fcacc-review-letterhead"><ReportLetterhead letterhead={header.value} organisation={organisation} /></div>}
      {header.error && <><Notice>{header.error}</Notice><Button variant="secondary" onClick={header.reload}>Reload letterhead</Button></>}
      <p className="fcacc-review-document-title">{documentWording(record, 'report.fcacc.title')}</p>
      {record.worker.duplicate_aadhaar && <Notice>Duplicate Aadhaar. Verify worker identity before using this clearance.</Notice>}
      {block('worker', 'Worker details', UserRound, <><div className="fcacc-review-worker"><strong>{record.worker.name}</strong><span>{record.worker.designation || '—'}{record.worker.contractor_name ? ` · ${record.worker.contractor_name}` : ''}</span></div>{detailList([['Employee ID', record.worker.employee_id], ['Father’s Name', record.worker.fathers_name], ['Aadhaar', record.worker.aadhar_no], ['Date of birth', record.worker.dob ? dateOnly(record.worker.dob) : ''], ['Residence', record.worker.residence], ['Medical examination date', dateOnly(record.date_of_medical_examination)]])}</>)}
      {block('observations', 'Current observations', Activity, <dl className="fcacc-review-vitals">{renewalMeasurements.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{findings[key] ?? '—'}</dd></div>)}</dl>)}
      {block('examination', 'Examination & certificate', ClipboardCheck, <>{detailList([['Competency Assessment By', record.competency_assessment_by], ['Certificate issuance date', dateOnly(record.date_of_issuance)], ['Vertigo Test', findings.vertigo_test_passed], ['Recorded by', `${record.handler.name} · ${record.handler.role}`]])}<div className="fcacc-review-note"><h4>General Examination</h4><p>{findings.general_examination || '—'}</p></div><div className="fcacc-review-note"><h4>Certificate / clearance statement</h4><p>{record.clearance_statement || '—'}</p></div></>)}
      {block('vision', 'Vision Examination', Eye, findings.vision ? <div className="fcacc-review-vision-table"><table><caption className="sr-only">Vision readings</caption><thead><tr><th>Test</th><th>Right eye</th><th>Left eye</th></tr></thead><tbody>{[['Distance · without glasses', 'far', 'wo'], ['Near · without glasses', 'near', 'wo'], ['Distance · with glasses', 'far', 'w'], ['Near · with glasses', 'near', 'w']].map(([label, distance, correction]) => <tr key={label}><th scope="row">{label}</th><td>{findings.vision[`${distance}_right_${correction}`] || '—'}</td><td>{findings.vision[`${distance}_left_${correction}`] || '—'}</td></tr>)}</tbody></table>{detailList([['Colour perception', findings.vision.color_perception], ['Without glasses notes', findings.vision.without_glasses_diagnosis], ['With glasses notes', findings.vision.with_glasses_diagnosis]])}</div> : <p className="fcacc-review-pending">Not Done</p>)}
      <Notice>{error}</Notice>
    </div>
  </RecordDialog>;
}
