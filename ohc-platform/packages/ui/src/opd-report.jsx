import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, ClipboardList, FileText, Pill, Printer, UserRound } from 'lucide-react';
import { Button, Notice, dateTime } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { dateOnly } from './worker-fields.jsx';
import { useLetterhead } from './organisation-letterhead.jsx';
import { PrescriptionPrintContent, prescriptionDocumentStyle } from './opd-prescription-print.jsx';
import './opd-report.css';

const display = value => value === null || value === undefined || value === '' ? 'Not recorded' : value;
const measured = (value, unit) => value === null || value === undefined || value === '' ? 'Not recorded' : `${value} ${unit}`;
const roleLabel = role => ({ ADMIN: 'Administrator', DOCTOR: 'Doctor', EMPLOYEE: 'Staff' }[role] || role || '');
const present = value => value !== null && value !== undefined && String(value).trim() !== '' && !['Not recorded', '—'].includes(value);

export const opdReportPrintStyle = `
@page { size: A4; margin: 10mm; }
body { color: #111; background: #fff; font-family: Arial, sans-serif; font-size: 9pt; line-height: 1.25; }
.opd-report-document { max-width: none; overflow-wrap: anywhere; }
.opd-report-letterhead { margin:0 0 3mm;break-inside:avoid; }
.opd-report-letterhead img { display:block;width:100%;height:auto;max-height:24mm;object-fit:contain;object-position:left center; }
.opd-document-heading { display: flex; justify-content: space-between; gap: 5mm; border-bottom: 1.5px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.opd-document-heading p { margin: 0 0 1mm; } .opd-document-heading h2 { font-size: 17pt; margin: 0; }
.opd-document-title { font-size:13pt;margin:1mm 0 0;font-weight:bold; }
.opd-document-ref { text-align: right; } .opd-document-ref > strong, .opd-report-status { display: block; } .opd-report-status { font-size: 9pt; }
.opd-patient-summary { border-bottom: 1px solid #bbb; padding-bottom: 3mm; margin-bottom: 4mm; }
.opd-patient-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 5mm; }
.opd-patient-heading h3 { font-size: 12pt; margin: 0 0 2mm; } .opd-patient-heading p { margin: 0; }
.opd-report-meta, .opd-report-observations, .opd-report-details { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 2mm 4mm; margin: 0; }
.opd-report-meta dt, .opd-report-observations dt, .opd-report-details dt { font-size: 8pt; color: #444; } .opd-report-document dd { margin: 1mm 0 0; }
.opd-report-meta dd small { display: block; font-size: 8pt; color: #444; }
.opd-report-observations { grid-template-columns: repeat(5,minmax(0,1fr)); border: 1px solid #aaa; padding: 3mm; margin: 4mm 0; break-inside: avoid; }
.opd-report-observations dd { font-weight: bold; }
.opd-report-clinical, .opd-report-notes { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 3mm 5mm; margin: 4mm 0; }
.opd-report-document h4 { margin: 0 0 1mm; font-size: 9pt; font-weight: bold; } .opd-report-document p { white-space: pre-wrap; }
.opd-report-clinical p, .opd-report-notes p { margin: 0; } .opd-report-document section > h3 { font-size: 11pt; margin: 4mm 0 2mm; }
.opd-report-document svg { display: none; } .opd-report-document table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 9pt; }
.opd-report-document th, .opd-report-document td { padding: 2mm; border: 1px solid #aaa; vertical-align: top; text-align: left; height: auto; overflow-wrap: anywhere; }
.opd-report-document th { background: #f2f2f2; }
.opd-report-document td strong { display: block; font-weight: bold; } .opd-report-document td small { display: block; margin-top: 1mm; color: #444; }
.opd-report-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 4mm; } .opd-report-section-heading h3 { font-size: 11pt; margin: 4mm 0 2mm; } .opd-report-section-heading > span { font-size: 8pt; color: #444; }
.opd-report-document .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.opd-report-document tr, .opd-report-clinical > div, .opd-report-notes > div { break-inside: avoid; } .opd-report-document thead { display: table-header-group; }
.opd-report-supplement { margin-top: 4mm; border-top: 1px solid #bbb; padding-top: 3mm; } .opd-report-supplement h3 { margin: 0 0 2mm; font-size: 10pt; }
.opd-report-empty { color: #555; } .opd-report-signatures { display: flex; justify-content: space-between; gap: 10mm; margin-top: 12mm; break-inside: avoid; }
.opd-report-signatures p { border-top: 1px solid #666; padding-top: 2mm; width: 45%; }
.opd-document-heading { padding-bottom:2mm;margin-bottom:3mm; }
.opd-patient-summary { padding-bottom:2mm;margin-bottom:3mm; }
.opd-patient-heading h3 { font-size:11pt;margin-bottom:1.5mm; }
.opd-report-meta,.opd-report-details { gap:1.5mm 4mm; }
.opd-report-document dd { margin-top:.5mm; }
.opd-report-clinical,.opd-report-notes { gap:2mm 4mm;margin:2.5mm 0; }
.opd-report-observations { gap:1.5mm 3mm;padding:2mm;margin:3mm 0; }
.opd-report-document section > h3,.opd-report-section-heading h3 { margin:2.5mm 0 1mm;font-size:10pt; }
.opd-report-document th,.opd-report-document td { padding:1.2mm 1.5mm; }
.opd-report-document td small { margin-top:.5mm; }
.opd-report-supplement { margin-top:3mm;padding-top:2mm; }
.opd-report-details { display:flex;flex-wrap:wrap;gap:1.5mm 5mm; }
.opd-report-details > div,.opd-report-meta > div { break-inside:avoid; }
.opd-report-details dt,.opd-report-details dd { display:inline;font-size:8pt; }
.opd-report-details dt::after { content:': '; }
.opd-report-signatures { margin-top:5mm; }
@media screen { body { background:#eeeae3;padding:20px; } .opd-report-document { box-sizing:border-box;max-width:210mm;margin:0 auto;padding:13mm;background:#fff;box-shadow:0 2px 12px #00000014; } }
@media screen and (max-width:600px) { body { padding:10px; } .opd-report-document { padding:20px; } .opd-report-meta,.opd-report-details { grid-template-columns:repeat(2,minmax(0,1fr)); } .opd-report-observations { grid-template-columns:repeat(2,minmax(0,1fr)); } .opd-report-clinical,.opd-report-notes { grid-template-columns:1fr; } .opd-patient-heading { flex-wrap:wrap; } .opd-report-document table { font-size:8pt; } .opd-report-document th,.opd-report-document td { padding:1.5mm; } }
@media screen and (max-width:600px) { .opd-report-document table,.opd-report-document tbody { display:block; } .opd-report-document colgroup { display:none; } .opd-report-document thead { position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%); } .opd-report-document tr { display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:12px;border:1px solid #bbb;margin-bottom:8px; } .opd-report-document td { padding:0;border:0; } .opd-report-document td:first-child { grid-column:1/-1; } .opd-report-document td:not(:first-child)::before { content:attr(data-label);display:block;font-size:8pt;color:#555;margin-bottom:3px; } }
@media print { body { margin:0;padding:0; } .opd-report-document { margin:0;padding:0;max-width:none;box-shadow:none; } .opd-report-document h3 { break-after:avoid; } }
`;

