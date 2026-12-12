import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, CalendarClock, CircleAlert, Pencil, RotateCw, ShieldCheck, UserRound } from 'lucide-react';
import { Button, InlineNotice, StatusBadge } from './components/ui/ohc';
import { dateOnly } from './worker-fields.jsx';

export function IDValiditySummary({ worker, compact = false }) {
  const unknown = !worker.id_valid_until;
  const expired = !unknown && worker.id_status === 'Expired';
  const eligible = !unknown && !expired && worker.renewal_eligibility?.allowed;
  const label = unknown ? 'Not recorded' : expired ? 'Expired' : eligible ? 'Renewal available' : 'Valid';
  const Icon = expired ? CircleAlert : eligible ? CalendarClock : ShieldCheck;
  return <div className={`clinical-validity${compact ? ' clinical-validity-compact' : ''}`}>
    <StatusBadge tone={unknown ? 'neutral' : expired || eligible ? 'warning' : 'success'}><Icon size={13} aria-hidden="true" />{label}</StatusBadge>
    {!compact && <><span>Last renewal: <strong>{dateOnly(worker.last_id_renewal_date)}</strong></span><span>Valid through: <strong>{dateOnly(worker.id_valid_until)}</strong></span>{worker.renewal_eligibility?.reason && <small>{worker.renewal_eligibility.reason}</small>}</>}
  </div>;
}

export function WorkerSummary({ worker, actions, heading: Heading = 'h2' }) {
  const gender = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' }[worker.gender];
  return <header className="clinical-worker-summary" aria-label="Worker identity"><div className="clinical-worker-title"><UserRound size={23} aria-hidden="true" /><div><Heading>{worker.name}</Heading><div className="clinical-worker-meta"><span>{worker.employee_id || 'Employee ID not recorded'}</span>{gender && <span>{gender}</span>}{worker.dob && <span>Born {dateOnly(worker.dob)}</span>}<span>{worker.contractor_name || 'Agency not recorded'}</span></div></div></div><div className="clinical-worker-summary-actions"><IDValiditySummary worker={worker} compact />{actions}</div></header>;
}

export function maskedAadhaar(value) {
  return value ? `•••• •••• ${value.slice(-4)}` : 'Not recorded';
}

export function ClinicalWorkerActions({ onChange, onEdit, onReload, disabled = false, reloading = false }) {
  return <div className="clinical-context-actions">
    <Button variant="secondary" disabled={disabled} onClick={onChange}><ArrowLeftRight size={15} aria-hidden="true" />Change worker</Button>
    {onEdit && <Button variant="secondary" aria-label="Edit Worker" disabled={disabled} onClick={onEdit}><Pencil size={15} aria-hidden="true" />Edit details</Button>}
    <Button variant="ghost" aria-label="Reload worker details" disabled={disabled || reloading} onClick={onReload}><RotateCw size={15} aria-hidden="true" />Reload</Button>
  </div>;
}

export function ClinicalWorkerContext({ worker, actions, active = false, sticky = false, children }) {
  const [reveal, setReveal] = useState(false);
  const region = useRef(null);
  useEffect(() => { if (active && !region.current?.closest('[hidden]')) region.current?.focus({ preventScroll: true }); }, [active, worker.id]);
  useEffect(() => {
    if (!sticky) return;
    const section = region.current;
    const header = section.querySelector(':scope > .clinical-worker-summary');
    const measure = () => section.style.setProperty('--clinical-context-height', `${header.getBoundingClientRect().height + 16}px`);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [sticky]);
  const fields = [['Father’s name', worker.fathers_name], ['Phone', worker.phone_no], ['Designation', worker.designation], ['Date of joining', dateOnly(worker.date_of_joining)], ['Residence', worker.residence], ['Identification marks', worker.identification_marks?.join('; ')], ['Last ID renewal', dateOnly(worker.last_id_renewal_date)], ['ID valid through', dateOnly(worker.id_valid_until)]];
  return <section ref={region} tabIndex={-1} className={`clinical-worker-context${sticky ? ' clinical-worker-context-sticky' : ''}`} aria-label="Selected worker">
    <WorkerSummary worker={worker} heading="h3" actions={actions} />
    {worker.duplicate_aadhaar && <InlineNotice>Duplicate Aadhaar. Verify this worker’s identity before recording clinical care.</InlineNotice>}
    <details className="clinical-identity-details" onToggle={event => { if (!event.currentTarget.open) setReveal(false); }}><summary onClick={event => { if (event.currentTarget.parentElement.open) setReveal(false); }}>Identity &amp; contact details</summary><dl>
      <div><dt>Aadhaar</dt><dd><span>{reveal ? worker.aadhar_no : maskedAadhaar(worker.aadhar_no)}</span>{worker.aadhar_no && <Button variant="ghost" onClick={() => setReveal(value => !value)}>{reveal ? 'Hide Aadhaar' : 'Show Aadhaar'}</Button>}</dd></div>
      {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}
    </dl></details>
    {children}
  </section>;
}
