import { useEffect, useState } from 'react';

import { Box, Plus, Search, Settings2, RefreshCw, SlidersHorizontal } from 'lucide-react';

import { Button, Empty, Field, Loading, Notice, StatusBadge } from './components.jsx';

import { Pagination } from './components/ui/ohc';

import { boxCode } from './fab-box-details.jsx';

import { FABInspectionSchedule } from './fab-inspections.jsx';

import './fab-directory.css';



export const inspectionDate = value => value ? new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date(value.length===10?`${value}T00:00:00+05:30`:value)) : 'Not recorded';

const filters=[['all','Any condition'],['due','Inspection due'],['pending','Needs verification'],['not_inspected','Not inspected'],['low_stock','Low stock'],['expiring','Expiring items'],['expired','Expired items'],['unassigned','Unassigned']];



export function useFABDirectory(api) {

  const [criteria,setCriteria]=useState({search:'',attention:'all',location:'',holder:'',sort:'attention',status:'active'});

  const [query,setQuery]=useState(''),[page,setPage]=useState(1),[revision,setRevision]=useState(0);

  const [state,setState]=useState({key:null,api:null,data:null,error:''});

  useEffect(()=>{const timer=setTimeout(()=>{setQuery(criteria.search.trim());},250);return()=>clearTimeout(timer);},[criteria.search]);

  const params=new URLSearchParams({page:String(page),page_size:'40',search:query,attention:criteria.attention,location:criteria.location,holder:criteria.holder,sort:criteria.sort,status:criteria.status});

  const path=`/fab/directory?${params}`,sessionVersion=api.sessionVersion,key=`${path}:${revision}:${sessionVersion}`;

  useEffect(()=>{let active=true;api.request(path).then(data=>{if(active&&api.sessionVersion===sessionVersion){setState({key,api,sessionVersion,data,error:''});if(page>1&&(page-1)*40>=data.total)setPage(Math.max(1,Math.ceil(data.total/40)));}}).catch(e=>{if(active&&api.sessionVersion===sessionVersion)setState({key,api,sessionVersion,data:null,error:e.message});});return()=>{active=false;};},[api,path,key,page,sessionVersion]);

  const loading=state.key!==key || state.api!==api || criteria.search.trim()!==query;

  const resource={data:state.api===api&&state.sessionVersion===sessionVersion?state.data:null,error:loading?'':state.error,loading,reload:()=>setRevision(value=>value+1)};

  const change=(field,value)=>{setCriteria(old=>({...old,[field]:value,...(field==='status'?{attention:'all'}:{})}));setPage(1);};

  return {resource,criteria,page,change,onPage:setPage,clear:()=>{setCriteria({search:'',attention:'all',location:'',holder:'',sort:'attention',status:'active'});setQuery('');setPage(1);}};

}



