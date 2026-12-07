import { useEffect, useId, useRef, useState } from 'react';
import { Activity, Check, ClipboardCheck, History, RefreshCw } from 'lucide-react';
import { Button, Field, dateTime } from './components.jsx';
import { dateOnly } from './worker-fields.jsx';
import './clinical-measurements.css';

const definitions = {
  weight: ['Weight', 'kg'], height: ['Height', 'cm'], pulse: ['Pulse', 'beats/min'],
  systolic: ['Systolic BP', 'mmHg'], diastolic: ['Diastolic BP', 'mmHg'], spo2: ['SpO₂', '%'], temperature: ['Temperature', '°C'],
};
function fieldsFor(record, target) {
  const values = record.values || {};
  if (target !== 'opd') return ['pulse','systolic','diastolic','spo2','height','weight'].filter(key => values[key] != null).map(key => ({ key, name: key, label: definitions[key][0], value: String(values[key]), unit: definitions[key][1] }));
  return [
    values.weight != null && { key:'weight',name:'opd_weight',label:'Weight',value:String(values.weight),unit:'kg' },
    values.temperature != null && { key:'temperature',name:'temperature',label:'Temperature',value:String(values.temperature),unit:'°C' },
    Number.isInteger(values.pulse) && { key:'pulse',name:'heart_rate',label:'Heart rate',value:String(values.pulse),unit:'beats/min' },
    values.systolic != null && values.diastolic != null && { key:'blood_pressure',name:'blood_pressure',label:'Blood pressure',value:`${values.systolic}/${values.diastolic}`,unit:'mmHg' },
    values.spo2 != null && { key:'spo2',name:'spo2',label:'SpO₂',value:String(values.spo2),unit:'%' },
  ].filter(Boolean);
}

function ReadingSet({ record, showValues = true }) {
  return <div className="measurement-record">
    <div className="measurement-source"><strong>{record.label}{record.number ? ` ${record.number}` : ''}</strong><span>Examination {dateOnly(record.examination_date)}</span></div>
    <p className="measurement-recorder">Recorded by <strong>{record.recorded_by?.name || 'Recorder not recorded'}</strong><span>{record.recorded_at ? dateTime(record.recorded_at) : 'Time not recorded'}</span></p>
    {record.updated_at && <p className="measurement-update">Last updated by {record.updated_by?.name || 'Recorder not recorded'} · {dateTime(record.updated_at)}</p>}
    {showValues && <dl className="measurement-values">{Object.entries(definitions).filter(([key]) => record.values?.[key] != null).map(([key,[label,unit]]) => <div key={key}><dt>{label}</dt><dd>{record.values[key]} <small>{unit}</small></dd></div>)}</dl>}
    {record.notes?.map(note => <p className="measurement-update" key={note}>{note}</p>)}
  </div>;
}

