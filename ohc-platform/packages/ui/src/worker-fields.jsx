import { useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Button, Field } from './components.jsx';
import { IdentificationMarksField } from './identification-body-marks.jsx';
import { AadhaarCapture } from './aadhaar-capture.jsx';
import { ageFromDateOfBirth, clinicalDate } from './worker-age.js';
import './clinical-compact-layout.css';
import { WorkerIdentityCheck } from './worker-identity-check.jsx';
import { aadhaarInputProps } from './aadhaar-input.js';
import { ContractorTypeahead } from './worker-contractor-picker.jsx';

export const workerTextFields = [
  ['name', 'Name', 120], ['employee_id', 'Employee ID', 64], ['fathers_name', "Father’s Name", 120],
  ['aadhar_no', 'Aadhaar No', 12], ['phone_no', 'Phone No', 32], ['designation', 'Designation / occupation', 120],
  ['contractor_name', 'Agency name', 160],
];
export const dateOnly = value => value ? value.split('-').reverse().join('/') : '—';
export const bloodLabel = blood => blood ? `${blood.group}${blood.rh_factor === 'POSITIVE' ? '+' : '-'}` : '—';

function WorkerTextField({ entry: [key, label, maxLength], worker, candidate, api, disabled, focusName = false }) {
  if (key === 'contractor_name') return <ContractorTypeahead api={api} name={key} label={label} defaultValue={worker[key] || ''} allowCustom disabled={disabled} />;
  if (key === 'designation') return <ContractorTypeahead api={api} name={key} label={label} defaultValue={worker[key] || ''} resource="designations" itemLabel="designation" pluralLabel="designations" maxLength={120} required={candidate} allowCustom disabled={disabled} />;
  return <Field label={label} name={key} defaultValue={worker[key] || ''} maxLength={maxLength} required={key === 'name' || (candidate && key === 'designation')} autoFocus={focusName && key === 'name'} autoComplete="off" {...(key === 'aadhar_no' ? aadhaarInputProps : {})} inputMode={key === 'aadhar_no' ? 'numeric' : key === 'phone_no' ? 'tel' : undefined} />;
}

function WorkerOtherFields({ worker, candidate, includeClinical, skipIdentity = false }) {
  return <>
    <Field label="Gender" name="gender" defaultValue={worker.gender || ''}><option value="">Not recorded</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></Field>
    {!skipIdentity && <Field label="Date of birth" name="dob" type="date" defaultValue={worker.dob || ''} />}
    <div className="capture-joining-field"><Field label="Date of joining" name="date_of_joining" type="date" defaultValue={worker.date_of_joining || ''} /><Button variant="ghost" onClick={event => { const node = event.currentTarget.closest('.capture-joining-field').querySelector('input'); if (!node.value) { node.value = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); node.dispatchEvent(new Event('input', { bubbles: true })); } }}><CalendarDays size={14} aria-hidden="true" />Use today if joining now</Button></div>
    {!candidate && includeClinical && <><Field label="Weight (kg)" name="weight" type="number" min="0.1" max="500" step="0.1" defaultValue={worker.weight ?? ''} />
    <Field label="Blood group" name="blood" defaultValue={worker.blood ? bloodLabel(worker.blood) : ''}><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => <option key={group}>{group}</option>)}</Field></>}
    <Field label="Residence" name="residence" multiline rows={3} maxLength={500} defaultValue={worker.residence || ''} />
    {!skipIdentity && <IdentificationMarksField worker={worker} required={candidate} rows={3} />}
  </>;
}

export function WorkerFields(props) {
  const fieldRoot = useRef(null), [captured, setCaptured] = useState({});
  return <div ref={fieldRoot} className={`clinical-worker-fields${props.compact ? ' worker-compact-fields' : ''}`}><AadhaarCapture fieldRoot={fieldRoot} compact={props.registration || props.compact} triggerTarget={props.captureTarget} disabled={props.captureDisabled} onApplied={values => setCaptured(old => ({ ...old, ...values }))} /><WorkerFieldContents {...props} worker={{ ...props.worker, ...captured }} /><WorkerIdentityCheck api={props.api} fieldRoot={fieldRoot} workerId={props.worker?.id || props.excludeWorkerId} revision={captured} disabled={props.captureDisabled} /></div>;
}

function WorkerBirthAgeFields({ worker }) {
  const [dob, setDob] = useState(worker.dob || '');
  const [manualAge, setManualAge] = useState(worker.dob ? '' : worker.age ?? '');
  return <>
    <Field label="Date of birth" name="dob" type="date" max={clinicalDate()} value={dob} onChange={event => { setDob(event.target.value); if (event.target.value) setManualAge(''); }} />
    <Field label="Age (years)" name="age" type="number" min="18" max="60" step="1" value={dob ? ageFromDateOfBirth(dob) : manualAge} readOnly={!!dob} onChange={event => setManualAge(event.target.value)} hint={dob ? 'Calculated from date of birth.' : 'Enter age if date of birth is unknown (18–60 years).'} />
  </>;
}

