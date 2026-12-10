import { documentWording } from './wording-library.js';
import { bloodLabel, dateOnly } from './worker-fields.jsx';
import { ageFromDateOfBirth } from './worker-age.js';
import { ReportLetterhead } from './organisation-letterhead.jsx';

export const recorded = value => value !== null && value !== undefined && String(value).trim() !== '';
export const reportValue = value => recorded(value) ? value : 'Not recorded';
export const reportMeasure = (value, unit) => recorded(value) ? `${value} ${unit}` : 'Not recorded';
export function ReportHeading({ organisation, letterhead, title, reference }) {
  return <header className="clinical-document-heading"><ReportLetterhead organisation={organisation} letterhead={letterhead} /><h2>{title}</h2>{reference && <p>{reference}</p>}</header>;
}
export function ReportPairs({ values }) {
  return <dl className="clinical-document-pairs">{values.map(([label,value,wide]) => <div className={wide ? 'is-wide' : ''} key={label}><dt>{label}</dt><dd>{reportValue(value)}</dd></div>)}</dl>;
}
export function ReportNarrative({ label, children }) {
  return <div className="clinical-document-narrative"><strong>{label}</strong><p>{reportValue(children)}</p></div>;
}
export function ReportVision({ vision }) {
  const v = vision || {};
  return <section className="clinical-document-vision"><h3>Ophthalmic examination</h3><table><caption className="sr-only">Visual acuity by eye</caption><thead><tr><th rowSpan={2} scope="col">Eye</th><th colSpan={2} scope="colgroup">Distance vision</th><th colSpan={2} scope="colgroup">Near vision</th></tr><tr>{['Without glasses','With glasses','Without glasses','With glasses'].map((label,i)=><th scope="col" key={i}>{label}</th>)}</tr></thead><tbody>{[['Left','left'],['Right','right']].map(([label,side])=><tr key={side}><th scope="row">{label}</th>{[`far_${side}_wo`,`far_${side}_w`,`near_${side}_wo`,`near_${side}_w`].map(key=><td key={key}>{recorded(v[key]) ? v[key] : 'Not recorded'}</td>)}</tr>)}</tbody></table><ReportNarrative label="Colour perception">{v.color_perception}</ReportNarrative><ReportNarrative label="Without glasses">{v.without_glasses_diagnosis}</ReportNarrative><ReportNarrative label="With glasses">{v.with_glasses_diagnosis}</ReportNarrative></section>;
}
export function ReportSignatures({ record, examiner, worker = true, label = 'Medical examiner signature / stamp', wordingKey = 'report.clinical.examiner_signature' }) {
  return <div className="clinical-document-signatures">{worker && <div className="clinical-document-worker-signature">{documentWording(record, 'report.clinical.worker_signature')}</div>}<div className="clinical-document-examiner"><strong>{examiner?.name || 'Examiner not recorded'}</strong>{examiner?.qualification && <p>{examiner.qualification}</p>}{examiner?.designation && <p>{examiner.designation}</p>}{examiner?.regn_no && <p>Registration No. {examiner.regn_no}</p>}<p className="clinical-document-signature-line">{documentWording(record, wordingKey, label)}</p></div></div>;
}
export function workerReportPairs(worker, date) {
  const age = worker.age ?? ageFromDateOfBirth(worker.dob,date);
  return [['Name',worker.name],["Father’s name",worker.fathers_name],['Employee ID',worker.employee_id],['Agency',worker.contractor_name],['Gender',worker.gender],['Date of birth',dateOnly(worker.dob)],['Age',recorded(age) ? `${age} years` : null],['Designation',worker.designation],['Phone',worker.phone_no],['Aadhaar',worker.aadhar_no]];
}
export function RenewalPrintContent({ record, organisation, letterhead, preview }) {
  const f=record.findings || {},w=record.worker || {};
  return <section className="certificate-section clinical-document renewal-document" aria-label="ID renewal report">
    <ReportHeading organisation={organisation} letterhead={letterhead} title={documentWording(record, 'report.renewal.title')} reference={`${preview ? 'Preview - not saved' : `Renewal ${record.number}`} · ${dateOnly(record.date_of_renewal)}`} />
    <ReportPairs values={[["Name",w.name],['Employee ID',w.employee_id],['Designation',w.designation],['Agency',w.contractor_name],['Blood group',bloodLabel(f.blood)],['Examination date',dateOnly(record.date_of_renewal)]]} />
    <section className="clinical-document-block"><h3>Examination parameters</h3><ReportNarrative label="General condition">{f.general_condition}</ReportNarrative><ReportPairs values={[["Pulse",reportMeasure(f.pulse,'beats/min')],['Blood pressure',`${reportValue(f.systolic)} / ${reportValue(f.diastolic)} mmHg`],['SpO₂',reportMeasure(f.spo2,'%')],['Height',reportMeasure(f.height,'cm')],['Weight',reportMeasure(f.weight,'kg')]]} /></section>
    <section className="clinical-document-block"><ReportNarrative label="Vertigo test">{f.vertigo_test_passed}</ReportNarrative></section><ReportVision vision={f.vision} />
    <section className="clinical-document-block"><ReportPairs values={[["Previous ID expiry",record.previous_id_valid_until ? dateOnly(record.previous_id_valid_until) : null],['Previous renewal',dateOnly(record.previous_renewal_date)],['Renewal date',dateOnly(record.date_of_renewal)],['Valid through',dateOnly(record.valid_until)]]} /></section>
    {w.identification_marks?.length>0 && <ReportNarrative label="Identification marks">{w.identification_marks.join('; ')}</ReportNarrative>}
    <section className="clinical-document-block"><h3>{record.certification ? 'Remarks' : 'Assessment / certification'}</h3><p>{reportValue(f.remarks)}</p>{!record.certification && <p>{preview ? 'Proposed renewal' : 'Renewal recorded'}: {dateOnly(record.date_of_renewal)}. Valid through: {dateOnly(record.valid_until)}.</p>}</section>
    {record.certification && <section className="clinical-document-block renewal-print-certification"><h3>Doctor certification</h3><p>{record.certification.statement}</p><ReportPairs values={[["Assessment",record.certification.assessment],['Certified on',dateOnly(record.certification.certified_on)]]} /></section>}
    <ReportSignatures record={record} wordingKey={record.examiner ? 'report.clinical.examiner_signature' : 'report.clinical.recorder_signature'} examiner={record.examiner || record.handler} worker={false} label={record.examiner ? 'Medical examiner signature / stamp' : 'Recorded by - signature / stamp'} />
  </section>;
}

