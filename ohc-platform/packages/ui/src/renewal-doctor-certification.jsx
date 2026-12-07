import { useState } from 'react';
import { Button, Field, Notice } from './components.jsx';
import './renewal-doctor-certification.css';

export function RenewalDoctorCertification({ prefill, revision, disabled, onReload }) {
  const [draft, setDraft] = useState(undefined);
  const [approval, setApproval] = useState(null);
  const doctor = prefill?.doctor;
  const reviewKey = `${prefill?.doctor_profile_key || ''}:${revision}`;
  return <section className="renewal-doctor-certification" aria-label="Doctor certification"><div className="renewal-certification-heading"><h3>Doctor certification</h3><Button variant="ghost" disabled={disabled} onClick={onReload}>Reload Doctor details</Button></div>
    {!doctor ? <Notice>{prefill?.error || 'Your linked Doctor profile is unavailable. Reload Doctor details or ask your Administrator to review your profile.'}</Notice> : <>
      <dl className="renewal-examiner-profile">{[['Doctor',doctor.name],['Qualification',doctor.qualification],['Designation',doctor.designation],['Registration No.',doctor.regn_no]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <Field label="Certification statement" name="doctor_certification_statement" multiline rows={4} maxLength={1500} required disabled={disabled} value={draft ?? prefill.statement ?? ''} onChange={event=>setDraft(event.target.value)} />
      <label className="clinical-review-check"><input type="checkbox" name="certification_reviewed" required disabled={disabled} checked={approval===reviewKey} onChange={event=>setApproval(event.target.checked?reviewKey:null)} />I have personally examined this worker, reviewed all findings and approve this Fit certification.</label>
      <p className="section-note">Your saved Doctor details and reviewed statement will be kept with this renewal.</p>
    </>}
  </section>;
}