function Narrative({ label, value }) {
  return present(value) ? <div><h4>{label}</h4><p>{value}</p></div> : null;
}

export function OPDReportContent({ record, organisation, printable = false, letterhead }) {
  if (printable) return <PrescriptionPrintContent record={record} organisation={organisation} letterhead={letterhead} />;
  const clinical = record.clinical || {}, worker = record.worker || {}, doctor = record.treating_doctor || {}, handler = record.handler || {};
  const prescriptions = record.prescriptions || [];
  const author = [handler.name, roleLabel(handler.role)].filter(Boolean).join(' · ');
  const columns = [
    ['Dose', row => present(row.dose) ? `${row.dose} ${row.dose_unit || ''}`.trim() : null],
    ['Route', row => row.route_of_administration], ['Frequency', row => row.frequency], ['Days', row => row.days], ['Quantity', row => row.quantity],
  ].filter(([, value]) => prescriptions.some(row => present(value(row))));
  const columnWidths = { Dose: 11, Route: 9, Frequency: 14, Days: 8, Quantity: 12 };
  const observations = [
    ['Weight', clinical.weight, 'kg'], ['Height', clinical.height, 'cm'], ['BMI', clinical.bmi, 'kg/m²'], ['Temperature', clinical.temperature, '°C'], ['Heart rate', clinical.heart_rate, 'beats/min'], ['Blood pressure', clinical.blood_pressure, 'mmHg'], ['SpO₂', clinical.spo2, '%'],
  ].filter(([, value]) => present(value));
  const notes = [['Clinical notes', clinical.exam_findings_and_clinical_notes], ['Investigations', clinical.investigations_recommended], ['Further advice', clinical.further_advice], ['Referral advice', clinical.referral_advice]].filter(([, value]) => present(value));
  const detailValues = [
    ['Father’s Name', worker.fathers_name], ['Aadhaar', worker.aadhar_no], ['ID validity', worker.id_status], ['Valid through', worker.id_valid_until ? dateOnly(worker.id_valid_until) : null],
    ['Recorded on', record.created_at ? dateTime(record.created_at) : null], ['Last updated', record.updated_at ? dateTime(record.updated_at) : null],
  ].filter(([, value]) => present(value));
  const details = <dl className="opd-report-details">{[
    ...detailValues,
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
  return <article className="opd-report-document" aria-label="OPD report">
    {record.data_context === 'classroom' && <p className="opd-report-eyebrow">Generated clinical content · review required</p>}
    {letterhead?.image_data_url && <div className="opd-report-letterhead"><img src={letterhead.image_data_url} alt={`${organisation.name} letterhead`} /></div>}
    <header className="opd-document-heading"><div>{!letterhead?.image_data_url && <h2>{organisation.name}</h2>}{printable ? <h3 className="opd-document-title">Prescription</h3> : <p className="opd-report-eyebrow">OPD &amp; Prescription</p>}</div>{!printable && <div className="opd-document-ref"><strong>OPD {record.number}</strong><span className={`opd-report-status ${record.status === 'Finished' ? 'is-finished' : ''}`}>{record.status}</span></div>}</header>
    <section className="opd-patient-summary" aria-label="Worker and visit"><div className="opd-patient-heading"><h3><UserRound size={18} aria-hidden="true" />{display(worker.name)}</h3>{present(worker.employee_id) && <p>Employee ID <strong>{worker.employee_id}</strong></p>}</div>
      <dl className="opd-report-meta">{(record.encounter_date || record.created_at) && <div><dt>Visit date</dt><dd>{dateOnly(record.encounter_date || record.created_at?.slice(0, 10))}</dd></div>}{present(doctor.name) && <div><dt>Treating doctor</dt><dd>{doctor.name}{doctor.qualification && <small>{doctor.qualification}</small>}</dd></div>}{present(author) && <div><dt>Recorded by</dt><dd>{author}</dd></div>}</dl>
    </section>
    {(present(clinical.presenting_complaint) || present(clinical.diagnosis)) && <section aria-labelledby="opd-consultation-title"><h3 id="opd-consultation-title"><ClipboardList size={17} aria-hidden="true" />Consultation</h3><div className="opd-report-clinical"><Narrative label="Presenting complaint" value={clinical.presenting_complaint} /><Narrative label="Diagnosis" value={clinical.diagnosis} /></div></section>}
    {observations.length > 0 && <dl className="opd-report-observations" aria-label="Recorded observations">{observations.map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{measured(value, unit)}{label === 'Height' && clinical.height_reference?.examination_date && <small> · recorded {dateOnly(clinical.height_reference.examination_date)}</small>}</dd></div>)}</dl>}
    {prescriptions.length > 0 && <section className="opd-report-prescription" aria-labelledby="opd-prescription-title"><div className="opd-report-section-heading"><h3 id="opd-prescription-title"><Pill size={17} aria-hidden="true" />Prescription</h3><span>{prescriptions.length} medicine{prescriptions.length === 1 ? '' : 's'}</span></div>
      <table className="opd-report-table"><caption className="sr-only">Prescribed medicines</caption><colgroup><col style={{ width: `${100 - columns.reduce((sum, [label]) => sum + columnWidths[label], 0)}%` }} />{columns.map(([label]) => <col key={label} style={{ width: `${columnWidths[label]}%` }} />)}</colgroup><thead><tr>{['Medicine / brand', ...columns.map(([label]) => label)].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{prescriptions.map((row, index) => <tr key={row.id || index}><td data-label="Medicine / brand"><strong>{row.medicine_name}</strong>{present(row.brand) && <small>{row.brand}</small>}{present(row.instructions) && <small>{row.instructions}</small>}</td>{columns.map(([label, value]) => <td key={label} data-label={label}>{present(value(row)) ? value(row) : '—'}</td>)}</tr>)}</tbody></table>
    </section>}
    {notes.length > 0 && <section aria-labelledby="opd-follow-up-title"><h3 id="opd-follow-up-title"><FileText size={17} aria-hidden="true" />Notes &amp; follow-up</h3><div className="opd-report-notes">{notes.map(([label, value]) => <Narrative key={label} label={label} value={value} />)}</div></section>}
    {detailValues.length > 0 && (printable ? <section className="opd-report-supplement"><h3>Worker details &amp; record information</h3>{details}</section> : <details className="opd-report-supplement"><summary>Worker details &amp; record information<ChevronDown size={16} aria-hidden="true" /></summary><p>These are the worker details recorded for this visit.</p>{details}</details>)}
    {printable && <div className="opd-report-signatures"><p>Worker signature / thumb impression</p><p>Treating doctor signature / stamp</p></div>}
  </article>;
}

export function OPDReportDialog({ api, record, organisation, onClose, returnFocusRef }) {
  const [printing, setPrinting] = useState(false);
  const [PrintDialog, setPrintDialog] = useState(null);
  const [printBusy, setPrintBusy] = useState(false);
  const [printError, setPrintError] = useState('');
  const openPrint = async () => {
    if (printBusy) return;
    setPrintBusy(true); setPrintError('');
    try {
      const module = await import('./clinical-print.jsx');
      setPrintDialog(() => module.ClinicalPrintDialog); setPrinting(true);
    } catch {
      setPrintError('The print preview could not load. Your consultation is kept. Check your connection and try Print Report again.');
    } finally { setPrintBusy(false); }
  };
  const header = useLetterhead(api, organisation.id || organisation.slug || organisation.name);
  const opener = useRef(document.activeElement);
  useEffect(() => {
    const element = returnFocusRef?.current || opener.current;
    return () => { queueMicrotask(() => { if (element?.isConnected) element.focus({ preventScroll: true }); }); };
  }, [returnFocusRef]);
  if (printing && PrintDialog) return <PrintDialog title="Print OPD report" className="opd-print-dialog" styles={opdReportPrintStyle + prescriptionDocumentStyle} onClose={() => setPrinting(false)}><OPDReportContent record={record} organisation={organisation} letterhead={header.value} printable /></PrintDialog>;
  return <RecordDialog title="OPD Report" description={`OPD ${record.number} · ${dateOnly(record.encounter_date || record.created_at?.slice(0, 10))}`} className="opd-report-dialog" trapFocus onClose={onClose} footer={<><span><Activity size={15} aria-hidden="true" />Saved encounter · OPD {record.number}</span><div><Button variant="secondary" onClick={onClose}>Close</Button><Button disabled={header.loading || printBusy} busy={printBusy} onClick={openPrint}><Printer size={16} aria-hidden="true" />{header.loading ? 'Loading letterhead…' : printBusy ? 'Opening print preview…' : 'Print Report'}</Button></div></>}><div className="opd-report-scroll"><Notice>{printError}</Notice><Notice>{record.status === 'For Consultation' ? 'This encounter is awaiting a doctor consultation.' : ''}</Notice><Notice>{header.error ? `${header.error} The organisation name will be used.` : ''}</Notice>{header.error && <Button variant="secondary" onClick={header.reload}>Reload letterhead</Button>}<OPDReportContent record={record} organisation={organisation} letterhead={header.value} /></div></RecordDialog>;
}
