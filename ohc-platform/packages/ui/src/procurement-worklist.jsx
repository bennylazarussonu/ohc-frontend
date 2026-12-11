import { useEffect, useState } from 'react';
import { ArrowRight, ClipboardList, Ellipsis, FileText, Plus, RefreshCw } from 'lucide-react';
import { Button, DataTable, FilterBar, InlineNotice, SelectField, StatusBadge, TextField, WorkspacePage } from './components/ui/ohc';
import { useResource } from './hooks.js';
import { navigate } from './navigation.js';
import { money } from './pharmacy-quotation-model.js';
import './procurement-worklist.css';

const options = {
  internal: [['all','All procurement'],['drafts','Draft indents'],['awaiting_quotes','Awaiting quotations'],['comparison','Quotations to review'],['approvals','Pending approval'],['po_pending','Approved — PO to create'],['orders','All confirmed orders'],['invoices','Invoices to check / follow up'],['receipts','Ready for goods receipt'],['partial','Part deliveries'],['completed','Completed receipts']],
  commercial: [['all','All requests & documents'],['quotation_needed','Quotations to prepare'],['quotations','Submitted quotations'],['pending_decision','Awaiting OHC decision'],['po_pending','Approved — awaiting PO'],['orders','All awarded orders'],['invoices','Invoices to upload / follow up'],['receipts','Delivery / receipt pending'],['partial','Part deliveries'],['completed','Completed receipts'],['not_awarded','Not awarded']],
};
const procurementViews = [
  ['all', 'All procurement'], ['indents', 'Indents'], ['approval_worklist', 'Approvals'],
  ['orders', 'Purchase Orders'], ['receipt_worklist', 'Receipts'],
];
function defaultView(params, internal, section) {
  if(params.get('attention')==='1')return internal?'comparison':'quotation_needed';
  if(params.get('status')==='needs_invoice')return 'invoices';
  if(params.get('status')==='awaiting_receipt')return 'receipts';
  const legacy=params.get('desk')||section;
  return ({approvals:'approvals',orders:'orders',invoices:'invoices',quotations:'quotations'})[legacy]||'all';
}
export function ProcurementWorklist({api, internal, routeSearch=location.search, section, active=true, onCreate}) {
  const params=new URLSearchParams(routeSearch), mode=internal?'internal':'commercial';
  const requested=params.get('worklist')||defaultView(params,internal,section);
  const legacyView=options[mode].find(([key])=>key===requested);
  const available=internal ? [
    ...procurementViews,
    ...(legacyView && !procurementViews.some(([key])=>key===requested) ? [legacyView] : []),
  ] : options[mode];
  const view=available.some(([key])=>key===requested)?requested:'all';
  const [search,setSearch]=useState(params.get('search')||''),[query,setQuery]=useState(search);
  useEffect(()=>{const timer=setTimeout(()=>setQuery(search.trim()),250);return()=>clearTimeout(timer);},[search]);
  const requestedPage=Number(params.get('page'));const page=Number.isInteger(requestedPage)&&requestedPage>0?requestedPage:1;
  const [dateError,setDateError]=useState('');
  const from=params.get('created_from')||'',to=params.get('created_to')||'';
  const path=new URLSearchParams({view,page:String(search.trim()===(params.get('search')||'')?page:1),search:query});
  if(from)path.set('created_from',from);if(to)path.set('created_to',to);
  const resource=useResource(api,`/pharmacy/worklist?${path}`),{reload}=resource;
  useEffect(()=>{if(!active)return;const refresh=()=>{if(document.visibilityState!=='hidden')reload();};const timer=setInterval(refresh,30000);window.addEventListener('focus',refresh);window.addEventListener('procurement-approval-changed',refresh);return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('procurement-approval-changed',refresh);};},[active,reload]);
  const ready=active&&search.trim()===query&&!resource.loading&&!resource.error&&!!resource.data;
  const href=(changes={})=>{
    const url=new URLSearchParams({view:internal?'dispensary':'pharmacy-indents',...(internal?{section:'indents'}:{}),worklist:view});
    if(query)url.set('search',query);if(from)url.set('created_from',from);if(to)url.set('created_to',to);if(page>1)url.set('page',String(page));
    for(const [key,value]of Object.entries(changes)){if(value==null||value==='')url.delete(key);else url.set(key,value);}
    return `?${url}`;
  };
  const rowHref=(row,action=row.action)=>href({indent:row.indent_id,tab:internal?action.tab:undefined,panel:internal?undefined:action.tab,task:action.task,order:row.order_id});
  const documents=row=>[
    ['Indent',{tab:'indent'}],...(row.has_quote?[['Quotation',{tab:internal?'quotations':'quotation',task:internal?undefined:'preview'}]]:[]),
    ...(internal&&row.has_approval?[['Approval',{tab:'approval'}]]:[]),...(row.order_id?[['Purchase order',{tab:'orders'}]]:[]),
    ...(row.has_invoice?[['Invoice / receipt',{tab:'orders',task:'invoice'}]]:[]),
  ];
  const counts=resource.data?.counts||{},amounts=resource.data?.amounts||{};
  const tone=stage=>['completed','po_pending'].includes(stage)?'success':['approval','partial','correction','attention','quotation_needed','invoice_needed'].includes(stage)?'warning':'neutral';
  const documentsMenu = (row, compact) => <details className="worklist-documents">
    <summary aria-label={compact ? `Documents for ${row.order_code || row.code}` : undefined}>
      {compact ? <Ellipsis size={16} aria-hidden="true"/> : <><FileText size={14}/>Documents</>}
    </summary>
    <div>{documents(row).map(([label,action]) => <a key={label} href={rowHref(row,action)}>{label}</a>)}</div>
  </details>;
  const compactColumns = [
    { id: 'record', header: 'Record', className: 'worklist-record', cell: row => <div className="worklist-cell">
      <a href={rowHref(row, {tab: row.order_id ? 'orders' : 'indent'})}><strong>{row.order_code || row.code}</strong></a>
      <small>{[
        row.order_code && row.code,
        new Date(row.created_at).toLocaleDateString('en-IN', {day: 'numeric', month: 'short', year: 'numeric'}),
        row.receipt_number || (row.invoice_number && `Invoice ${row.invoice_number}`),
      ].filter(Boolean).join(' · ')}</small>
    </div> },
    { id: 'company', header: 'Pharmacy', className: 'worklist-pharmacy', cell: row => row.supplier_name ||
      (row.supplier_count ? `${row.supplier_count} ${row.supplier_count === 1 ? 'pharmacy' : 'pharmacies'}` : '—') },
    { id: 'amount', header: 'Amount', className: 'worklist-amount', cell: row => row.amount != null ? money(row.amount) : '—' },
    { id: 'stage', header: 'Current stage', className: 'worklist-stage', cell: row => {
      const label = {approval: 'Pending approval', po_pending: 'Approved · PO to create', invoice_needed: 'Awaiting invoice', completed: 'Received'}[row.stage] || row.label;
      return <StatusBadge tone={row.stage === 'receipt' ? 'success' : row.stage === 'invoice_needed' ? 'neutral' : tone(row.stage)}>{label}</StatusBadge>;
    } },
    { id: 'action', header: 'Next action', className: 'worklist-next', cell: row => {
      const label = row.stage === 'completed' ? 'View receipts' :
        row.action.label === 'Receive delivery' ? 'Record receipt' : row.action.label;
      return <div className="worklist-actions">
        <a className="worklist-next-link" href={rowHref(row)}>{label}<ArrowRight size={14} aria-hidden="true"/></a>
        {documentsMenu(row, true)}
      </div>;
    } },
  ];
  const commercialColumns=[
    {id:'record',header:'Indent / PO',cell:row=><div className="worklist-cell"><a href={rowHref(row)}><strong>{row.order_code||row.code}</strong></a><small>{row.order_code?`${row.code} · `:''}Revision {row.request_revision} · {new Date(row.created_at).toLocaleDateString('en-IN')}</small>{row.invoice_number&&<small>Invoice {row.invoice_number}</small>}</div>},
    {id:'company',header:internal?'Pharmacy / OHC':'OHC',cell:row=><div className="worklist-cell"><strong>{internal?(row.supplier_name||`${row.supplier_count} pharmacies`):row.buyer_name}</strong>{internal&&<small>{row.buyer_name}</small>}</div>},
    {id:'items',header:'Items',cell:row=><div className="worklist-cell"><span>{row.item_count}</span>{row.pending_item_count!=null&&<small>{row.pending_item_count} pending</small>}</div>},
    {id:'amount',header:'Amount',cell:row=><div className="worklist-cell"><strong>{row.amount!=null?money(row.amount):'—'}</strong><small>{row.order_id?'PO total':row.stage==='po_pending'||row.stage==='approval'?'Approved / proposed total':internal?'':'Your quotation'}</small></div>},
    {id:'stage',header:'Current stage',cell:row=><StatusBadge tone={tone(row.stage)}>{row.label}</StatusBadge>},
    {id:'action',header:'Next action / documents',cell:row=><div className="worklist-actions"><a className={`button button-${['View quotation','View order','View order & invoice','View indent','Open indent','View approval'].includes(row.action.label)?'secondary':'primary'}`} href={rowHref(row)}>{row.action.label}<ArrowRight size={14}/></a>{documentsMenu(row, false)}</div>},
  ];
  const countText = resource.error ? '' : !ready ? 'Updating results…' :
    `${resource.data.total} ${resource.data.total === 1 ? 'record' : 'records'}${internal && ['approval_worklist', 'approvals'].includes(view) && counts.approvals ? ` · ${counts.approvals} waiting for review · ${money(amounts.approvals||0)} to approve` : ''}`;
  return <WorkspacePage className={`procurement-worklist${internal ? ' procurement-compact' : ''}`} wide title={internal?'Procurement':'Supply desk'} icon={<ClipboardList size={21}/>} actions={<>{internal&&<Button onClick={onCreate} disabled={!onCreate} title={onCreate ? 'Create a new indent' : 'Indent creation access is required'}><Plus size={16}/>New indent</Button>}<Button variant="secondary" onClick={reload}><RefreshCw size={15}/>Refresh</Button></>}>
    <DataTable caption={internal ? 'Procurement records' : 'Procurement worklist'} title={internal ? undefined : 'Procurement records'} meta={internal ? undefined : countText} rows={ready?resource.data.items:[]} rowKey={row=>row.id} columns={internal ? compactColumns : commercialColumns} loading={!ready&&!resource.error} error={resource.error} onRetry={reload} emptyTitle="No records in this view" emptyDescription="Choose another view or clear the search and date filters." toolbar={<>
      <FilterBar density="compact" className="worklist-filters"><SelectField label="Show" value={view} onChange={event=>navigate(href({worklist:event.target.value,page:null,search:search.trim()}))}>{available.map(([key,label])=><option key={key} value={key}>{label}{!internal && ready?` (${counts[key]||0})`:''}</option>)}</SelectField><TextField label={internal ? 'Find a record' : 'Find indent, PO, pharmacy or invoice'} type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder={internal ? 'Indent, PO, receipt or pharmacy' : 'Number or name'} maxLength={120}/>
      <details className="worklist-date-filters" open={!!from||!!to}><summary>Date filters{from||to?' applied':''}</summary><form method="get" key={routeSearch} onSubmit={event=>{const values=new FormData(event.currentTarget);if(values.get('created_from')&&values.get('created_to')&&values.get('created_from')>values.get('created_to')){event.preventDefault();setDateError('The From date must be on or before the To date.');}else setDateError('');}}><input type="hidden" name="view" value={internal?'dispensary':'pharmacy-indents'}/>{internal&&<input type="hidden" name="section" value="indents"/>}<input type="hidden" name="worklist" value={view}/><input type="hidden" name="search" value={search.trim()}/><TextField label="Indent from" type="date" name="created_from" defaultValue={from}/><TextField label="Indent to" type="date" name="created_to" defaultValue={to}/><Button type="submit" variant="secondary">Apply dates</Button></form></details>{(query||from||to)&&<a className="button button-ghost" href={href({search:null,created_from:null,created_to:null,page:null})}>Clear filters</a>}</FilterBar><InlineNotice>{dateError}</InlineNotice>
      {internal && <p className="worklist-count" role="status">{countText}</p>}
    </>} pagination={{page:search.trim()===(params.get('search')||'')?page:1,pageSize:20,total:ready?resource.data.total:0,onPage:value=>navigate(href({page:value,search:search.trim()}))}}/>
  </WorkspacePage>;
}
