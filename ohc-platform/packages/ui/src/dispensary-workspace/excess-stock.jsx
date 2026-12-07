import { useState } from 'react';
import { Button, Field, Notice, SurfacePanel, Pagination } from '../components.jsx';
import { useResource } from '../hooks.js';
import { canAccess } from '../access.js';
import { RecordDialog } from '../record-dialog.jsx';

const base='/dispensing/reconciliation/excess';
export function ExcessStockPage({api,session,requestsOnly=false,onChanged,active=true}) {
  const [search,setSearch]=useState(''),[page,setPage]=useState(1),[status,setStatus]=useState('Pending'),[revision,setRevision]=useState(0);
  const [batch,setBatch]=useState(null),[physical,setPhysical]=useState(''),[reason,setReason]=useState(''),[key,setKey]=useState(()=>crypto.randomUUID());
  const [decision,setDecision]=useState(null),[decisionReason,setDecisionReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const stock=useResource(api,`/dispensing/reconciliation/stock?search=${encodeURIComponent(search)}&page=${page}&page_size=10&revision=${revision}`);
  const [requestPage,setRequestPage]=useState(1);
  const history=useResource(api,`${base}?status=${status}&page=${requestPage}&revision=${revision}&active=${active}`);
  const rows=history.data;
  const canWrite=canAccess(session,'stock:reconcile');
  return <div className="excess-stock-page"><Notice success>{message}</Notice><Notice>{error}</Notice>
    {!requestsOnly && <SurfacePanel title="Report excess stock"><p className="section-note">Found more stock than recorded? Select the original batch, enter the physical count and explain the difference. Stock changes only after another OHC Administrator approves.</p>
      <Field label="Find a batch" type="search" placeholder="Medicine, brand or supplier" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} />
      <Notice>{stock.error}</Notice>
      <div className="excess-batch-list">{stock.data?.items.map(row=><div key={row.id}><span><strong>{row.item_name}</strong><small>Batch {row.number} · {row.brand||'No brand'} · Recorded: {row.units}</small></span><Button variant="secondary" disabled={!canWrite||busy||row.is_expired} onClick={()=>{setBatch(row);setPhysical('');setReason('');setKey(crypto.randomUUID());setError('');}}>Report excess</Button></div>)}</div>
      {stock.data?.total>10&&<Pagination page={page} total={stock.data.total} pageSize={10} onPage={setPage} />}
      {!stock.loading&&!stock.data?.items.length&&<p>No matching batches. Receive a delivery first if this is new stock.</p>}
      {batch&&<form className="excess-request-form" onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{const saved=await api.post(base,{request_key:key,batch_id:batch.id,batch_version:batch.version,physical_units:Number(physical),reason});setMessage(`Request ${saved.number} sent for approval. Stock is unchanged.`);setBatch(null);setRevision(v=>v+1);}catch(e){setError(e.message);}finally{setBusy(false);}}}>
        <strong>{batch.item_name} · Batch {batch.number} · Recorded: {batch.units}</strong>
        <div className="form-grid"><Field label="Physical count" type="number" required min={batch.units+1} max="1000000000" step="1" value={physical} disabled={busy} onChange={e=>setPhysical(e.target.value)} /><Field label="Reason for excess" required minLength={10} maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)} /></div>
        <p>Proposed increase: {physical?Math.max(0,Number(physical)-batch.units):'—'}</p><div className="form-actions"><Button type="submit" disabled={busy||!canWrite} busy={busy}>Send for approval</Button><Button variant="secondary" disabled={busy} onClick={()=>setBatch(null)}>Cancel</Button></div>
      </form>}
    </SurfacePanel>}
    <SurfacePanel title="Excess-stock requests" action={<Button variant="secondary" disabled={busy} onClick={()=>setRevision(v=>v+1)}>Refresh requests</Button>}><Field label="Request status" value={status} onChange={e=>{setStatus(e.target.value);setRequestPage(1);}}>{['Pending','Approved','Rejected','All'].map(v=><option key={v}>{v}</option>)}</Field><Notice>{history.error}</Notice>
      <div className="excess-request-list">{rows?.items.map(row=><article key={row.id}><header><strong>Request {row.number} · {row.batch.item_name}</strong><span>{row.status}</span></header><p>Batch {row.batch.number} · Recorded {row.recorded_units} · Counted {row.physical_units} · Increase +{row.extra_units}</p><p>{row.reason}</p><small>Requested by {row.requester.name} · {new Date(row.requested_at).toLocaleString()}</small>{row.approver&&<p>{row.status} by {row.approver.name} · {row.decision_reason}</p>}
        {row.status==='Pending'&&session.user.role==='ADMIN'&&canWrite&&(row.requester.id===session.user.id?<p>Another OHC Administrator must review your request.</p>:<div className="form-actions">{['Approved','Rejected'].map(value=><Button key={value} disabled={busy} variant={value==='Approved'?'primary':'secondary'} onClick={()=>{setDecision({row,value});setDecisionReason('');setError('');}}>{value==='Approved'?'Approve':'Reject'}</Button>)}</div>)}
      </article>)}</div>{!history.loading&&!rows?.items.length&&<p>No {status==='All'?'':status.toLowerCase()} requests.</p>}
      {rows?.total>20&&<Pagination page={requestPage} total={rows.total} pageSize={20} onPage={setRequestPage} />}
    </SurfacePanel>
    {decision&&<RecordDialog title={decision.value==='Approved'?'Approve excess stock':'Reject excess stock'} busy={busy} onClose={()=>{if(!busy)setDecision(null);}}><p>{decision.row.batch.item_name} · Batch {decision.row.batch.number}</p><p>Recorded {decision.row.recorded_units} → Counted {decision.row.physical_units} (+{decision.row.extra_units})</p><p>Requested by {decision.row.requester.name}: {decision.row.reason}</p><form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{await api.post(`${base}/${decision.row.id}/decision`,{version:decision.row.version,decision:decision.value,reason:decisionReason});setMessage(decision.value==='Approved'?'Approved. The original batch balance and stock movement are updated.':'Rejected. Stock is unchanged.');setDecision(null);setRevision(v=>v+1);onChanged?.();}catch(e){setError(e.message);}finally{setBusy(false);}}}><Field label="Decision reason" required minLength={10} maxLength={1000} value={decisionReason} disabled={busy} onChange={e=>setDecisionReason(e.target.value)} /><Notice>{error}</Notice><div className="form-actions"><Button type="submit" busy={busy} disabled={busy}>{decision.value==='Approved'?'Confirm approval':'Confirm rejection'}</Button></div></form></RecordDialog>}
  </div>;
}
