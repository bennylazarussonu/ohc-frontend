import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Field } from './components.jsx';
import { useOrganisationContext } from './access-context.jsx';
import './worker-identity-check.css';

const fields = ['name', 'dob', 'phone_no', 'aadhar_no', 'employee_id', 'contractor_name'];
const readIdentity = (root, workerId) => ({ ...Object.fromEntries(fields.map(name => [name, root.querySelector(`[name="${name}"]`)?.value || (name === 'dob' ? null : '')])), ...(workerId ? { exclude_worker_id: workerId } : {}) });

export function WorkerIdentityCheck({ api: suppliedApi, fieldRoot, workerId, revision, disabled }) {
  const context = useOrganisationContext(), api = suppliedApi || context.api;
  const [state, setState] = useState({ status: 'checking' }), [reviewed, setReviewed] = useState(false), [reason, setReason] = useState(''), [attempted, setAttempted] = useState(false);
  const current = useRef({}), refresh = useRef(null), focus = useRef(null);
  const result = state.result, needsReview = result?.total > 0 && !result.unchanged;
  const allowed = state.status === 'ready' && (!needsReview || (!result.blocked && reviewed && (!result.shared_phone || reason.trim().length >= 3)));
  useLayoutEffect(() => { current.current = { allowed, signature: state.signature, disabled }; }, [allowed, state.signature, disabled]);

  useEffect(() => {
    if (!api || !fieldRoot.current || disabled) return;
    const root = fieldRoot.current, form = root.closest('form');
    let active = true, serial = 0, timer;
    function schedule(immediate = false) {
      clearTimeout(timer); const request = ++serial, values = readIdentity(root, workerId), signature = JSON.stringify(values);
      current.current = { allowed: false, signature, disabled: false };
      setState({ status: 'checking', signature }); setReviewed(false);
      timer = setTimeout(async () => {
        try {
          const result = await api.post('/workers/duplicate-check', values);
          if (!active || request !== serial) return;
          if (!Array.isArray(result.matches) || !result.match_key) throw new Error('Unable to check existing workers. Try again.');
          setState({ status: 'ready', signature, result });
        } catch (error) { if (active && request === serial) setState({ status: 'error', signature, error: error.message }); }
      }, immediate ? 0 : 350);
    }
    refresh.current = () => schedule(true);
    const change = event => { if (fields.includes(event.target.name) && current.current.signature !== JSON.stringify(readIdentity(root, workerId))) schedule(); };
    const submit = event => {
      if (!current.current.allowed || current.current.signature !== JSON.stringify(readIdentity(root, workerId))) {
        event.preventDefault(); event.stopImmediatePropagation(); setAttempted(true);
        const disclosure = focus.current?.closest('details'); if (disclosure) disclosure.open = true;
        focus.current?.focus(); focus.current?.scrollIntoView({ block: 'nearest' });
        if (current.current.signature !== JSON.stringify(readIdentity(root, workerId))) schedule(true);
      }
    };
    root.addEventListener('input', change); root.addEventListener('change', change); form?.addEventListener('submit', submit, true); schedule(true);
    return () => { active = false; serial++; clearTimeout(timer); root.removeEventListener('input', change); root.removeEventListener('change', change); form?.removeEventListener('submit', submit, true); refresh.current = null; };
  }, [api, fieldRoot, workerId, revision, disabled]);

  if (!api || disabled) return null;
  const proof = needsReview && allowed ? { match_key: result.match_key, reviewed: true, shared_phone_reason: reason.trim() } : null;
  return <section className={`worker-identity-check ${needsReview ? 'has-matches' : ''}`} aria-label="Existing worker check" ref={focus} tabIndex={-1}>
    {proof && <input type="hidden" name="identity_review" value={JSON.stringify(proof)} />}
    <div className="worker-identity-status" role="status">
      {state.status === 'checking' ? 'Checking existing workers…' : state.status === 'error' ? state.error : needsReview ? <strong>{result.blocked ? 'Existing worker found — open their record' : `${result.total} possible ${result.total === 1 ? 'match' : 'matches'} — review before saving`}</strong> : result?.unchanged ? 'Identity details unchanged.' : 'No existing worker matches these details.'}
      <Button variant="ghost" onClick={() => refresh.current?.()}>Check again</Button>
    </div>
    {needsReview && <>
      <ul className="worker-identity-matches">{result.matches.map(match => <li key={match.id}><div><strong>{match.name}</strong><small>{[match.employee_id && `Emp. ID ${match.employee_id}`, match.dob, match.agency, match.phone_display].filter(Boolean).join(' · ')}</small><small>{match.reasons.join(' · ')}</small></div><a href={`?view=workers&worker=${encodeURIComponent(match.id)}`} target="_blank" rel="noreferrer">Open worker</a></li>)}</ul>
      {result.total > result.matches.length && <p>Showing {result.matches.length} of {result.total} matches. Use worker search to see the remaining records.</p>}
      {result.blocked ? <p>Aadhaar or the same name, date of birth and phone already belongs to a registered worker. Use the existing record.</p> : <>
        {result.shared_phone && <Field label="Reason for shared phone" name="shared_phone_review_reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} placeholder="For example: family phone shared by two workers" />}
        <label className="worker-identity-review"><input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />I have reviewed these matches and confirmed this is a different worker.</label>
      </>}
    </>}
    {attempted && !allowed && <p role="alert">{state.status === 'checking' ? 'Please wait for the worker check to finish.' : state.status === 'error' ? 'Check existing workers again before saving.' : result?.blocked ? 'Open the existing worker instead of creating a duplicate.' : 'Review the matches and enter a shared-phone reason before saving.'}</p>}
  </section>;
}