export function ClinicalMeasurements({ api, workerId, target, excludeId, encounterDate, disabled = false, onApplied }) {
  const root = useRef(null), generation = useRef(0);
  const [revision,setRevision] = useState(0), [state,setState] = useState({key:null});
  const [selected,setSelected] = useState(''), [review,setReview] = useState(null), [busy,setBusy] = useState(false);
  const [error,setError] = useState(''), [message,setMessage] = useState(''), [historyOpen,setHistoryOpen] = useState(false);
  const reviewId = useId(), key = `${workerId}:${target}:${excludeId || ''}`;
  const endpoint = `/workers/${encodeURIComponent(workerId || '')}/measurements?target=${target}${excludeId ? `&exclude_id=${excludeId}` : ''}`;
  useEffect(() => {
    let active = true; generation.current += 1;
    if (workerId) api.request(endpoint).then(data => { if(active) setState({key,data}); }).catch(failure => { if(active) setState({key,error:failure.message}); });
    return () => { active=false;generation.current+=1; };
  }, [api,workerId,key,endpoint,revision]);
  if (!workerId) return null;
  const data = state.key === key ? state.data : null;
  const current = Array.isArray(data?.current) ? data.current : [], previous = Array.isArray(data?.previous) ? data.previous : [];
  const record = current.find(row => `${row.source}:${row.id}` === selected) || current[0];
  const historical = encounterDate && encounterDate !== data?.today;
  const formField = field => root.current?.closest('form')?.elements.namedItem(field.name);
  const refresh = () => { setReview(null);setError('');setMessage('');setRevision(old=>old+1); };
  const begin = () => {
    if (!record || disabled || busy) return;
    const options=fieldsFor(record,target).map(field=>({...field,entered:!!formField(field)?.value.trim()}));
    setReview({key,record,options,selected:options.filter(field=>!field.entered).map(field=>field.key)});setError('');setMessage('');
  };
  const apply = async () => {
    if (!review || review.key !== key || busy || disabled) return;
    const request = generation.current, snapshot=review;
    setBusy(true);setError('');
    try {
      const latest = await api.request(`${endpoint}&source=${snapshot.record.source}&source_id=${snapshot.record.id}`);
      if(request !== generation.current) return;
      const fresh = latest.current?.find(row=>row.id===snapshot.record.id && row.source===snapshot.record.source);
      if(latest.worker_id!==workerId || !fresh || fresh.examination_date!==latest.today || fresh.version!==snapshot.record.version || Object.entries(snapshot.record.values).some(([name,value])=>fresh.values?.[name]!==value)) throw new Error('These readings changed or are no longer from today. Refresh and review them again. Your entries are kept.');
      let count=0;
      for(const field of snapshot.options.filter(item=>snapshot.selected.includes(item.key))) {
        const node=formField(field);
        if(!node || node.value.trim() || node.disabled || node.matches(':disabled')) continue;
        const prototype=node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype,'value').set.call(node,field.value);
        node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));count+=1;
      }
      setReview(null);setMessage(`${count} ${count===1?'reading added':'readings added'}. Existing entries were kept. Check the values before saving.`);onApplied?.();
    } catch(failure) { if(request===generation.current) setError(failure.message); }
    finally { if(request===generation.current) setBusy(false); }
  };
  const references = historical ? [...current,...previous] : previous;
  return <section className="clinical-measurement-reuse" ref={root} aria-label="Saved measurements">
    <div className="measurement-heading"><div><h3><Activity size={17} aria-hidden="true" />{historical?'Saved measurements · reference only':"Today’s measurements"}</h3><p>Review saved readings before using them. Your current entries are kept.</p></div><Button variant="ghost" aria-label="Refresh saved measurements" disabled={busy||disabled} onClick={refresh}><RefreshCw size={15} aria-hidden="true" /><span>Refresh</span></Button></div>
    {state.key!==key ? <p className="measurement-update">Finding saved readings…</p> : state.error ? <p className="measurement-error">Saved measurements could not be loaded. {state.error} Enter current readings manually or refresh.</p> : !historical && (record ? <>
      {current.length>1 && <Field label="Choose a saved set" value={`${record.source}:${record.id}`} disabled={busy||disabled} onChange={event=>{setSelected(event.target.value);setReview(null);setError('');setMessage('');}}>{current.map(row=><option value={`${row.source}:${row.id}`} key={`${row.source}:${row.id}`}>{row.label} {row.number} · {row.recorded_by?.name || 'Recorder not recorded'} · {row.recorded_at?dateTime(row.recorded_at):'Time not recorded'}</option>)}</Field>}
      <ReadingSet record={record} showValues={!review}/>{!review && <Button variant="secondary" disabled={busy||disabled||!fieldsFor(record,target).length} aria-expanded={!!review} aria-controls={reviewId} onClick={begin}><ClipboardCheck size={15} aria-hidden="true" />Review values to use</Button>}
    </> : <p className="measurement-update">No measurements saved today. Enter current readings below.</p>)}
    {review?.key===key && <div className="measurement-review" id={reviewId} role="group" aria-label="Review measurements to use"><h4>Select readings for this examination</h4><p>Only selected readings with empty fields will be added.</p><div className="measurement-options">{review.options.map(field=><label key={field.key}><input type="checkbox" checked={review.selected.includes(field.key)} disabled={busy||disabled||field.entered} onChange={event=>setReview(old=>({...old,selected:event.target.checked?[...old.selected,field.key]:old.selected.filter(value=>value!==field.key)}))}/><span><strong>{field.label}</strong><span>{field.value} {field.unit}{field.entered?' · already entered; kept':''}</span></span></label>)}</div><div className="measurement-actions"><Button variant="secondary" disabled={busy} onClick={()=>setReview(null)}>Keep entering manually</Button><Button busy={busy} disabled={busy||disabled||!review.selected.length} onClick={apply}><Check size={15} aria-hidden="true" />Use reviewed measurements ({review.selected.length})</Button></div></div>}
    {error && <p className="measurement-error" role="alert">{error}</p>}{message && <p className="measurement-applied" role="status">{message}</p>}
    {!!references.length && <details className="measurement-history" onToggle={event=>setHistoryOpen(event.currentTarget.open)}><summary><History size={15} aria-hidden="true" />Earlier measurements ({references.length}) — reference only</summary>{historyOpen && <div role="group" aria-label="Earlier measurements">{references.map(row=><ReadingSet key={`${row.source}:${row.id}`} record={row}/>)}</div>}</details>}
  </section>;
}
