import { documentWording } from './wording-library.js';
import './fcacc-review.css';
import './clinical-review.css';
import { itroshPrintStyle } from './itrosh-print.js';
import { useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { bloodLabel, dateOnly } from './worker-fields.jsx';
import malariaTop from './assets/malaria_top.png';
import malariaInstructions from './assets/malaria_bottom.png';
import { useLetterhead } from './organisation-letterhead.jsx';
import { clinicalDocumentPrintStyle, ReportHeading, ReportPairs, ReportNarrative, ReportVision, ReportSignatures, workerReportPairs, reportMeasure } from './clinical-document.jsx';

export const printStyle = `
@page { size: A4; margin: 14mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #111; background: white; font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.4; }
.certificate-pages { color: #111; background: white; }
.certificate-section { padding: 8mm; margin: 0 auto 8mm; background: white; max-width: 210mm; overflow-wrap: anywhere; }
.certificate-section + .certificate-section { break-before: page; }
.certificate-section header { border-bottom: 2px solid #333; margin-bottom: 5mm; padding-bottom: 3mm; }
.certificate-section h1 { font-size: 17pt; margin: 0; }
.certificate-section h2 { font-size: 13pt; margin: 4mm 0 2mm; }
.certificate-section h3 { font-size: 11pt; margin: 3mm 0 1mm; }
.certificate-section p { margin: 1mm 0 3mm; white-space: pre-wrap; }
.certificate-section dl { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 1mm 6mm; margin: 0 0 4mm; }
.certificate-section dl div { break-inside: avoid; }
.certificate-section dt { font-weight: bold; display: inline; }
.certificate-section dd { display: inline; margin: 0 0 0 2mm; white-space: pre-wrap; }
.certificate-section .signed { display: flex; justify-content: space-between; gap: 10mm; margin-top: 12mm; break-inside: avoid; }
.certificate-section .signature-line { margin-top: 15mm; border-top: 1px solid #555; padding-top: 2mm; }
.certificate-section table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 9pt; }
.certificate-section th, .certificate-section td { border: 1px solid #555; padding: 2mm; color: #111; background: white; white-space: normal; text-align: left; }
.certificate-section tbody td { height: 12mm; }
.certificate-section img { display: block; width: 100%; height: auto; margin: 4mm 0; }
@media print { .certificate-section { padding: 0; margin-bottom: 0; max-width: none; } }
`;

function Identity({ record, includeReference = true }) {
  const c=record.candidate;
  return <ReportPairs values={[
    ...(includeReference ? [['Certificate ID',record.number],['Examination date',dateOnly(record.date_of_examination)]] : []),
    ...workerReportPairs(c,record.date_of_examination), ['Joining date',dateOnly(c.date_of_joining)],['Blood group',bloodLabel(record.blood)],
    ['Residence',c.residence,true],['Identification marks',c.identification_marks?.join('; '),true],
  ]} />;
}
function Outcome({ record }) {
  return <div className="clinical-document-outcome">{record.fitness==='Fit'?'FIT FOR DUTY':record.fitness==='Unfit'?'UNFIT FOR DUTY':'Fitness not recorded'}</div>;
}
export function CertificatePages({ record, organisation, medicalFields, letterhead }) {
  const f=record.findings || {},v=record.vitals || {};
  const heading=title=><ReportHeading organisation={organisation} letterhead={letterhead} title={title} reference={`Certificate ${record.number} · ${dateOnly(record.date_of_examination)}`} />;
  const findings=keys=>keys.map(key=><ReportNarrative key={key} label={medicalFields.find(([name])=>name===key)?.[1] || key.replaceAll('_',' ')}>{f[key]}</ReportNarrative>);
  return <div className="certificate-pages">
    <section className="certificate-section clinical-document preemployment-document" aria-label="Detailed medical examination report">{heading(documentWording(record, 'report.preemployment.title'))}<Identity record={record} includeReference={false} />
      <section className="clinical-document-block">{findings(['presentation','physical_examination','general_examination'])}</section>
      <section className="clinical-document-block"><h3>Physical parameters</h3><ReportPairs values={[
        ['Temperature',reportMeasure(v.temperature,'°F')],['Respiratory rate',reportMeasure(v.respiratory_rate,'/min')],
        ['Weight',reportMeasure(v.weight,'kg')],['SpO₂',reportMeasure(v.spo2,'%')],['Height',reportMeasure(v.height,'cm')],['Blood pressure',`${v.systolic ?? 'Not recorded'} / ${v.diastolic ?? 'Not recorded'} mmHg`],
        ['Heart rate',reportMeasure(v.pulse,'beats/min')],['BMI',reportMeasure(v.bmi,'kg/m²')],['Chest inspiration',reportMeasure(v.chest_inspiration,'cm')],['Chest expiration',reportMeasure(v.chest_expiration,'cm')],
        ['Chest expansion',reportMeasure(v.chest_expansion,'cm')],['Body surface area',reportMeasure(v.body_surface_area,'m²')],
      ]} /></section><section className="clinical-document-block"><h3>Systemic examination</h3>{findings(['central_nervous_system','cardiovascular_system','respiratory_system','gastrointestinal_system','genitourinary_system','musculoskeletal_system'])}</section>
      <ReportVision vision={record.vision} /><section className="clinical-document-block">{findings(['observations','clinical_impression','final_recommendation','physical_fitness'])}{record.fitness==='Unfit' && findings(['reason_for_certificate_refusal'])}</section><div className="clinical-document-final"><Outcome record={record} /><ReportSignatures record={record} examiner={record.examiner} /></div>
    </section>
    <section className="certificate-section clinical-document" aria-label="Form XXXIX certificate">{heading('FORM XXXIX (See Rule 122)')}<h3>{documentWording(record, 'report.preemployment.certificate_title')}</h3><Identity record={record} />
      <section className="clinical-document-block">{findings(['clinical_impression','final_recommendation','physical_fitness'])}<ReportNarrative label="Reason for refusal of certificate">{f.reason_for_certificate_refusal || (record.fitness==='Fit'?'Not applicable':null)}</ReportNarrative></section><Outcome record={record} /><ReportSignatures record={record} examiner={record.examiner} />
    </section>
    <section className="certificate-section clinical-document clinical-document-healthcard" aria-label="Malaria instruction sheet"><img src={malariaTop} alt="Municipal health card heading" /><h2>Malaria health card - Instructions</h2><ReportPairs values={[
      ['Worker name',record.candidate.name],['Worker reference',record.number],['Agency',record.candidate.contractor_name],['Gender',record.candidate.gender],['Date of birth',dateOnly(record.candidate.dob)],['Organisation',organisation.name],
    ]} /><img src={malariaInstructions} alt="Supplied municipal health guidance and illustrated precautions" /></section>
    <section className="certificate-section clinical-document" aria-label="Malaria tracking sheet">{heading('Malaria screening tracking sheet')}<ReportPairs values={[["Name",record.candidate.name],['Worker reference',record.number],['Agency',record.candidate.contractor_name],['Organisation',organisation.name]]} />
      <p>Complete an entry only when a test is performed. The examination date does not indicate a malaria test.</p><table className="clinical-document-tracking"><thead><tr>{['Month','Test date','Testing provider / findings','Health staff / medical officer signature','Remarks'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{Array.from({length:24},(_,index)=><tr key={index}>{Array.from({length:5},(_,column)=><td key={column}>&nbsp;</td>)}</tr>)}</tbody></table>
    </section>
  </div>;
}

export function PrintableReport({ api, record, organisation, medicalFields, onClose }) {
  const header = useLetterhead(api, organisation.id || organisation.slug || organisation.name);
  const frameRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState('');
  const html = '<!doctype html><html><head><meta charset="utf-8"><title>Pre-employment report</title><style>' + printStyle + itroshPrintStyle + clinicalDocumentPrintStyle + '</style></head><body>' + renderToStaticMarkup(<CertificatePages record={record} organisation={organisation} medicalFields={medicalFields} letterhead={header.value} />) + '</body></html>';
  const actions = <div className="worker-actions"><Button variant="secondary" onClick={onClose} disabled={busy}>Back to report</Button><Button busy={busy} disabled={busy || ready !== html || header.loading} onClick={async () => {
      if (busy) return;
      setBusy(true); setError('');
      try {
        const frame = frameRef.current; const win = frame.contentWindow;
        await win.document.fonts.ready;
        await Promise.all(Array.from(win.document.images, img => img.decode()));
        win.focus(); win.print();
      } catch { setError('Unable to print. Reload the preview and try again.'); }
      finally { setBusy(false); }
    }}>Print / Save as PDF</Button></div>;
  return <RecordDialog title="Print medical report" className="fcacc-review-dialog clinical-review-print" onClose={onClose} busy={busy} footer={actions}>
    <div className="fcacc-review-body"><p>Detailed examination report, Form XXXIX certificate, malaria instructions and tracking sheet. Use the browser’s Save as PDF option to save a copy.</p>
    <Notice>{error}</Notice><Notice>{header.error ? `${header.error} The organisation name will be used.` : ''}</Notice>{header.error && <Button variant="secondary" onClick={header.reload}>Reload letterhead</Button>}
    {header.loading ? <p role="status">Loading organisation letterhead…</p> : <iframe key={`${organisation.id || organisation.name}:${header.value?.version ?? 'none'}`} ref={frameRef} title="Printable medical report" className="certificate-preview" srcDoc={html} onLoad={() => setReady(html)} />}
    </div></RecordDialog>;
}
