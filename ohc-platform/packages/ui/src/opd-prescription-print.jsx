import { documentWording } from './wording-library.js';
import { dateOnly } from './worker-fields.jsx';
import { ageFromDateOfBirth } from './worker-age.js';
import { dateTime } from './components.jsx';
import { clinicalDocumentPrintStyle, ReportHeading, ReportPairs, ReportNarrative, ReportSignatures, recorded, reportValue, reportMeasure } from './clinical-document.jsx';

export const prescriptionDocumentStyle = clinicalDocumentPrintStyle + `
.opd-prescription-document { font-size:9.5pt;line-height:1.3; }
.opd-prescription-document .clinical-document-heading h2 { font-size:11pt; }
.opd-prescription-document .clinical-document-pairs { gap:1.5mm 5mm; }
.opd-prescription-document .clinical-document-block { margin-top:3mm;padding-top:2mm; }
.opd-prescription-document .clinical-document-narrative { padding:1.3mm 0; }
.opd-prescription-document .prescription-rx { margin:2mm 0 0;font-size:20pt;font-family:Georgia,serif; }
.opd-prescription-document .prescription-treatment { margin-top:1mm; }
.opd-prescription-document .prescription-treatment th:first-child { width:6%; }
.opd-prescription-document .prescription-treatment th:nth-child(2) { width:26%; }
.opd-prescription-document .prescription-treatment th:nth-child(3) { width:18%; }
.opd-prescription-document .prescription-treatment th:nth-child(4) { width:12%; }
.opd-prescription-document .prescription-treatment th:nth-child(5) { width:22%; }
.opd-prescription-document .prescription-treatment th:nth-child(6),.opd-prescription-document .prescription-treatment th:nth-child(7) { width:8%; }
.opd-prescription-document .prescription-treatment td { padding:1.5mm; }
.opd-prescription-document .prescription-treatment small { display:block;margin-top:1mm;white-space:pre-wrap; }
.opd-prescription-document .clinical-document-signatures { margin-top:10mm; }
.prescription-record-reference { border-top:1px solid #a7aeb7;font-size:8pt;margin-top:4mm;padding-top:2mm; }
`;

export function PrescriptionPrintContent({ record, organisation, letterhead }) {
  const w=record.worker || {},c=record.clinical || {},doctor=record.treating_doctor || {},date=record.encounter_date || record.created_at?.slice(0,10),age=w.age ?? ageFromDateOfBirth(w.dob,date),rows=record.prescriptions || [];
  const optionalVitals=[['Height',c.height,'cm'],['BMI',c.bmi,'kg/m²']].filter(([,value])=>recorded(value));
  const details=[['Aadhaar',w.aadhar_no],['ID validity',w.id_status],['Valid through',w.id_valid_until ? dateOnly(w.id_valid_until) : null],['Recorded on',record.created_at ? dateTime(record.created_at) : null],['Last updated',record.updated_at ? dateTime(record.updated_at) : null]].filter(([,value])=>recorded(value));
  return <article className="clinical-document opd-prescription-document" aria-label="OPD prescription"><ReportHeading organisation={organisation} letterhead={letterhead} title={documentWording(record, 'report.opd.title')} reference={`OPD ${record.number} · Prescription`} />
    {record.status!=='Finished' && <p>Status: {record.status || 'Not recorded'}</p>}
    <ReportPairs values={[["Name",w.name],['Date',dateOnly(date)],['Designation',w.designation],['Age',recorded(age)?`${age} years`:null],['Gender',w.gender],["Father’s name",w.fathers_name],['Contact',w.phone_no],['Agency',w.contractor_name],...(recorded(w.employee_id)?[['Employee ID',w.employee_id]]:[])]} />
    <section className="clinical-document-block"><ReportNarrative label="Presenting complaint">{c.presenting_complaint}</ReportNarrative><ReportNarrative label="Examination findings / clinical notes">{c.exam_findings_and_clinical_notes}</ReportNarrative></section>
    <section className="clinical-document-block"><ReportPairs values={[["Weight",reportMeasure(c.weight,'kg')],['Temperature',reportMeasure(c.temperature,'°C')],['Heart rate',reportMeasure(c.heart_rate,'beats/min')],['Blood pressure',reportMeasure(c.blood_pressure,'mmHg')],['SpO₂',reportMeasure(c.spo2,'%')],...optionalVitals.map(([label,value,unit])=>[label,reportMeasure(value,unit)])]} />{c.height_reference?.examination_date && <p className="prescription-record-reference">Height recorded on {dateOnly(c.height_reference.examination_date)}.</p>}</section>
    <section className="clinical-document-block"><ReportNarrative label="Diagnosis">{c.diagnosis}</ReportNarrative><ReportNarrative label="Further advice">{c.further_advice}</ReportNarrative>{recorded(c.investigations_recommended) && <ReportNarrative label="Investigations">{c.investigations_recommended}</ReportNarrative>}{recorded(c.referral_advice) && <ReportNarrative label="Referral advice">{c.referral_advice}</ReportNarrative>}</section>
    <p className="prescription-rx" aria-label="Prescription">℞</p><h3>Treatment</h3>{rows.length ? <table className="prescription-treatment"><caption className="sr-only">Prescribed medicines</caption><thead><tr>{['S.No.','Item','Brand','Dose','Route / frequency','Days','Quantity'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{rows.map((row,index)=><tr key={row.id || index}><td>{index+1}</td><td>{reportValue(row.medicine_name)}{recorded(row.instructions) && <small>{row.instructions}</small>}</td><td>{reportValue(row.brand)}</td><td>{recorded(row.dose)?`${row.dose} ${row.dose_unit || ''}`.trim():'Not recorded'}</td><td>{[row.route_of_administration,row.frequency].filter(recorded).join(' / ') || 'Not recorded'}</td><td>{reportValue(row.days)}</td><td>{reportValue(row.quantity)}</td></tr>)}</tbody></table> : <p>No medicines recorded.</p>}
    {details.length>0 && <section className="clinical-document-block"><ReportPairs values={details} /></section>}<ReportSignatures record={record} wordingKey="report.clinical.treating_signature" examiner={recorded(doctor.name)?doctor:{name:'Treating doctor not recorded'}} label="Treating doctor signature / stamp" /><p className="prescription-record-reference">OPD {record.number}{record.handler?.name ? ` · Recorded by ${record.handler.name}` : ''}</p>
  </article>;
}
