import { useState } from 'react';
import { ClipboardList, Trash2 } from 'lucide-react';
import { Button, Notice } from './components.jsx';
import { MedicinePicker } from './medicine-picker.jsx';
import { FABOpeningFields, FABOpeningDetails } from './fab-opening-stock.jsx';

export function FABBoxTemplate({ api, sourceZoneId, items, onChange, disabled, onBusyChange, openingEnabled=false, onOpeningEnabled, openingConfirmed=false, onOpeningConfirmed }) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[source,setSource]=useState(null),[adding,setAdding]=useState(false);
  const apply=async()=>{
    if(busy)return;
    setBusy(true);onBusyChange(true);setError('');
    try {
      const result=await api.request('/fab/box-template'+(sourceZoneId?'?source_zone_id='+encodeURIComponent(sourceZoneId):''));
      setSource(result);
      const known=new Set(items.map(item=>item.medicine_id));
      const current=new Map(result.items.map(item=>[item.medicine_id,item]));
      onChange([...items.map(item=>current.has(item.medicine_id)?{...item,medicine_version:current.get(item.medicine_id).medicine_version,medicine_name:current.get(item.medicine_id).medicine_name}:item),...result.items.filter(item=>!known.has(item.medicine_id))]);
    }catch(failure){setError(failure.message);}finally{setBusy(false);onBusyChange(false);}
  };
  return <section className="fab-template-editor" aria-label="New box contents">
    <div className="section-heading"><h3>Box contents <small>{items.length ? `${items.length} ${items.length===1?'item':'items'}` : 'Optional'}</small></h3><Button variant="secondary" disabled={disabled||busy} busy={busy} onClick={apply}><ClipboardList size={16} strokeWidth={1.5} aria-hidden="true" />{busy?'Loading items…':'Use box template'}</Button></div>
    <Notice>{error}</Notice>
    {source && <><p className="section-note">{source.source}. Review the items and target quantities for this location.</p>{source.unmatched?.length>0 && <details className="fab-template-missing"><summary>{source.unmatched.length} {source.unmatched.length===1?'item unavailable':'items unavailable'} in the current catalogue</summary><ul>{source.unmatched.map(name=><li key={name}>{name}</li>)}</ul></details>}</>}
    {!source && !items.length && <p className="section-note">Fill the item list in one click, then edit quantities or remove items.</p>}
    <FABOpeningFields items={items} onChange={onChange} confirmed={openingConfirmed} onConfirmed={onOpeningConfirmed} disabled={disabled||busy} allowEnable enabled={openingEnabled} onEnable={onOpeningEnabled}>{enabled=><div className="fab-template-lines">{items.map(item=><div key={item.medicine_id} className={`fab-template-line${enabled?' fab-template-with-opening':''}`}><span>{item.medicine_name}</span><label><span>Target quantity</span><input type="number" min="1" max="1000000000" step="1" required aria-label={`Target quantity for ${item.medicine_name}`} disabled={disabled||busy} value={item.required_quantity} onChange={event=>onChange(items.map(row=>row.medicine_id===item.medicine_id?{...row,required_quantity:event.target.value}:row))} /></label>{enabled && <label><span>Already in box</span><input type="number" min="0" max="1000000000" step="1" required aria-label={`Already in box for ${item.medicine_name}`} disabled={disabled||busy} value={item.opening_quantity??0} onChange={event=>onChange(items.map(row=>row.medicine_id===item.medicine_id?{...row,opening_quantity:event.target.value}:row))} /></label>}<Button variant="icon" aria-label={`Remove ${item.medicine_name} from template`} disabled={disabled||busy} onClick={()=>onChange(items.filter(row=>row.medicine_id!==item.medicine_id))}><Trash2 size={16} strokeWidth={1.5} aria-hidden="true" /></Button>{enabled && <FABOpeningDetails item={item} disabled={disabled||busy} onChange={next=>onChange(items.map(row=>row.medicine_id===item.medicine_id?next:row))} />}</div>)}</div>}</FABOpeningFields>
    <Button variant="ghost" disabled={disabled||busy} onClick={()=>setAdding(value=>!value)}>{adding?'Close item search':'Add another item'}</Button>
    {adding && <MedicinePicker api={api} value={null} disabled={disabled||busy} onSelect={master=>{if(!master)return;if(!items.some(item=>item.medicine_id===master.id))onChange([...items,{medicine_id:master.id,medicine_version:master.version,medicine_name:master.drug_name_and_dose,required_quantity:1}]);setAdding(false);}} />}
  </section>;
}
