import { Plus, ScanLine, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, Field } from './components.jsx';
import { invoiceBlankLine, invoiceUseOrderDetails, invoiceReviewIssues } from './invoice-capture-model.js';
import './invoice-capture.css';

export function InvoiceReviewEditor({ draft, setDraft, invoice, order, scanning, progress, scanError, onScan, disabled }) {
  const [expanded,setExpanded]=useState({});
  const issues=invoiceReviewIssues(draft,order,invoice);
  const header=(key,value)=>setDraft(current=>({...current,header:{...current.header,[key]:value}}));
  const row=(key,patch)=>setDraft(current=>({...current,lines:current.lines.map(line=>line.key===key?{...line,...patch}:line)}));
  return <section className="invoice-capture" aria-label="Review scanned invoice">
    <div className="invoice-capture-heading"><div><h3>Invoice details to review</h3><p>Match the original document to the approved order. Reviewed batch details will fill the goods receipt.</p></div><Button variant="secondary" disabled={disabled||scanning} onClick={onScan}><ScanLine size={16} aria-hidden="true" />{scanning?'Reading invoice…':'Scan invoice'}</Button></div>
    {scanning&&<p className="invoice-capture-status" role="status">{progress}</p>}{scanError&&<p className="invoice-capture-error" role="status">{scanError} You can enter the details below.</p>}
    <fieldset disabled={disabled||scanning} className="worker-fieldset"><legend className="sr-only">Invoice document details</legend>
      <div className="invoice-capture-fields invoice-capture-header-fields">{[['invoice_number','Invoice number','text'],['invoice_date','Invoice date','date'],['total','Document total (₹)','number'],['gst_total','Document GST total (₹)','number'],['order_reference','Purchase order reference','text'],['delivery_charge','Document delivery charge (₹)','number']].map(([key,label,type])=><Field key={key} label={label} type={type} value={draft.header[key]} onChange={e=>header(key,e.target.value)} {...(type==='number'?{min:0,step:'.01'}:{maxLength:80})} placeholder={type==='text'?'Not read':undefined} />)}</div>
      <div className="invoice-capture-reference">Approved order: <strong>{order.code}</strong> · {order.lines.length} items · ₹{order.total} including GST and delivery</div>
      <div className="invoice-capture-manual"><span>{draft.source==='manual'?'Check the original document before confirming item details.':'Extracted suggestions — correct any reading or item match before verifying.'}</span><Button variant="secondary" onClick={()=>setDraft(current=>({...current,source:'manual',lines:invoiceUseOrderDetails(current.lines,order)}))}>Use approved item details</Button></div>
      {draft.notes?.map(note=><p className="invoice-capture-note" key={note}>{note}</p>)}
      {draft.lines.map((line,index)=>{const item=order.lines.find(x=>x.id===line.item_id);return <section className="invoice-capture-row" key={line.key} aria-label={`Invoice row ${index+1}`}>
        <header><strong>{line.read_name || item?.name || `Invoice row ${index+1}`}</strong><Button variant="icon" aria-label={`Remove invoice row ${index+1}`} onClick={()=>setDraft(current=>({...current,lines:current.lines.filter(x=>x.key!==line.key)}))}><Trash2 size={16} aria-hidden="true" /></Button></header>
        <p className="invoice-row-summary">{line.quantity || 'Quantity not read'} {line.quantity_basis==='pack'?'packs':item?.unit || 'units'} · ₹{line.unit_price || '—'} / {line.price_basis==='pack'?'pack':'unit'} · discount {line.discount_percent || '—'}% · GST {line.tax_percent || '—'}%{line.brand?` · ${line.brand}`:''}</p>
        <details className="invoice-row-pricing" open={expanded[line.key] ?? (!item || issues.some(issue=>issue.startsWith(item.name+':')))} onToggle={e=>{const open=e.currentTarget.open;setExpanded(current=>current[line.key]===open?current:{...current,[line.key]:open});}}><summary>Item match &amp; pricing</summary>
        <Field label={`Match invoice row ${index+1} to order item`} value={line.item_id} onChange={e=>{const selected=order.lines.find(x=>x.id===e.target.value);row(line.key,{item_id:e.target.value,...(!line.pack_size&&selected?{pack_size:String(selected.pack_size || 1)}:{})});}}><option value="">Choose the approved item</option>{order.lines.map(x=><option key={x.id} value={x.id}>{x.name}{x.brand?` · ${x.brand}`:''}</option>)}</Field>
        {item&&<p className="invoice-capture-note">Order: {item.quantity} {item.unit}{item.brand?` · ${item.brand}`:''} · rate ₹{item.unit_price} per unit · discount {item.discount_percent || 0}% · GST {item.tax_percent}%</p>}
        <div className="invoice-capture-fields">
          <Field label="Invoice quantity" type="number" min="1" max="1000000" step="1" value={line.quantity} onChange={e=>row(line.key,{quantity:e.target.value})}/>
          <Field label="Quantity shown as" value={line.quantity_basis} onChange={e=>row(line.key,{quantity_basis:e.target.value})}><option value="unit">{item?.unit || 'Units'}</option><option value="pack">Packs</option></Field>
          <Field label="Invoice rate (₹)" type="number" min="0" step=".0001" value={line.unit_price} onChange={e=>row(line.key,{unit_price:e.target.value})}/>
          <Field label="Rate applies to" value={line.price_basis} onChange={e=>row(line.key,{price_basis:e.target.value})}><option value="unit">One unit</option><option value="pack">One pack</option></Field>
          <Field label="Discount (%)" type="number" min="0" max="100" step=".01" value={line.discount_percent} onChange={e=>row(line.key,{discount_percent:e.target.value})}/>
          <Field label="GST (%)" type="number" min="0" max="100" step=".01" value={line.tax_percent} onChange={e=>row(line.key,{tax_percent:e.target.value})}/>
          <Field label="Invoice brand" maxLength="200" value={line.brand || ''} onChange={e=>row(line.key,{brand:e.target.value})}/>
        </div></details><div className="invoice-capture-fields">
          <Field label="Batch / lot" maxLength="80" value={line.manufacturer_batch} onChange={e=>row(line.key,{manufacturer_batch:e.target.value})}/>
          <Field label="Expiry date" type="date" value={line.expiry_date} onChange={e=>row(line.key,{expiry_date:e.target.value})}/>
          <Field label="Pack MRP (₹)" type="number" min=".01" step=".01" value={line.mrp} onChange={e=>row(line.key,{mrp:e.target.value})}/>
          <Field label="Units per pack" type="number" min="1" max="100000" step="1" value={line.pack_size} onChange={e=>row(line.key,{pack_size:e.target.value})}/>
        </div>{line.note&&<p className="invoice-capture-note">{line.note}</p>}
      </section>;})}
      <Button variant="secondary" onClick={()=>setDraft(current=>({...current,lines:[...current.lines,invoiceBlankLine()]}))}><Plus size={16} aria-hidden="true"/>Add invoice row / batch</Button>
    </fieldset>
    {!scanning&&<div className={`invoice-capture-match${issues.length?' has-differences':''}`} role="status">{issues.length?<><strong>Check before verification</strong><ul>{issues.map(issue=><li key={issue}>{issue}</li>)}</ul></>:<strong>Entered details match the approved order. Verify only after checking the original document.</strong>}</div>}
  </section>;
}
