import { useRef, useState } from 'react';
import { Button, Field, Loading, Notice, StatusBadge, SurfacePanel, dateTime } from './components.jsx';
import { useResource } from './hooks.js';
import { FABReplenishmentExceptions } from './fab-replenishment-exceptions.jsx';
import './fab-replenishment.css';

export function FABReplenishment({ api, zone, inventory, onChanged }) {
  const root = `/fab/zones/${zone.id}/replenishment-requests`;
  const resource = useResource(api, root);
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [exceptionEditor, setExceptionEditor] = useState(null);
  const saving = useRef(false);
  const data = resource.data;
  const openRequest = data?.items?.some(row => !['Completed', 'Rejected', 'Cancelled', 'Closed with exceptions'].includes(row.status));
  const open = (operation, row) => {
    const lines = row?.items || inventory.map(item => ({template_id:item.template_id,name:item.medicine_name,
      requested:Math.max(0,item.required_quantity-item.available_quantity)}));
    setError('');
    setDraft({operation,row,key:crypto.randomUUID(),zoneVersion:zone.version,note:'',checked:false,lines,
      quantities:Object.fromEntries(lines.map(item => [item.template_id, String(operation==='confirm-receipt' ? (item.pending ?? item.issued-item.received) : item.requested)]))});
  };
  const labels = {create:'Send replenishment request',approve:'Approve request',reject:'Reject request',issue:'Issue approved supplies','confirm-receipt':'Confirm received quantities'};
  return <SurfacePanel title="Replenishment requests" className="fab-replenishment" action={!resource.loading && data?.can_request && <Button disabled={busy || !!draft || openRequest || !inventory.length} onClick={() => open('create')}>Request supplies</Button>}>
    <p className="section-note">Request → OHC review → Dispenser issue → Custodian receipt. Issued supplies stay in transit until receipt is confirmed.</p>
    <Notice>{error || resource.error}</Notice>
    {resource.loading ? <Loading /> : <>
      {draft && <form onSubmit={async event => {
        event.preventDefault(); if (saving.current) return;
        const payload=draft.payload || {request_key:draft.key,zone_version:draft.zoneVersion,note:draft.note,
          items:draft.lines.map(item=>({template_id:item.template_id,quantity:Number(draft.quantities[item.template_id] || 0)})),
          ...(draft.row ? {version:draft.row.version} : {})};
        saving.current=true;setDraft({...draft,payload});setBusy(true);setError('');
        try {await api.post(draft.operation==='create' ? root : `${root}/${draft.row.id}/${draft.operation}`,payload);setDraft(null);resource.reload();onChanged();}
        catch(failure){setError(failure.message);resource.reload();}
        finally{saving.current=false;setBusy(false);}
      }}><fieldset className="worker-fieldset" disabled={busy}><legend>{labels[draft.operation]}</legend>
        {draft.lines.map(item=><div className="form-grid" key={item.template_id}><strong>{item.name}</strong>
          {['create','approve','confirm-receipt'].includes(draft.operation) ? <Field label={`Quantity for ${item.name}`} disabled={!!draft.payload} type="number" min="0" max={draft.operation==='create'?1000000:draft.operation==='approve'?item.requested:(item.pending ?? item.issued-item.received)} step="1" required value={draft.quantities[item.template_id]} onChange={event=>setDraft({...draft,checked:false,quantities:{...draft.quantities,[item.template_id]:event.target.value}})} /> : <span>{draft.operation==='issue' ? item.approved : item.requested} units</span>}
        </div>)}
        <Field label="Note" disabled={!!draft.payload} multiline rows={2} maxLength={1000} required={draft.operation==='reject'} value={draft.note} onChange={event=>setDraft({...draft,note:event.target.value})} />
        {draft.operation==='confirm-receipt' && <label className="clinical-review-check"><input type="checkbox" disabled={!!draft.payload} required checked={draft.checked} onChange={event=>setDraft({...draft,checked:event.target.checked})} />I have checked the received items and quantities.</label>}
        {draft.payload && error && <p>Retry to check the same save safely. To change details, cancel and refresh the box first.</p>}
        <div className="form-actions"><Button variant="secondary" onClick={()=>{setDraft(null);if(draft.payload)onChanged();}}>Cancel</Button><Button type="submit" busy={busy}>{draft.payload && error ? 'Retry save' : labels[draft.operation]}</Button></div>
      </fieldset></form>}
      {!data?.items?.length && <p>No replenishment requests for this box.</p>}
      {data?.items?.map(row=><section className="fab-replenishment-request" key={row.id}>
        <div className="section-heading"><strong>{dateTime(row.created_at)}</strong><StatusBadge tone={row.status==='Completed'?'success':row.status==='Rejected'?'warning':'info'}>{row.status}</StatusBadge></div>
        <p>Requested by {row.requester.name}{row.note && ` · ${row.note}`}</p>
        {row.items.map(item=><div className="fab-replenishment-item" key={item.template_id}><strong>{item.name}</strong><dl className="fab-replenishment-balances">{[['Requested',item.requested],['Approved',item.approved],['Issued',item.issued],['Received',item.received],...(item.damaged?[['Damaged',item.damaged]]:[]),...(item.lost?[['Lost',item.lost]]:[]),['Pending receipt',item.pending ?? item.issued-item.received]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>)}
        {row.batches?.length > 0 && <details><summary>Issued batch details</summary>{row.batches.map((batch,index)=><p key={index}>{batch.name} · {batch.brand || 'No brand recorded'} · Batch {batch.number} · Expiry {batch.expiry_date || 'Not recorded'} · Issued {batch.quantity} · Received {batch.received}{batch.damaged>0 && ` · Damaged ${batch.damaged}`}{batch.lost>0 && ` · Lost ${batch.lost}`} · Pending {batch.pending ?? batch.quantity-batch.received}</p>)}</details>}
        {row.reviewer && <p className="section-note">Reviewed by {row.reviewer.name} · {row.reviewer.note}</p>}
        {row.issuer && <p className="section-note">Issued by {row.issuer.name}{row.issuer.note && ` · ${row.issuer.note}`}</p>}
        {row.recipient && <p className="section-note">Last receipt confirmed by {row.recipient.name}</p>}
        {row.receipts?.length > 0 && <details><summary>Receipt history</summary>{row.receipts.map((receipt,index)=><div key={index}><strong>{receipt.recipient.name} · {dateTime(receipt.recipient.at)}</strong>{receipt.note && <p>{receipt.note}</p>}{row.items.filter(item=>receipt.quantities[item.template_id]>0).map(item=><p key={item.template_id}>{item.name}: {receipt.quantities[item.template_id]}</p>)}</div>)}</details>}
        <div className="form-actions">
          {row.status==='Requested' && data.can_review && <><Button disabled={busy || !!draft || !!exceptionEditor} onClick={()=>open('approve',row)}>Review quantities</Button><Button variant="secondary" disabled={busy || !!draft || !!exceptionEditor} onClick={()=>open('reject',row)}>Reject request</Button></>}
          {row.status==='Approved' && data.can_issue && <Button disabled={busy || !!draft || !!exceptionEditor || row.exceptions?.some(entry=>entry.status==='Pending')} onClick={()=>open('issue',row)}>Issue supplies</Button>}
          {['Issued','Partially received'].includes(row.status) && data.can_receive && <Button disabled={busy || !!draft || !!exceptionEditor || row.exceptions?.some(entry=>entry.status==='Pending')} onClick={()=>open('confirm-receipt',row)}>Record receipt</Button>}
        </div>
        <FABReplenishmentExceptions key={row.id} api={api} root={root} row={row} zoneVersion={zone.version} canReport={data.can_report} blocked={busy || !!draft || (!!exceptionEditor && exceptionEditor!==row.id)} onEditing={setExceptionEditor} onChanged={onChanged} />
      </section>)}
    </>}
  </SurfacePanel>;
}