export const clinicalDocumentPrintStyle = `
@page { size:A4; margin:10mm; }
.clinical-document { padding:0;max-width:none;margin:0 auto;font-size:8.5pt;line-height:1.2;color:#172534; }
.clinical-document .clinical-document-heading { margin:0 0 2mm;padding:0 0 1.5mm;border-bottom:1.5px solid #172534; }
.clinical-document-heading h1 { font-size:15pt;line-height:1.2;margin:0 0 2mm; }
.clinical-document-heading h2 { text-align:center;font-size:11pt;line-height:1.2;margin:1.5mm 0; }
.clinical-document-heading > p { text-align:center;font-size:8pt;margin:0; }
.clinical-document .organisation-report-letterhead { margin:0 0 2mm; }
.clinical-document .organisation-report-letterhead img { display:block;width:100%;height:auto;max-height:22mm;object-fit:contain;object-position:left center;margin:0; }
.clinical-document h3 { font-size:9pt;margin:2mm 0 1mm;break-after:avoid; }
.clinical-document p { margin:1mm 0;white-space:pre-wrap; }
.clinical-document .clinical-document-pairs { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.8mm 5mm;margin:0 0 2mm; }
.clinical-document-pairs > div { display:grid;grid-template-columns:31mm minmax(0,1fr);gap:1mm;min-width:0;break-inside:avoid; }
.clinical-document-pairs > .is-wide { grid-column:1/-1; }
.clinical-document .clinical-document-pairs dt { display:block;font-weight:600; }
.clinical-document .clinical-document-pairs dd { display:block;margin:0;white-space:pre-wrap; }
.clinical-document-narrative { display:grid;grid-template-columns:43mm minmax(0,1fr);gap:2mm;padding:.8mm 0;break-inside:avoid; }
.clinical-document-narrative > strong { font-weight:600; }
.clinical-document-narrative > p { margin:0; }
.clinical-document-block { border-top:1px solid #929ba5;margin-top:2mm;padding-top:1mm; }
.clinical-document-vision { margin-top:2mm; }
.clinical-document table { width:100%;border-collapse:collapse;table-layout:fixed;font-size:8pt;margin:1mm 0 2mm; }
.clinical-document table :is(th,td) { border:1px solid #a7aeb7;padding:1mm 1.5mm;height:auto;line-height:1.2;vertical-align:top;background:white; }
.clinical-document table th { background:#eef0f3;font-weight:600; }
.clinical-document-vision table :is(th,td) { text-align:center; }
.clinical-document-vision table th:first-child { width:12%; }
.clinical-document thead { display:table-header-group; }
.clinical-document tr { break-inside:avoid; }
.clinical-document .clinical-document-signatures { display:flex;justify-content:space-between;align-items:flex-end;gap:8mm;margin-top:5mm;break-inside:avoid; }
.clinical-document-worker-signature { width:50%;padding-top:8mm;border-bottom:1px solid #777;font-size:8pt; }
.clinical-document-examiner { margin-left:auto;max-width:48%;text-align:right; }
.clinical-document-examiner p { margin:.5mm 0; }
.clinical-document-signature-line { padding-top:5mm; }
.clinical-document-outcome { border-top:1px solid #172534;padding-top:1.5mm;margin-top:2mm;font-weight:600;font-size:10pt; }
.clinical-document-final { break-inside:avoid; }
.clinical-document.preemployment-document { font-size:8pt;line-height:1.16; }
.preemployment-document .clinical-document-pairs { gap:.4mm 5mm;margin-bottom:1mm; }
.preemployment-document .clinical-document-narrative { padding:.3mm 0; }
.preemployment-document .clinical-document-block { margin-top:1mm;padding-top:.5mm; }
.preemployment-document h3 { margin:1mm 0 .6mm; }
.preemployment-document .organisation-report-letterhead img { max-height:24mm; }
.preemployment-document .clinical-document-narrative { grid-template-columns:38mm minmax(0,1fr); }
.preemployment-document .clinical-document-final { position:relative;border-top:1px solid #172534;margin-top:2mm; }
.preemployment-document .clinical-document-final > .clinical-document-outcome { position:absolute;left:0;top:1mm;max-width:48%;margin:0;padding:0;border:0; }
.preemployment-document .clinical-document-final .clinical-document-signatures { margin-top:2mm;min-height:18mm; }
.preemployment-document .clinical-document-final .clinical-document-examiner { position:relative;padding-left:35mm;min-height:18mm; }
.preemployment-document .clinical-document-final .clinical-document-signature-line { position:absolute;left:0;bottom:0;width:32mm;padding:0;text-align:left;font-size:7.5pt; }
.preemployment-document .clinical-document-vision table :is(th,td) { padding:.65mm 1.5mm; }
.clinical-document .sr-only { position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%); }
.clinical-document .clinical-document-tracking td { height:8mm; }
.clinical-document .clinical-document-tracking th { text-align:left; }
.clinical-document-healthcard > img { margin:0 0 3mm; }
.clinical-document-healthcard > img:last-child { margin-top:5mm; }
@media screen { body:has(.clinical-document) { padding:12px;background:#e9edf1; } .clinical-document { background:white;max-width:210mm;min-height:277mm;padding:10mm;margin:0 auto 12px;box-shadow:0 1px 6px #17253414; } }
@media print { .clinical-document { padding:0;max-width:none;margin:0; } .clinical-document + .clinical-document { break-before:page; } }
`;