function WorkerFieldContents({ worker, api, captureDisabled, candidate = false, includeClinical = true, registration = false, candidateRegistration = false, compact = false }) {
  const textFields = fields => fields.map(entry => <WorkerTextField key={entry[0]} entry={entry} worker={worker} candidate={candidate} api={api} disabled={captureDisabled} focusName={registration} />);
  if (compact) return <div className="worker-compact-grid">
    {textFields(['name', 'employee_id', 'fathers_name', 'phone_no'].map(key => workerTextFields.find(entry => entry[0] === key)))}
    {textFields(workerTextFields.filter(entry => entry[0] === 'aadhar_no'))}
    <Field label="Gender" name="gender" defaultValue={worker.gender || ''}><option value="">Not recorded</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></Field>
    {candidateRegistration ? <WorkerBirthAgeFields key={worker.dob || ''} worker={worker} /> : <Field label="Date of birth" name="dob" type="date" defaultValue={worker.dob || ''} />}
    {textFields(['designation', 'contractor_name'].map(key => workerTextFields.find(entry => entry[0] === key)))}
    <Field label="Date of joining" name="date_of_joining" type="date" defaultValue={worker.date_of_joining || ''} />
    {!candidate && includeClinical && <><Field label="Weight (kg)" name="weight" type="number" min="0.1" max="500" step="0.1" defaultValue={worker.weight ?? ''} /><Field label="Blood group" name="blood" defaultValue={worker.blood ? bloodLabel(worker.blood) : ''}><option value="">Not recorded</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(group => <option key={group}>{group}</option>)}</Field></>}
    <div className="worker-compact-address"><Field label="Residence" name="residence" multiline rows={2} maxLength={500} defaultValue={worker.residence || ''} /></div>
    <IdentificationMarksField worker={worker} required={candidate} rows={2} />
  </div>;
  if (candidateRegistration) {
    const requiredIdentity = ['name', 'employee_id', 'designation'];
    return <><div className="form-grid">{textFields(requiredIdentity.map(key => workerTextFields.find(entry => entry[0] === key)))}<WorkerBirthAgeFields key={worker.dob || ''} worker={worker} /><IdentificationMarksField worker={worker} required /></div><details className="clinical-reference"><summary>Contact, agency & additional details</summary><div className="form-grid">{textFields(workerTextFields.filter(entry => !requiredIdentity.includes(entry[0])))}<WorkerOtherFields worker={worker} candidate includeClinical={false} skipIdentity /></div></details></>;
  }
  if (registration) return <div className="worker-registration-grid">
    {textFields(['name', 'employee_id', 'fathers_name', 'phone_no'].map(key => workerTextFields.find(entry => entry[0] === key)))}
    {textFields(workerTextFields.filter(entry => entry[0] === 'aadhar_no'))}
    <Field label="Gender" name="gender" defaultValue={worker.gender || ''}><option value="">Not recorded</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></Field>
    <Field label="Date of birth" name="dob" type="date" defaultValue={worker.dob || ''} />
    {textFields(['designation', 'contractor_name'].map(key => workerTextFields.find(entry => entry[0] === key)))}
    <Field label="Date of joining" name="date_of_joining" type="date" defaultValue={worker.date_of_joining || ''} />
    <div className="worker-registration-address"><Field label="Residence / address" name="residence" multiline rows={2} maxLength={500} defaultValue={worker.residence || ''} /></div>
    <IdentificationMarksField worker={worker} rows={2} />
  </div>;
  return <div className="form-grid">{textFields(workerTextFields)}<WorkerOtherFields worker={worker} candidate={candidate} includeClinical={includeClinical} /></div>;
}

export function workerPayload(form, version) {
  const data = new FormData(form);
  const blood = data.get('blood');
  return {
    version,
    ...(data.get('identity_review') ? { identity_review: JSON.parse(data.get('identity_review')) } : {}),
    ...Object.fromEntries(workerTextFields.map(([key]) => [key, data.get(key)])),
    dob: data.get('dob') || null, date_of_joining: data.get('date_of_joining') || null,
    gender: data.get('gender') || null, weight: data.get('weight') ? Number(data.get('weight')) : null,
    blood: blood ? { group: blood.slice(0, -1), rh_factor: blood.endsWith('+') ? 'POSITIVE' : 'NEGATIVE' } : null,
    residence: data.get('residence'), identification_marks: data.get('identification_marks').split('\n').map(line => line.trim()).filter(Boolean),
    ...(data.has('identification_body_marks') ? { identification_body_marks: JSON.parse(data.get('identification_body_marks') || '[]') } : {}),
  };
}

export function WorkerValidity({ worker }) {
  return <div className="worker-validity"><strong>ID validity: {worker.id_status}</strong><span>Last renewal: {dateOnly(worker.last_id_renewal_date)}</span><span>Valid through: {dateOnly(worker.id_valid_until)}</span></div>;
}