export function FABDirectory({api,directory,blocked,onSelect,onAdd,onChanged,approvals}) {

  const {resource,criteria,page,change,onPage,clear}=directory,{data,loading,error}=resource;

  const [schedule,setSchedule]=useState(false),[expandedFilters,setExpandedFilters]=useState(false);

  const active=criteria.search || criteria.attention!=='all' || criteria.location || criteria.holder;

  return <section className="fab-directory" aria-label="First Aid Box directory">

    <div className="fab-directory-heading"><div className="fab-directory-list-status"><h2 className="sr-only">{data?.assigned_only?'My First Aid Boxes':'All First Aid Boxes'}</h2><div role="group" aria-label="Box status">{[['active','Active'],['archived','Archived'],['all','All']].map(([value,label])=><Button key={value} variant="ghost" aria-pressed={criteria.status===value} onClick={()=>change('status',value)}>{label}<span>{data?.status_counts?.[value]??(value==='active'?data?.total||0:0)}</span></Button>)}</div><span className="fab-directory-result-count">{loading?'Loading…':`${data?.total || 0} matching boxes · 40 per page`}</span></div><div className="fab-directory-actions">{approvals}{data?.policy?.can_edit && <Button variant="secondary" disabled={blocked} aria-label="Inspection schedule" title={data.policy.configured?'Company inspection schedule':'Inspection schedule not set'} onClick={()=>setSchedule(true)}><Settings2 size={16} strokeWidth={1.5} aria-hidden="true"/>{!data.policy.configured&&<span className="fab-schedule-missing">Set schedule</span>}</Button>}<Button variant="ghost" disabled={blocked||loading} aria-label="Refresh box directory" onClick={resource.reload}><RefreshCw size={16} strokeWidth={1.5} aria-hidden="true"/></Button><Button permission="fab:manage" disabled={blocked} onClick={onAdd}><Plus size={16} strokeWidth={1.5} aria-hidden="true"/>Add box</Button></div></div>

    <div className="fab-directory-filters" data-expanded={expandedFilters}><div className="fab-directory-search"><Search size={16} strokeWidth={1.5} aria-hidden="true"/><Field label="Find a box" type="search" value={criteria.search} maxLength={200} placeholder="Box ID, holder, phone, vehicle or location" onChange={event=>change('search',event.target.value)}/></div><Button className="fab-directory-filter-toggle" variant="secondary" aria-expanded={expandedFilters} onClick={()=>setExpandedFilters(value=>!value)}><SlidersHorizontal size={16}/>Filters{(criteria.location||criteria.holder||criteria.sort!=='attention')?' •':''}</Button><div className="fab-directory-filter-options"><Field label="Location" value={criteria.location} onChange={event=>change('location',event.target.value)}><option value="">All locations</option>{(data?.locations||[]).map(value=><option key={value}>{value}</option>)}</Field><Field label="Holder" value={criteria.holder} onChange={event=>change('holder',event.target.value)}><option value="">All holders</option>{(data?.holders||[]).map(value=><option key={value}>{value}</option>)}</Field><Field label="Sort by" value={criteria.sort} onChange={event=>change('sort',event.target.value)}><option value="attention">Needs attention first</option><option value="code">Box ID</option><option value="location">Location</option><option value="holder">Holder</option></Field></div></div>

    <div className="fab-directory-quick-filters" role="group" aria-label="Quick box filters">{filters.map(([value,label])=><Button key={value} variant="secondary" aria-pressed={criteria.attention===value} onClick={()=>change('attention',value)}>{label}<span aria-label={`${data?.counts?.[value]||0} boxes`}>{data?.counts?.[value]||0}</span></Button>)}{active && <Button variant="ghost" onClick={clear}>Clear filters</Button>}</div>

    {loading?<Loading/>:error?<><Notice>{error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry boxes</Button></>:data?.items.length?<><div className="fab-directory-grid">{data.items.map(zone=>{

      const status=zone.archived_at?'Archived':zone.expired_items>0?`${zone.expired_items} expired`:zone.inspection_status==='Pending verification'?'Review due':zone.inspection_status==='Recheck requested'?'Recheck':zone.inspection_status==='Overdue'?'Overdue':zone.low_items>0?'Low stock':zone.inspection_status==='Not inspected'?'Not inspected':zone.inspection_status;

      const due=zone.archived_at?inspectionDate(zone.archived_at):zone.next_inspection_due?new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'2-digit'}).format(new Date(`${zone.next_inspection_due}T12:00:00Z`)):(data.policy?.configured?'First check due':'No schedule');

      const holder=zone.holder_name || zone.custodian?.name || 'Holder not assigned';

      const placement=[zone.asset_reference,zone.location].filter(Boolean).join(' · ') || 'Location not recorded';

      const summary=`${zone.zone_name}. ${holder}${zone.holder_phone?' · '+zone.holder_phone:''}. ${placement}. ${zone.inspection_status}. Last inspected: ${inspectionDate(zone.last_inspected_at)}. Next due: ${zone.next_inspection_due||'Not set'}. Last stocked: ${inspectionDate(zone.last_stocked_at)}. ${zone.item_count} items; ${zone.low_items} low; ${zone.expired_items} expired; ${zone.expiring_batches} expiring.`;

      return <Button variant="secondary" className="fab-directory-card" key={zone.id} aria-label={`Open ${boxCode(zone)}`} title={summary} disabled={blocked} onClick={()=>onSelect(zone)}>

        <span className="fab-directory-tile-heading"><Box size={14} strokeWidth={1.5} aria-hidden="true"/><strong>{boxCode(zone)}</strong><span>{zone.zone_name}</span></span>

        <span className="fab-directory-tile-holder">{holder}</span>

        <span className="fab-directory-tile-placement">{placement}</span>

        <span className="fab-directory-tile-footer"><StatusBadge tone={zone.archived_at?'neutral':zone.expired_items>0?'error':status==='Verified'?'success':status==='Review due'?'info':'warning'}>{status}</StatusBadge><span title={zone.next_inspection_due?inspectionDate(zone.next_inspection_due):due}>{zone.archived_at?'':zone.next_inspection_due?'Due ':''}{due}</span></span>

      </Button>;

    })}</div><div className="fab-directory-pagination"><Pagination page={page} pageSize={40} total={data.total} loading={loading} error={!!error} onPage={onPage}/></div></>:<Empty title={active?'No matching boxes':criteria.status==='archived'?'No archived boxes':data?.assigned_only?'No boxes assigned yet':'No boxes yet'} description={active?'Change or clear the filters to see more boxes.':criteria.status==='archived'?'Archived boxes remain available here with their stock and history.':data?.assigned_only?'Your OHC Administrator can assign a box to you.':'Add a box, set its location and assign its custodian.'}/>}

    {schedule && <FABInspectionSchedule api={api} policy={data.policy} onClose={()=>setSchedule(false)} onSaved={()=>{setSchedule(false);resource.reload();onChanged?.();}}/>}

  </section>;

}

