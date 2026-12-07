import {useRef, useState} from 'react';
import {Button, Field, Notice, Pagination, StatusBadge, dateTime} from './components.jsx';
import {RecordDialog} from './record-dialog.jsx';
import {useResource} from './hooks.js';
import './fab-excess.css';

export function FABExcessRequests({api, revision=0, blocked=false, onChanged}) {
 const [status,setStatus]=useState('Pending'),[page,setPage]=useState(1),[decision,setDecision]=useState(null);
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[attempt,setAttempt]=useState(null);
 const lock=useRef(false);
 const resource=useResource(api,`/fab/excess-stock?status=${status}&page=${page}&revision=${revision}`);
 const choose=(row,value)=>{setDecision({row,value,key:crypto.randomUUID()});setReason('');setError('');setAttempt(null);};
 const save=async recover=>{
  if(lock.current||blocked)return;
  const payload=recover?attempt:{request_key:decision.key,zone_version:decision.row.zone_version,version:decision.row.version,decision:decision.value,reason:reason.trim()};
  if(!payload||payload.reason.length<10)return;
  lock.current=true;setBusy(true);setError('');
  try{await api.post(`/fab/zones/${decision.row.zone_id}/excess-stock/${decision.row.id}/decision`,payload);
   setMessage(payload.decision==='Approved'?'Approved. The First Aid Box batch and stock movement are updated.':'Rejected. Stock is unchanged.');
   setDecision(null);setAttempt(null);resource.reload();onChanged?.();
  }catch(failure){setError(failure.message);setAttempt(!failure.status||failure.status>=500?payload:null);}
  finally{lock.current=false;setBusy(false);}
 };
 return <section className="surface-panel fab-excess-requests" aria-label="First Aid Box excess-stock requests">
  <header className="fab-excess-heading"><div><h2>Excess-stock requests</h2><p>A different OHC Administrator must approve each increase.</p></div><div className="fab-excess-tools"><Field label="Request status" value={status} disabled={busy||blocked||!!attempt} onChange={e=>{setStatus(e.target.value);setPage(1);}}>{['Pending','Approved','Rejected','All'].map(value=><option key={value}>{value}</option>)}</Field><Button variant="secondary" disabled={busy||blocked||!!attempt} onClick={resource.reload}>Refresh requests</Button></div></header>
  <Notice success>{message}</Notice><Notice>{resource.error}</Notice>
  {resource.loading?<p role="status">Loading requests…</p>:resource.error?<Button variant="secondary" onClick={resource.reload}>Try again</Button>:resource.data?.items.length?<div className="fab-excess-list">{resource.data.items.map(row=><article key={row.id}>
   <header><div><strong>{row.batch.item_name}</strong><span>{row.zone.name}{row.zone.location?` · ${row.zone.location}`:''} · Batch {row.batch.number} · Request {row.number}</span></div><StatusBadge tone={row.status==='Pending'?'warning':row.status==='Approved'?'success':'neutral'}>{row.status}</StatusBadge></header>
   <div className="fab-excess-balances"><span>Recorded <strong>{row.recorded_units}</strong></span><span>Counted <strong>{row.physical_units}</strong></span><span>Proposed increase <strong>+{row.extra_units}</strong></span></div>
   <p>{row.reason}</p><small>Requested by {row.requester.name} · {dateTime(row.requested_at)}</small>
   {row.approver&&<p className="fab-excess-decision">{row.status} by {row.approver.name} · {dateTime(row.decided_at)}<br/>{row.decision_reason}</p>}
   {row.status==='Pending'&&(row.can_decide?<div className="form-actions"><Button permission="fab:manage" disabled={busy||blocked} onClick={()=>choose(row,'Approved')}>Approve</Button><Button permission="fab:manage" variant="secondary" disabled={busy||blocked} onClick={()=>choose(row,'Rejected')}>Reject</Button></div>:<p className="section-note">{row.own_request?'Another OHC Administrator must review your request.':'Awaiting review by an OHC Administrator.'}</p>)}
  </article>)}</div>:<p className="section-note">No {status==='All'?'':status.toLowerCase()+' '}excess-stock requests.</p>}
  {resource.data?.total>20&&<Pagination page={page} total={resource.data.total} pageSize={20} onPage={setPage}/>}
  {decision&&<RecordDialog className="fab-excess-dialog" title={decision.value==='Approved'?'Approve excess stock':'Reject excess stock'} busy={busy||!!attempt} onClose={()=>{if(!busy&&!attempt)setDecision(null);}} trapFocus>
   <strong>{decision.row.batch.item_name}</strong><p>{decision.row.zone.name} · Batch {decision.row.batch.number}</p>
   <div className="fab-excess-balances"><span>Recorded <strong>{decision.row.recorded_units}</strong></span><span>Counted <strong>{decision.row.physical_units}</strong></span><span>Increase <strong>+{decision.row.extra_units}</strong></span></div>
   <p>Requested by {decision.row.requester.name}: {decision.row.reason}</p>
   <form onSubmit={e=>{e.preventDefault();void save(false);}}><Field label="Decision reason" required minLength={10} maxLength={1000} multiline value={reason} disabled={busy||!!attempt} onChange={e=>setReason(e.target.value)}/><Notice>{error}</Notice>
    {attempt&&<p className="section-note">The save was not confirmed. Confirm the same decision before continuing.</p>}
    <div className="form-actions">{attempt?<Button permission="fab:manage" busy={busy} onClick={()=>save(true)}>Confirm decision save</Button>:<><Button variant="secondary" disabled={busy||blocked} onClick={()=>setDecision(null)}>Cancel</Button><Button permission="fab:manage" type="submit" busy={busy} disabled={busy||blocked}>{decision.value==='Approved'?'Confirm approval':'Confirm rejection'}</Button></>}</div>
   </form>
  </RecordDialog>}
 </section>;
}
