import { useEffect, useState } from 'react';
import { ClipboardList, Trash2 } from 'lucide-react';
import { Button, Notice } from './components.jsx';
import { MedicinePicker } from './medicine-picker.jsx';
import { FABOpeningFields, FABOpeningDetails } from './fab-opening-stock.jsx';

export function FABBoxTemplate({ api, items, onChange, disabled, onBusyChange, onReadyChange, openingEnabled=false, onOpeningEnabled, openingConfirmed=false, onOpeningConfirmed }) {
  const [reload,setReload]=useState(0),[state,setState]=useState({key:null}),[adding,setAdding]=useState(false);
  const busy=state.key!==reload, error=state.error||'', source=state.source;
  useEffect(()=>{
    let active=true;
    onBusyChange(true);onReadyChange(false);
    api.request('/fab/box-template').then(result=>{
      if(!active)return;
      if(!Array.isArray(result.items)||!Array.isArray(result.unmatched))throw new Error('Unable to load the box contents. Please retry.');
      onChange(result.items);
      setState({key:reload,source:result});
      onReadyChange(result.kind!=='company_standard'||!result.unmatched.length);
    }).catch(failure=>{if(active)setState({key:reload,error:failure.message});}).finally(()=>{if(active)onBusyChange(false);});
    return ()=>{active=false;};
  },[api,onBusyChange,onChange,onReadyChange,reload]);
  const apply=()=>{
    if(busy)return;
    if(items.length&&!window.confirm('Restore the standard contents? This replaces your draft items and clears any opening counts.'))return;
    setReload(value=>value+1);
  };
  return <section className="fab-template-editor" aria-label="New box contents">
    <div className="section-heading"><h3>Box contents <small>{items.length ? `${items.length} ${items.length===1?'item':'items'}` : busy?'Loading…':'0 items'}</small></h3><Button variant="secondary" disabled={disabled||busy} busy={busy} onClick={apply}><ClipboardList size={16} strokeWidth={1.5} aria-hidden="true" />{busy?'Loading items…':error?'Retry loading contents':'Restore standard contents'}</Button></div>
    <Notice>{error}</Notice>
    {source && <><p className="section-note">{source.source}. Review or edit the standard quantities for this box. Actual opening stock is recorded separately.</p>{source.kind==='company_standard' && source.standard_rows>items.length && <p className="section-note">The supplied list contains the 4-inch crepe bandage twice; its standard quantity is combined as two rolls.</p>}{source.unmatched?.length>0 && <details className="fab-template-missing"><summary>{source.unmatched.length} {source.unmatched.length===1?'item unavailable':'items unavailable'} in the current catalogue</summary><ul>{source.unmatched.map(name=><li key={name}>{name}</li>)}</ul></details>}</>}
    {busy && <p className="section-note" role="status">Loading standard box contents…</p>}{source?.kind==='company_standard' && source.unmatched?.length>0 && <p className="section-note" role="alert">Resolve the unavailable catalogue items and reload before saving this box.</p>}
    <FABOpeningFields items={items} onChange={onChange} confirmed={openingConfirmed} onConfirmed={onOpeningConfirmed} disabled={disabled||busy} allowEnable enabled={openingEnabled} onEnable={onOpeningEnabled}>{enabled=><div className="fab-template-lines">{items.map(item=><div key={item.medicine_id} className={`fab-template-line${enabled?' fab-template-with-opening':''}`}><span>{item.medicine_name}{item.category && <small className="fab-template-category">{item.category}</small>}</span><label><span>Target quantity</span><input type="number" min="1" max="1000000000" step="1" required aria-label={`Target quantity for ${item.medicine_name}`} disabled={disabled||busy} value={item.required_quantity} onChange={event=>onChange(items.map(row=>row.medicine_id===item.medicine_id?{...row,required_quantity:event.target.value}:row))} /></label>{enabled && <label><span>Already in box</span><input type="number" min="0" max="1000000000" step="1" required aria-label={`Already in box for ${item.medicine_name}`} disabled={disabled||busy} value={item.opening_quantity??0} onChange={event=>onChange(items.map(row=>row.medicine_id===item.medicine_id?{...row,opening_quantity:event.target.value}:row))} /></label>}<Button variant="icon" aria-label={`Remove ${item.medicine_name} from template`} disabled={disabled||busy} onClick={()=>onChange(items.filter(row=>row.medicine_id!==item.medicine_id))}><Trash2 size={16} strokeWidth={1.5} aria-hidden="true" /></Button>{enabled && <FABOpeningDetails item={item} disabled={disabled||busy} onChange={next=>onChange(items.map(row=>row.medicine_id===item.medicine_id?next:row))} />}</div>)}</div>}</FABOpeningFields>
    <Button variant="ghost" disabled={disabled||busy} onClick={()=>setAdding(value=>!value)}>{adding?'Close item search':'Add another item'}</Button>
    {adding && <MedicinePicker api={api} value={null} disabled={disabled||busy} onSelect={master=>{if(!master)return;if(!items.some(item=>item.medicine_id===master.id))onChange([...items,{medicine_id:master.id,medicine_version:master.version,medicine_name:master.drug_name_and_dose,required_quantity:1}]);setAdding(false);}} />}
  </section>;
}
