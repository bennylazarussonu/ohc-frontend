import { useEffect, useState } from 'react';

import { ArrowRight, Plus, Search, Settings2, RefreshCw, SlidersHorizontal } from 'lucide-react';

import { Button, Empty, Field, Loading, Notice, StatusBadge } from './components.jsx';

import { Pagination } from './components/ui/ohc';

import { boxCode } from './fab-box-details.jsx';

import { FABInspectionSchedule } from './fab-inspections.jsx';

import './fab-directory.css';



export const inspectionDate = value => value ? new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'Asia/Kolkata'}).format(new Date(value.length===10?`${value}T00:00:00+05:30`:value)) : 'Not recorded';

const filters=[['all','All boxes'],['low_stock','Pending refills'],['due','Inspection due'],['pending','Needs verification'],['not_inspected','Not inspected'],['expiring','Expiring items'],['expired','Expired items'],['unassigned','Unassigned']];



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
  const advancedActive = criteria.location || criteria.holder || criteria.sort !== 'attention' || criteria.status !== 'active';
  const count = data?.total ?? 0;
  return <section className="fab-directory" aria-label="First Aid Box directory">
    <div className="fab-directory-heading">
      <h2 className="sr-only">{data?.assigned_only ? 'My First Aid Boxes' : 'All First Aid Boxes'}</h2>
      <div className="fab-directory-actions">
        {approvals}
        {data?.policy?.can_edit && <Button variant="secondary" disabled={blocked} aria-label="Inspection schedule" onClick={()=>setSchedule(true)}><Settings2 size={16} aria-hidden="true"/></Button>}
        <Button variant="ghost" disabled={blocked||loading} aria-label="Refresh box directory" onClick={resource.reload}><RefreshCw size={16} aria-hidden="true"/></Button>
        <Button permission="fab:manage" disabled={blocked} onClick={onAdd}><Plus size={16} aria-hidden="true"/>Add box</Button>
      </div>
    </div>
    <div className="fab-directory-filters">
      <div className="fab-directory-search"><Search size={16} aria-hidden="true"/><Field label="Find a box" type="search" value={criteria.search} maxLength={200} placeholder="Box ID, holder or location" onChange={event=>change('search',event.target.value)}/></div>
      <Field label="Show" value={criteria.attention} onChange={event=>change('attention',event.target.value)}>
        {filters.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </Field>
      <Button className="fab-directory-filter-toggle" variant="secondary" aria-expanded={expandedFilters} onClick={()=>setExpandedFilters(value=>!value)}>
        <SlidersHorizontal size={16} aria-hidden="true"/>{advancedActive ? 'Filters applied' : 'More filters'}
      </Button>
      {expandedFilters && <div className="fab-directory-filter-options">
        <Field label="Box status" value={criteria.status} onChange={event=>change('status',event.target.value)}>
          <option value="active">Active</option><option value="archived">Archived</option><option value="all">All statuses</option>
        </Field>
        <Field label="Location" value={criteria.location} onChange={event=>change('location',event.target.value)}><option value="">All locations</option>{(data?.locations||[]).map(value=><option key={value}>{value}</option>)}</Field>
        <Field label="Holder" value={criteria.holder} onChange={event=>change('holder',event.target.value)}><option value="">All holders</option>{(data?.holders||[]).map(value=><option key={value}>{value}</option>)}</Field>
        <Field label="Sort by" value={criteria.sort} onChange={event=>change('sort',event.target.value)}><option value="attention">Needs attention first</option><option value="code">Box ID</option><option value="location">Location</option><option value="holder">Holder</option></Field>
      </div>}
    </div>
    <div className="fab-directory-summary">
      <span className="fab-directory-result-count" role="status">{loading ? 'Loading boxes…' : !error && `${count} ${count === 1 ? 'box' : 'boxes'}`}</span>
      {(active || advancedActive) && <Button variant="ghost" onClick={clear}>Clear filters</Button>}
    </div>
    {loading ? <Loading/> : error ? <><Notice>{error}</Notice><Button variant="secondary" onClick={resource.reload}>Retry boxes</Button></> :
      data?.items.length ? <>
        <div className="fab-directory-table-wrap"><table className="fab-directory-table" role="table">
          <caption className="sr-only">First Aid Boxes</caption>
          <thead><tr>{['Box','Holder','Location','Pending refills','Action'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{data.items.map(zone=>{
            const holder=zone.holder_name || zone.custodian?.name;
            const placement=[zone.location,zone.asset_reference].filter(Boolean).join(' · ');
            const pending=zone.low_items;
            const label=zone.archived_at ? 'Open history' : 'Open register';
            return <tr key={zone.id}>
              <th scope="row" className="fab-directory-box"><strong>{zone.zone_name}</strong><small>{boxCode(zone)}{zone.archived_at ? ' · Archived' : ''}</small></th>
              <td className="fab-directory-holder">{holder || 'Unassigned'}</td>
              <td className="fab-directory-location">{placement || '—'}</td>
              <td className="fab-directory-pending">{zone.archived_at || pending == null ? '—' : pending > 0
                ? <StatusBadge tone="warning">{pending} {pending === 1 ? 'item' : 'items'} pending</StatusBadge>
                : <span className="fab-directory-no-refill">None pending</span>}</td>
              <td className="fab-directory-open"><Button variant="ghost" aria-label={`${label} for ${boxCode(zone)}`} disabled={blocked} onClick={()=>onSelect(zone)}>{label}<ArrowRight size={14} aria-hidden="true"/></Button></td>
            </tr>;
          })}</tbody>
        </table></div>
        {count > 40 && <div className="fab-directory-pagination"><Pagination page={page} pageSize={40} total={count} onPage={onPage}/></div>}
      </> : <Empty title={active?'No matching boxes':criteria.status==='archived'?'No archived boxes':data?.assigned_only?'No boxes assigned yet':'No boxes yet'} description={active?'Change or clear the filters to see more boxes.':criteria.status==='archived'?'Archived boxes remain available here with their stock and history.':data?.assigned_only?'Your OHC Administrator can assign a box to you.':'Add a box, set its location and assign its custodian.'}/>}

    {schedule && <FABInspectionSchedule api={api} policy={data.policy} onClose={()=>setSchedule(false)} onSaved={()=>{setSchedule(false);resource.reload();onChanged?.();}}/>}

  </section>;

}

