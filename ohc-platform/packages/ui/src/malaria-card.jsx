import { documentWording } from './wording-library.js';
import { lazy, Suspense, useState } from 'react';
import { Button, Loading, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { useResource } from './hooks.js';
import { dateOnly } from './worker-fields.jsx';
import malariaTop from './assets/malaria_top.png';
import malariaInstructions from './assets/malaria_bottom.png';

const ClinicalPrintDialog = lazy(() => import('./clinical-print.jsx').then(module => ({ default: module.ClinicalPrintDialog })));

export function MalariaCardContent({ card, organisation }) {
  const { record, tests } = card; const worker = record.worker;
  const pages = Array.from({ length: Math.ceil(tests.length / 16) }, (_, i) => tests.slice(i * 16, (i + 1) * 16));
  return <div className="certificate-pages">
    <section className="certificate-section" aria-label="Malaria card instructions"><img src={malariaTop} alt="Municipal health card heading" /><header><h1>{organisation.name}</h1><h2>{documentWording(record, 'report.malaria.title')}</h2><p>Screening reference {record.number} · Worker {worker.number}</p></header>
      <dl className="worker-details">{[['Name', worker.name], ['Employee ID', worker.employee_id || 'Not recorded'], ['Father’s Name', worker.fathers_name || 'Not recorded'], ['Date of birth', dateOnly(worker.dob)], ['Gender', worker.gender || 'Not recorded'], ['Agency', worker.contractor_name || 'Not recorded'], ['Phone', worker.phone_no || 'Not recorded'], ['Residence', worker.residence || 'Not recorded']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <p>This card records screening dates and testing providers. No laboratory result is recorded.</p><img src={malariaInstructions} alt="Supplied municipal health guidance and illustrated precautions" />
    </section>
    {pages.map((rows, index) => <section key={index} className="certificate-section" aria-label={`Malaria screening history page ${index + 1}`}><header><h1>{organisation.name}</h1><h2>{documentWording(record, 'report.malaria.history_title')}</h2><p>{worker.name} · Worker {worker.number} · Page {index + 1} of {pages.length}</p></header>
      {index === 0 && card.preemployment_date && <p>Pre-employment examination: {dateOnly(card.preemployment_date)}. This is not a recorded malaria test.</p>}
      <table><thead><tr>{['Screening', 'Month / test date', 'Tested by', 'Recorded by', 'Health staff / medical officer signature'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{rows.map(test => <tr key={test.id}><td>{test.number}</td><td>{new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date(test.date_of_test + 'T12:00:00+05:30'))}<br />{dateOnly(test.date_of_test)}</td><td>{test.tested_by}</td><td>{test.handler.name} · {test.handler.role}</td><td>&nbsp;</td></tr>)}</tbody></table>
      <p>Signatures are completed by the responsible health staff. No test outcome is inferred.</p>
    </section>)}
  </div>;
}

export function MalariaCardDialog({ api, target, organisation, onClose }) {
  const resource = useResource(api, `/malaria/${target.id}/card`);
  const [printing, setPrinting] = useState(false);
  if (printing && resource.data) return <Suspense fallback={<Loading />}><ClinicalPrintDialog title="Print malaria card" onClose={() => setPrinting(false)}><MalariaCardContent card={resource.data} organisation={organisation} /></ClinicalPrintDialog></Suspense>;
  return <RecordDialog title="Malaria Card" onClose={onClose}>{resource.loading ? <Loading /> : resource.error ? <><Notice>{target.saved ? 'Screening saved. ' : ''}Unable to load card: {resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry card</Button></> : <><MalariaCardContent card={resource.data} organisation={organisation} /><div className="worker-actions"><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={() => setPrinting(true)}>Print</Button></div></>}</RecordDialog>;
}
