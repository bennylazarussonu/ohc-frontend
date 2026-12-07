import {useEffect,useRef,useState} from 'react';
import {Field,dateTime} from './components.jsx';
import {preemploymentVitals} from './clinical-examination-fields.jsx';

const readingValue=(key,value)=>key==='temperature'?Math.round((Number(value)*9/5+32)*10)/10:value;
export function PreemploymentVitals({api,record,disabled=false}){
 const saved=record.vitals,example=!saved?record.classroom_prefill?.vitals:null;
 const [values,setValues]=useState(()=>Object.fromEntries(preemploymentVitals.map(([key])=>[key,saved?.[key]??example?.[key]??''])));
 const liveValues=useRef(values);
 const [sources,setSources]=useState([]),[note,setNote]=useState('');const edited=useRef(new Set());
 const workerId=record.source_worker_id||record.worker_id;
 useEffect(()=>{
  if(saved||example||!workerId||disabled)return;
  let current=true;
  api.request(`/workers/${workerId}/measurements?target=preemployment&exclude_id=${record.id}`).then(data=>{
   if(!current)return;
   if(data.worker_id!==workerId||record.date_of_examination!==data.today)return;
   const currentReadings=(data.current||[]).filter(row=>row.examination_date===data.today);
    const next={...liveValues.current},used=[];
    for(const row of currentReadings){const fields=[];
     for(const[key]of preemploymentVitals){
      if(key==='systolic'||key==='diastolic')continue;
      if(edited.current.has(key)||next[key]!==''||row.values?.[key]==null)continue;
      next[key]=key==='temperature'&&row.values.temperature_f!=null?row.values.temperature_f:readingValue(key,row.values[key]);fields.push(key);
     }
     if(!edited.current.has('systolic')&&!edited.current.has('diastolic')&&next.systolic===''&&next.diastolic===''&&row.values?.systolic!=null&&row.values?.diastolic!=null){next.systolic=row.values.systolic;next.diastolic=row.values.diastolic;fields.push('systolic','diastolic');}
     if(fields.length)used.push({...row,fields});
    }
    liveValues.current=next;setValues(next);if(used.length)setSources(used);
  }).catch(()=>{if(current)setNote('Saved readings could not be loaded. Enter current measurements.');});
  return()=>{current=false;};
 },[api,workerId,record.id,record.date_of_examination,saved,example,disabled]);
 const field=([key,label,step,max])=><Field key={key} label={label} name={key} type="number" step={step} min="0.1" max={max} required={!key.startsWith('chest_')} value={values[key]} onChange={e=>{edited.current.add(key);const next={...liveValues.current,[key]:e.target.value};liveValues.current=next;setValues(next);}}/>;
 return <>{sources.length>0&&<div className="preemp-reading-source" role="status">{sources.map(row=><p key={row.source+row.id}>From {row.label} {row.number} · {row.recorded_by?.name||'Recorder not recorded'}{row.recorded_at?` · ${dateTime(row.recorded_at)}`:''}</p>)}<small>Today’s recorded measurements. Review before saving; your entries are kept.</small></div>}{note&&<p className="section-note">{note}</p>}
 <div className="preemp-vital-grid">{preemploymentVitals.filter(([key])=>!key.startsWith('chest_')).map(field)}</div>
 <details className="clinical-reference preemp-optional-vitals" open={!!(saved?.chest_inspiration||saved?.chest_expiration)}><summary>Chest measurements · optional</summary><div className="form-grid">{preemploymentVitals.filter(([key])=>key.startsWith('chest_')).map(field)}</div></details></>;
}
