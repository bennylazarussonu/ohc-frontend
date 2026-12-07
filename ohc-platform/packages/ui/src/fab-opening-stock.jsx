import { useRef, useState } from 'react';
import { Button, Field, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';

export function FABOpeningDetails({ item, onChange, disabled }) {
  return Number(item.opening_quantity)>0 && <details className="fab-opening-details"><summary>Brand / expiry details, if available</summary><div className="form-grid"><Field label="Brand (optional)" aria-label={`Brand for ${item.medicine_name}`} maxLength={200} disabled={disabled} value={item.brand||''} onChange={event=>onChange({...item,brand:event.target.value})} /><Field label="Expiry date (optional)" aria-label={`Expiry for ${item.medicine_name}`} type="date" disabled={disabled} value={item.expiry_date||''} onChange={event=>onChange({...item,expiry_date:event.target.value})} /></div></details>;
}

export function FABOpeningFields({ items, onChange, confirmed, onConfirmed, disabled = false, allowEnable = false, enabled = true, onEnable, children }) {
  const change = next => {onConfirmed(false);onChange(next);};
  return <section className="fab-opening-fields" aria-label="Opening stock counts">
    {allowEnable && <Field label="This box already contains supplies" type="checkbox" checked={enabled} disabled={disabled||(!items.length&&!enabled)} onChange={event=>{onConfirmed(false);onEnable(event.target.checked);}} />}
    {enabled && <>
      <div className="section-heading"><div><h3>Already in box</h3><p className="section-note">Record usable supplies already at this location. Store transfers must use Supply requests.</p></div><Button variant="secondary" disabled={disabled||!items.length} onClick={()=>change(items.map(item=>({...item,opening_quantity:item.required_quantity})))}>Use target quantities</Button></div>
    </>}
    {children ? children(enabled,change) : enabled && <div className="fab-opening-lines">{items.map((item,index)=><div className="fab-opening-line" key={item.template_id||item.medicine_id}>
      <div className="fab-opening-count"><div><strong>{item.medicine_name}</strong><span>Target: {item.required_quantity}</span></div><Field label="Already in box" aria-label={`Already in box for ${item.medicine_name}`} type="number" min="0" max="1000000000" step="1" required disabled={disabled} value={item.opening_quantity??0} onChange={event=>change(items.map((row,i)=>i===index?{...row,opening_quantity:event.target.value}:row))} /></div>
      <FABOpeningDetails item={item} disabled={disabled} onChange={next=>change(items.map((row,i)=>i===index?next:row))} />
    </div>)}</div>}
    {enabled && <Field label="I have checked these starting counts against the usable supplies already in this box" type="checkbox" required checked={confirmed} disabled={disabled} onChange={event=>onConfirmed(event.target.checked)} />}
  </section>;
}

export function FABOpeningDialog({ api, data, onClose, onSaved, onBusyChange }) {
  const [items,setItems]=useState(()=>data.inventory.map(item=>({...item,opening_quantity:0})));
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(null);
  const lock=useRef(false);
  const save=async recovery=>{
    if(lock.current||(!recovery&&(!confirmed||!items.some(item=>Number(item.opening_quantity)>0))))return;
    const payload=recovery?attempt:{request_key:crypto.randomUUID(),zone_version:data.zone.version,confirmed,items:items.map(item=>({template_id:item.template_id,opening_quantity:Number(item.opening_quantity||0),brand:item.brand||'',expiry_date:item.expiry_date||null}))};
    lock.current=true;setBusy(true);onBusyChange(true);setError('');
    try{await api.post(`/fab/zones/${data.zone.id}/opening-stock`,payload);onSaved();}
    catch(failure){setError(failure.message);setAttempt(!failure.status||failure.status>=500?payload:null);}
    finally{lock.current=false;setBusy(false);onBusyChange(false);}
  };
  return <RecordDialog title="Record opening stock" className="fab-box-dialog" wide busy={busy} onClose={onClose}>
    <p>{data.zone.zone_name} · {data.zone.location}</p>
    <form onSubmit={event=>{event.preventDefault();save(false);}}>
      <FABOpeningFields items={items} onChange={setItems} confirmed={confirmed} onConfirmed={setConfirmed} disabled={busy||!!attempt} />
      <Notice>{error}</Notice>
      {attempt ? <><p className="section-note">The save could not be confirmed. Your counts are kept; confirm the same save before editing.</p><Button disabled={busy} busy={busy} onClick={()=>save(true)}>Confirm opening stock save</Button></> : <Button type="submit" busy={busy} disabled={busy||!confirmed||!items.some(item=>Number(item.opening_quantity)>0)}>Save opening stock</Button>}
    </form>
  </RecordDialog>;
}
