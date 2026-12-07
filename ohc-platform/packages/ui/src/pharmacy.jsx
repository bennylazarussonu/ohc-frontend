import { DeliveryDesk } from './dispensary-workspace/deliveries.jsx';
import { IndentItemPicker } from './indent-item-picker.jsx';
import { useEffect, useId, useState } from 'react';
import { canAccess } from './access.js';

import Decimal from 'decimal.js';

import { ArrowLeft, ClipboardList, FileText, Plus, RotateCcw, Trash2 } from 'lucide-react';

import { Button, Field, Notice, PageTitle, StatusBadge, TableScroll, dateTime } from './components.jsx';

import { DataTable } from './components/ui/animate-table-motion';
import { PageHeader } from './components/ui/ohc';
import './indent-register-compact.css';

import { FormDialog } from './components/ui/form-dialog.jsx';

import { GoodsReceiptDialog as ReceiptDialog, GoodsReceiptSummary } from './pharmacy-goods-receipt.jsx';
import { QuotationPrintDialog } from './pharmacy-quotation-print.jsx';
import { QuoteDialog } from './pharmacy-quote-editor.jsx';
import { PharmacyRequestQueue } from './pharmacy-request-queue.jsx';
import { PharmacyRequestDetails } from './pharmacy-request-details.jsx';
import { SupplierInvoiceDialog } from './pharmacy-supplier-invoice.jsx';
import { OrderPrintButton } from './procurement-print.jsx';
export { QuoteDialog } from './pharmacy-quote-editor.jsx';
import { IndentRevisionHistory } from './indent-tracking.jsx';
import { ComparativeTable, ComparisonExport, IOCDialog, iocStatus } from './procurement-comparison.jsx';

import { goToPage, pageFromUrl, useResource } from './hooks.js';

import { navigate } from './navigation.js';

import { IndentWorkspace } from './dispensary-workspace/indent-workspace.jsx';
import { dispensaryHref, parseDispensaryRoute } from './dispensary-workspace/navigation.js';
import { isStandalonePharmacy, pharmacyRequestsView } from './pharmacy-navigation.js';



const rupees = (value, precision = 2) => {

  if (value === null || value === undefined) return '—';

  const [whole, fraction] = new Decimal(String(value)).toFixed(precision).split('.');

  return `₹${BigInt(whole).toLocaleString('en-IN')}.${fraction}`;

};

const units = ['units', 'tablets', 'capsules', 'bottles', 'tubes', 'vials', 'ampoules', 'packs'];

const defaultPackType = unit => ({ tablets: 'strip', capsules: 'strip', bottles: 'bottle', tubes: 'tube', vials: 'vial', ampoules: 'ampoule', sachets: 'sachet' })[unit] || 'pack';
const packageText = (unit, line) => {
  const quantity = Number(line.package_quantity ?? Math.ceil(Number(line.quantity || 0) / Math.max(1, Number(line.pack_size || 1))));
  const pack = line.pack_type || defaultPackType(unit);
  const contents = Number(line.pack_size || 1);
  const measure = line.measure_value ? ` · ${line.measure_value} ${line.measure_unit || ''}`.trim() : '';
  return `${quantity} ${pack}${quantity === 1 ? '' : 's'} × ${contents} ${unit}${measure}`;
};


const indentUrl = (id, task) => { if (new URLSearchParams(location.search).get('view') === 'dispensary') { const params = Object.fromEntries(new URLSearchParams(location.search)); if (!id && params.from === 'approvals') return dispensaryHref({ section: 'approvals', page: params.back_page }); if (!id && params.from === 'today') return dispensaryHref({ section: 'today', queue: params.back_queue, page: params.back_page }); return dispensaryHref({ ...params, indentId: id, task, orderId: params.order, backQueue: params.back_queue, backPage: params.back_page }); } const url = new URL(location.href); url.searchParams.set('view', pharmacyRequestsView()); if (id) url.searchParams.set('indent', id); else url.searchParams.delete('indent'); if (task) url.searchParams.set('task', task); else url.searchParams.delete('task'); return `?${url.searchParams}`; };



export function NewIndentDialog({ api, seed, onClose, onSaved }) {

  const formId = useId();

  const [requestKey] = useState(() => crypto.randomUUID());
  const [instructions, setInstructions] = useState(seed?.notes || '');


  const partners = useResource(api, '/pharmacy/partners');


  const [items, setItems] = useState(() => seed?.items.map(item => ({ ...item })) || []);

  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(null);

  const update = (index, changes) => setItems(previous => previous.map((item, position) => position === index ? { ...item, ...changes } : item));

  const addItem = medicine => {
    setItems(previous => previous.some(item => (item.medicine_id || item.supply_id) === medicine.id) ? previous : [...previous, { ...(medicine.kind && medicine.kind !== 'medicine' ? { supply_id: medicine.id, kind: medicine.kind } : { medicine_id: medicine.id }), name: medicine.name, quantity: medicine.defaults?.usual_quantity || 1, unit: medicine.defaults?.unit || 'units', brand: '', brands: medicine.brands }]);
    requestAnimationFrame(() => {
      const row = document.getElementById(formId)?.querySelector(`[data-indent-item="${medicine.id}"]`);
      row?.scrollIntoView?.({ block: 'nearest' }); row?.querySelector('input')?.focus({ preventScroll: true });
    });
  };

  const revising = !!seed?.revision_mode;
  return <FormDialog className="indent-editor-dialog" title={revising ? 'Revise indent' : seed?.status === 'draft' ? 'Edit draft' : seed ? 'Repeat indent' : 'New indent'} description={revising ? 'Send updated quantities to the selected pharmacies. Earlier offers stay in Previous revisions; fresh quotations will be requested.' : 'Add quantities once and send the same request to your approved pharmacies.'} busy={busy} finished={!!saved} onClose={saved ? () => onSaved(saved) : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>{!revising && <Button variant="secondary" type="submit" form={formId} name="intent" value="draft" disabled={busy || !items.length}>Save draft</Button>}<Button type="submit" form={formId} name="intent" value="send" disabled={busy || !items.length || !partners.data?.items.length} busy={busy}>{busy ? 'Saving…' : revising ? 'Send revised indent' : 'Send for quotations'}</Button></>}> 

    <form id={formId} onSubmit={async event => {

      event.preventDefault(); if (busy || saved) return;

      const form = new FormData(event.currentTarget);

      setBusy(true); setError('');

      try {

        const payload = { request_key: requestKey, supplier_ids: form.getAll('supplier_ids'), items: items.map(item => ({ ...(item.kind && item.kind !== 'medicine' ? { supply_id: item.supply_id, kind: item.kind } : { medicine_id: item.medicine_id }), quantity: Number(item.quantity), unit: item.unit, brand: item.brand || '' })), notes: form.get('notes') || '', send: event.nativeEvent.submitter?.value !== 'draft' };

        const result = seed?.status === 'draft' || revising ? await api.patch(`/pharmacy/indents/${seed.id}`, { ...payload, send: revising || payload.send, version: seed.version }) : await api.post('/pharmacy/indents', payload);

        setSaved(result);

      } catch (failure) { setError(failure.message); } finally { setBusy(false); }

    }}><fieldset className="form-dialog-fields" disabled={busy || !!saved}>

      <section className="form-dialog-section"><h3>Items and quantities<small className="indent-selection-count" aria-live="polite">{items.length} selected</small></h3>
        <IndentItemPicker api={api} items={items} onAdd={addItem} />

        <div className="indent-item-rows">{items.map((item, index) => <div className="indent-item-row" data-indent-item={item.medicine_id || item.supply_id} key={item.medicine_id || item.supply_id}><strong>{item.name}</strong><Field label="Quantity" aria-label={`Quantity for ${item.name}`} type="number" min="1" max="1000000" step="1" required value={item.quantity} onChange={event => update(index, { quantity: event.target.value })} /><Field label="Unit" aria-label={`Unit for ${item.name}`} disabled={!!item.supply_id} value={item.unit} onChange={event => update(index, { unit: event.target.value })}>{[...new Set([...units, item.unit])].map(unit => <option key={unit}>{unit}</option>)}</Field><div className="field"><label htmlFor={`indent-brand-${index}`}>Preferred brand</label><input id={`indent-brand-${index}`} aria-label={`Brand for ${item.name}`} list={`indent-brand-options-${index}`} maxLength={200} placeholder="Any brand or type a name" value={item.brand || ''} onChange={event => update(index, { brand: event.target.value })} /><datalist id={`indent-brand-options-${index}`}>{[...new Set((item.brands || []).filter(Boolean))].map(brand => <option key={brand} value={brand} />)}</datalist></div><Button variant="icon" aria-label={`Remove ${item.name}`} onClick={() => setItems(previous => previous.filter((_, position) => position !== index))}><Trash2 size={17} /></Button></div>)}</div>

        <p className="section-note">Use the same units when comparing quotations. Packs are not automatically converted into tablets or bottles.</p>

      </section>

      <section className="form-dialog-section"><h3>Send to pharmacies</h3>{partners.error && <Notice>{partners.error}</Notice>}{partners.loading ? <p>Loading approved pharmacies…</p> : partners.data?.items.length ? <fieldset className="module-options"><legend className="sr-only">Approved pharmacies</legend>{partners.data.items.map((partner, partnerIndex) => <label key={partner.id}><input type="checkbox" name="supplier_ids" value={partner.id} defaultChecked={seed?.suppliers.length ? seed.suppliers.some(supplier => supplier.id === partner.id) : partnerIndex < 10} />{partner.name}</label>)}</fieldset> : <p className="section-note">Ask the platform administrator to connect an approved supplying pharmacy before sending an indent.</p>}<p className="section-note">Select up to 10 pharmacies. Each receives the same items and sees only its own quotation.</p></section>

      <section className="form-dialog-section"><h3>Purpose and instructions</h3><Field label="Instructions for pharmacies" name="notes" multiline maxLength={1000} placeholder="Optional: purpose, required delivery or preferred specification" value={instructions} onChange={event => setInstructions(event.target.value)} /><Button variant="ghost" onClick={() => setInstructions(current => current.trim() ? `${current.trim()}\nPlease provide your best quotation, including taxes, delivery charges and expected delivery time.` : 'Please provide your best quotation, including taxes, delivery charges and expected delivery time.')}>Wording shortcut</Button></section>

    </fieldset><Notice>{error}</Notice></form>

  </FormDialog>;

}



export function CompareDialog({ api, indent, onClose, onSaved }) {

  const [allocations, setAllocations] = useState(() => indent.ioc && !indent.ioc.stale ? indent.ioc.allocations : indent.suggested_allocations || []);
  const [reason, setReason] = useState(indent.ioc && !indent.ioc.stale ? indent.ioc.reason : '');
  const [requestKey] = useState(() => crypto.randomUUID());
  const canRecommend = !!indent.approval_access?.recommend;
  const overallL1 = indent.comparison_totals?.find(supplier => supplier.rank === 1);

  const [preview, setPreview] = useState(null); const [error, setError] = useState(''); const [checking, setChecking] = useState(true);

  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(null);

  const selected = allocations.filter(row => Number(row.quantity) > 0).map(row => ({ ...row, quantity: Number(row.quantity) }));

  const signature = JSON.stringify(selected);

  useEffect(() => {

    let active = true;

    const timer = setTimeout(() => {

      if (!JSON.parse(signature).length) { setPreview(null); setError('Choose quantities from at least one quotation.'); setChecking(false); return; }

      api.post(`/pharmacy/indents/${indent.id}/preview`, { version: indent.version, allocations: JSON.parse(signature) }).then(result => { if (active) { setPreview(result); setError(''); setChecking(false); } }).catch(failure => { if (active) { setError(failure.message); setPreview(null); setChecking(false); } });

    }, 250);

    return () => { active = false; clearTimeout(timer); };

  }, [api, indent.id, indent.version, signature]);

  const change = next => { setChecking(true); setPreview(null); setError(''); setAllocations(next); };

  return <FormDialog className="procurement-comparison-dialog" title="Comparative statement" description={`${indent.code} · ${indent.buyer_name} · revision ${indent.request_revision || 1}`} busy={busy} finished={!!saved} onClose={saved ? () => onSaved(saved) : onClose} footer={close => <><span className="pharmacy-confirm-total">{checking ? 'Checking allocation…' : preview ? `Selected split ${rupees(preview.total)}` : 'Allocation needs attention'}</span><Button variant="secondary" disabled={busy} onClick={close}>Close</Button>{canRecommend && <Button disabled={busy || checking || !preview || !!preview.issues.length} busy={busy} onClick={async () => {

    if (busy || checking || !preview || preview.issues.length) return;

    setBusy(true); setError('');

    try { setSaved(await api.post(`/pharmacy/indents/${indent.id}/recommend`, { version: indent.version, allocations: selected, request_key: requestKey, reason })); } catch (failure) { setError(failure.message); } finally { setBusy(false); }

  }}>{busy ? 'Submitting…' : 'Submit for approval'}</Button>}</>}>

    <div className="comparison-toolbar"><span>{indent.items.length} items · {indent.quotes.length} quotations · revision {indent.request_revision || 1}</span><div>{canRecommend && overallL1 && <Button variant="secondary" disabled={busy} onClick={() => {
      change(indent.items.map(item => ({ item_id: item.id, supplier_id: overallL1.supplier_id, quote_version: indent.quotes.find(quote => quote.supplier_id === overallL1.supplier_id).version, quantity: item.quantity })));
      if (!reason.trim()) setReason(`Recommend ${overallL1.supplier_name}, overall L1 for the complete indent including GST and delivery.`);
    }}>Use overall L1 · {overallL1.supplier_name}</Button>}<ComparisonExport api={api} indent={indent} disabled={busy} /></div></div>
    <ComparativeTable rows={indent.comparison || []} totals={indent.comparison_totals} />
    {indent.suppliers.length > indent.quotes.length && <p className="section-note">{indent.suppliers.length - indent.quotes.length} pharmacies have not quoted yet. This comparison uses only the offers received.</p>}
    
    <details className="comparison-allocation-details"><summary>Review / change selected split</summary><p className="section-note">{canRecommend ? 'The item-wise split is filled in. Use overall L1 above to select one complete supplier, or adjust individual quantities here.' : 'The Doctor reviews the split and recommends it; an authorised Doctor or Project Manager approves through IOC before staff confirm orders.'}</p>

    <fieldset className="form-dialog-fields" disabled={busy || !!saved || !canRecommend}>{indent.items.map(item => {

      const choices = indent.quotes.filter(quote => quote.eligible !== false && quote.lines.some(line => line.item_id === item.id && line.quantity > 0));

      const parts = allocations.filter(row => row.item_id === item.id);

      const allocated = parts.reduce((sum, row) => sum + Number(row.quantity || 0), 0);

      return <section className="form-dialog-section pharmacy-allocation" key={item.id}><div className="pharmacy-line-heading"><h3>{item.name}{item.brand ? ` · ${item.brand}` : ''}</h3><StatusBadge tone={allocated === item.quantity ? 'success' : 'warning'}>{allocated} / {item.quantity} allocated</StatusBadge></div><p>Required: {item.quantity} {item.unit}{allocated < item.quantity ? ` · ${item.quantity - allocated} still needed` : allocated > item.quantity ? ' · Reduce the excess allocation' : ''}</p>

        {!choices.length && <p>No eligible quotations for this item. Revise the indent or wait for a fresh offer.</p>}

        {parts.map((part, partIndex) => { const quote = indent.quotes.find(row => row.supplier_id === part.supplier_id); const globalIndex = allocations.indexOf(part); return <div className="pharmacy-allocation-part" key={partIndex}><Field label={parts.length > 1 ? `Pharmacy ${partIndex + 1}` : "Pharmacy"} aria-label={`Supplier for ${item.name}, part ${partIndex + 1}`} value={part.supplier_id} onChange={event => { const next = indent.quotes.find(row => row.supplier_id === event.target.value); change(allocations.map((row, index) => index === globalIndex ? { ...row, supplier_id: next.supplier_id, quote_version: next.version } : row)); }}>{choices.map(choice => <option key={choice.supplier_id} value={choice.supplier_id} disabled={parts.some(other => other !== part && other.supplier_id === choice.supplier_id)}>{choice.supplier_name}</option>)}</Field><Field label={`Quantity (${item.unit})`} aria-label={`${item.name} quantity from ${quote?.supplier_name || 'pharmacy'}`} type="number" min="0" max={item.quantity} step="1" value={part.quantity} onChange={event => change(allocations.map((row, index) => index === globalIndex ? { ...row, quantity: event.target.value } : row))} /><Button variant="icon" aria-label={`Remove ${quote?.supplier_name} allocation for ${item.name}`} onClick={() => change(allocations.filter((_, index) => index !== globalIndex))}><Trash2 size={16} /></Button></div>; })}

        {choices.some(quote => !parts.some(part => part.supplier_id === quote.supplier_id)) && <Button variant="secondary" onClick={() => { const quote = choices.find(value => !parts.some(part => part.supplier_id === value.supplier_id)); change([...allocations, { item_id: item.id, supplier_id: quote.supplier_id, quote_version: quote.version, quantity: Math.max(0, item.quantity - allocated) }]); }}><Plus size={15} />{parts.length ? 'Split quantity' : 'Choose pharmacy'}</Button>}

      </section>;

    })}</fieldset>

    {preview?.orders.length > 0 && <section className="form-dialog-section"><h3>Supplier order totals</h3>{preview.orders.map(order => <div className="pharmacy-order-total" key={order.supplier_id}><div><strong>{order.supplier_name}</strong><small>Goods {rupees(order.net)} + tax {rupees(order.tax)} + delivery {rupees(order.delivery_charge)}</small></div><strong>{rupees(order.total)}</strong></div>)}</section>}

    </details>
    {canRecommend && <Field label="Recommendation / exception reason" hint="Required for a higher-priced item offer or a change from the requested brand. Selecting overall L1 fills in its financial reason." multiline maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} />}
    {preview?.issues.map(issue => <Notice key={issue}>{issue}</Notice>)}<Notice>{error}</Notice>

  </FormDialog>;

}



function WithdrawDialog({ api, indent, onClose, onSaved }) {

  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(null);

  return <FormDialog title="Withdraw indent" description={indent.code} busy={busy} finished={!!saved} onClose={saved ? () => onSaved(saved) : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Keep indent</Button><Button disabled={busy} onClick={async () => { setBusy(true); setError(''); try { setSaved(await api.post(`/pharmacy/indents/${indent.id}/withdraw`, { version: indent.version })); } catch (failure) { setError(failure.message); } finally { setBusy(false); } }}>{busy ? 'Withdrawing…' : 'Withdraw indent'}</Button></>}><p>Invited pharmacies will see that this request has been withdrawn. Quotations and history are retained; no orders will be created.</p><Notice>{error}</Notice></FormDialog>;

}



export function IndentContext({ data }) {

  const orderTotal = data.orders.reduce((sum, order) => sum.plus(order.total || 0), new Decimal(0));
  const selection = data.ioc && !data.ioc.stale && ['pending', 'approved'].includes(data.ioc.status) ? data.ioc.preview?.total : null;
  const lowestOffer = data.comparison_totals?.find(offer => offer.rank === 1 && offer.eligible);
  const supplierQuote = !data.comparison_totals && data.quotes.length === 1 ? data.quotes[0].total : null;
  const offerTotal = data.orders.length ? orderTotal : selection ?? lowestOffer?.total ?? supplierQuote;

  return <section className="pharmacy-indent-context" aria-label="Indent context"><div><span>Buyer</span><strong>{data.buyer_name}</strong></div><div><span>Requested</span><strong>{data.items.length} item{data.items.length === 1 ? '' : 's'}</strong></div><div><span>Offer value</span><strong>{offerTotal != null ? rupees(offerTotal) : data.quotes.length ? 'Not selected' : 'Not quoted'}</strong></div><div><span>Order value</span><strong>{data.orders.length ? rupees(orderTotal) : 'Not ordered'}</strong></div></section>;

}

const activityLabel = action => ({
  'pharmacy.indent_created': 'Indent saved',
  'pharmacy.draft_updated': 'Draft updated',
  'pharmacy.indent_sent': 'Indent sent for quotation',
  'pharmacy.indent_revised': 'Indent revised',
  'pharmacy.indent_withdrawn': 'Indent withdrawn',
  'pharmacy.quotation_submitted': 'Quotation submitted',
  'pharmacy.orders_confirmed': 'Supplier order confirmed',
  'pharmacy.ioc_recommended': 'Doctor recommendation submitted',
  'pharmacy.ioc_approved': 'IOC approved',
  'pharmacy.ioc_returned': 'IOC returned to Doctor',
  'pharmacy.supplier_invoice_uploaded': 'Original invoice uploaded',
  'pharmacy.supplier_invoice_verified': 'Invoice verified',
  'pharmacy.supplier_invoice_rejected': 'Invoice returned for correction',
  'pharmacy.supplier_invoice_received': 'Goods received into dispensary',
  'pharmacy.supplier_invoice_partially_received': 'Partial delivery received into dispensary',
})[action] || action.replace('pharmacy.', '').replaceAll('_', ' ');

function WorkflowActivity({ entries = [] }) {
  if (!entries.length) return null;
  return <section className="surface-panel pharmacy-activity" aria-label="Workflow activity"><div className="pharmacy-panel-heading"><div><h2>Activity</h2><p>Who completed each workflow step and when.</p></div></div><ol>{entries.map((entry, index) => <li key={`${entry.action}-${entry.at}-${index}`}><span className="pharmacy-activity-dot" aria-hidden="true" /><div><strong>{activityLabel(entry.action)}</strong><small>{entry.actor?.name || 'System'}{entry.actor?.role ? ` · ${entry.actor.role.toLowerCase()}` : ''}{entry.organisation_name ? ` · ${entry.organisation_name}` : ''}</small></div><time dateTime={entry.at}>{dateTime(entry.at)}</time></li>)}</ol></section>;
}

export function IndentDetails({ api, id, internal, tab = 'indent', active = true }) {

  const resource = useResource(api, `/pharmacy/indents/${id}`);

  const [editor, setEditor] = useState(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');

  const reload = resource.reload;
  const requestedTask = new URLSearchParams(location.search).get('task');
  const backLabel = internal && new URLSearchParams(location.search).get('from') === 'today' ? 'Back to Today' : internal && new URLSearchParams(location.search).get('from') === 'approvals' ? 'Back to approvals' : 'Back to indents';

  useEffect(() => {

    if (!active || editor || busy) return;

    const refresh = () => { if (document.visibilityState !== 'hidden') reload(); };

    const timer = setInterval(refresh, 30000); window.addEventListener('focus', refresh);

    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };

  }, [active, editor, busy, reload]);

  useEffect(() => {
    if (!active || !requestedTask || !resource.data || editor) return;
    const canQuote = requestedTask === 'quote' && !internal && resource.data.status === 'sent';
    const canInvoice = requestedTask === 'invoice' && resource.data.status === 'ordered';
    const canCompare = requestedTask === 'compare' && internal && resource.data.status === 'sent' && resource.data.quotes.length > 0;
    const canIOC = requestedTask === 'ioc' && internal && !!resource.data.ioc;
    const canPreview = requestedTask === 'preview' && !internal && resource.data.quotes.length > 0;
    if (!canQuote && !canInvoice && !canPreview && !canCompare && !canIOC) return;
    const url = new URL(location.href), orderId = url.searchParams.get('order');
    const order = orderId ? resource.data.orders.find(row => row.id === orderId) : resource.data.orders.find(row => !row.supplier_invoice || row.supplier_invoice.status === 'rejected') || resource.data.orders[0];
    url.searchParams.delete('task'); window.history.replaceState({}, '', `${url.pathname}?${url.searchParams}`);
    if (canInvoice && !order) return;
    const queued = window.setTimeout(() => setEditor(canCompare ? { type: 'compare', snapshot: resource.data } : canIOC ? { type: 'ioc' } : canQuote ? { type: 'quote', snapshot: resource.data } : canPreview ? { type: 'quotation-preview', quote: resource.data.quotes[0] } : { type: 'supplier-invoice', order }), 0);
    return () => window.clearTimeout(queued);
  }, [active, editor, internal, requestedTask, resource.data]);

  if (resource.loading && !resource.data) return <p role="status">Loading indent…</p>;

  if (resource.error) return <><a className="back-link" href={indentUrl(null)}><ArrowLeft size={16} />{backLabel}</a><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Try again</Button></>;

  const data = resource.data;
  const canManage = internal && !!data.approval_access?.manage;
  const canReceive = internal && !!(data.approval_access?.receive ?? data.approval_access?.manage);
  const canVerifyInvoice = internal && !!(data.approval_access?.verify_invoice ?? data.approval_access?.manage);
  const canRequest = internal && !!(data.approval_access?.request ?? data.approval_access?.manage);
  const completed = data.status === 'ordered' && data.orders.length > 0 && data.orders.every(order => order.supplier_invoice?.status === 'received' && order.supplier_invoice.received_at);

  const saved = () => { setEditor(null); resource.reload(); };
  const canConfirmOrders = internal && data.status === 'sent' && data.ioc?.status === 'approved' && !data.ioc.stale && !!(data.approval_access?.confirm ?? data.approval_access?.manage);
  const confirmApprovedOrders = async () => {
    if (busy || !canConfirmOrders) return;
    setBusy(true); setError('');
    try {
      await api.post(`/pharmacy/indents/${id}/confirm`, { version: data.version, allocations: data.ioc.allocations });
      window.dispatchEvent(new Event('procurement-approval-changed'));
      const url = new URL(location.href); url.searchParams.set('tab', 'orders');
      url.searchParams.delete('task'); resource.reload(); navigate(`?${url.searchParams}`);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };


  const action = (() => {
    if (completed) return { title: 'Order completed', copy: internal ? 'All supplier invoices are verified and all ordered items have been received into dispensary stock.' : 'OHC has verified your invoice and received all ordered items.', completed: true };
    const mismatchedInvoice = canVerifyInvoice && data.orders.find(order => ['uploaded', 'verified'].includes(order.supplier_invoice?.status) && !new Decimal(order.supplier_invoice.total).eq(order.total));
    if (mismatchedInvoice) return { title: 'Invoice total needs correction', copy: 'The uploaded invoice differs from the approved purchase order. Return it to the pharmacy for correction before verification or goods receipt.', label: 'Review invoice', run: () => setEditor({ type: 'supplier-invoice', order: mismatchedInvoice }) };
    if (canRequest && data.status === 'draft') return { title: 'Ready to request prices?', copy: 'Send this saved request to approved pharmacies when the quantities are final.', label: 'Send for quotations', run: async () => { setBusy(true); setError(''); try { await api.post(`/pharmacy/indents/${id}/send`, { version: data.version }); resource.reload(); } catch (failure) { setError(failure.message); } finally { setBusy(false); } } };
    if (internal && data.status === 'sent' && data.quotes.length > 0) {
      const ioc = data.ioc;
      if (ioc && !ioc.stale && ioc.status === 'approved') return { title: 'IOC approved — ready to order', copy: 'This exact split is approved. Staff can now confirm the supplier orders.', label: canConfirmOrders ? 'Confirm approved orders' : 'View approved IOC', permission: canConfirmOrders ? 'orders:confirm' : undefined, run: canConfirmOrders ? confirmApprovedOrders : () => setEditor({ type: 'ioc' }) };
      if (ioc && !ioc.stale && ioc.status === 'pending') return { title: 'Awaiting approval', copy: 'The Doctor’s recommendation is saved. Review the IOC to approve it or return it with a note.', label: data.approval_access?.approve ? 'Review IOC' : 'View IOC', run: () => setEditor({ type: 'ioc' }) };
      return { title: ioc ? iocStatus(ioc) : 'Quotations are ready to compare', copy: data.approval_access?.recommend ? 'Review the item-wise L1/L2/L3 comparison, then send your recommendation for IOC approval.' : 'The Doctor recommends the supplier split; an authorised Doctor or Project Manager approves it before an order is placed.', label: 'Compare quotations', run: () => setEditor({ type: 'compare', snapshot: data }) };
    }
    if (internal && data.status === 'sent') return { title: 'Waiting for pharmacy quotations', copy: 'Suppliers receive the current request revision. You can revise the indent if quantities or instructions change.' };
    if (!internal && data.status === 'sent') return { title: data.quotes.length ? 'Quotation sent to OHC' : 'This OHC needs your quotation', permission: 'quotations:write', copy: data.quotes.length ? 'Waiting for the OHC’s review. You can revise availability, rates and delivery until an order is confirmed.' : 'Quote quantities, rates and delivery for this request. You see only your own offer.', label: data.quotes.length ? 'Revise quotation' : 'Prepare quotation', run: () => setEditor({ type: 'quote', snapshot: data }) };
    if (!internal && data.status === 'ordered' && data.orders.some(order => !order.supplier_invoice || order.supplier_invoice.status === 'rejected')) return { title: 'A confirmed order needs its supplier invoice', permission: 'invoices:upload', copy: 'Upload the pharmacy’s original invoice. OHC staff will verify the document before goods are received.', label: 'Upload invoice', run: () => setEditor({ type: 'supplier-invoice', order: data.orders.find(order => !order.supplier_invoice || order.supplier_invoice.status === 'rejected') }) };
    if (canVerifyInvoice && data.status === 'ordered' && data.orders.some(order => order.supplier_invoice?.status === 'uploaded')) return { title: 'A supplier invoice is ready to verify', copy: 'Check the uploaded document against the confirmed order before sending it to the OHC dispensary for receipt.', label: 'Review invoice', run: () => setEditor({ type: 'supplier-invoice', order: data.orders.find(order => order.supplier_invoice?.status === 'uploaded') }) };
    if (data.status === 'ordered' && data.orders.some(order => order.supplier_invoice?.status === 'partially_received')) return { title: 'Delivery partly received', copy: 'Received quantities are in dispensary stock. The pending quantities remain open for the next delivery.', permission: 'stock:receive', label: canReceive ? 'Receive remaining items' : undefined, run: canReceive ? () => setEditor({ type: 'receipt', order: data.orders.find(order => order.supplier_invoice?.status === 'partially_received') }) : undefined };
    if (canReceive && data.status === 'ordered' && data.orders.some(order => order.supplier_invoice?.status === 'verified')) return { title: 'Invoice verified — record the delivery', copy: 'Confirm the package batch and expiry details once. The confirmed goods will then enter dispensary stock.', permission: 'stock:receive', label: 'Record receipt', run: () => setEditor({ type: 'receipt', order: data.orders.find(order => order.supplier_invoice?.status === 'verified') }) };
    if (internal && canReceive && !canVerifyInvoice && data.status === 'ordered' && data.orders.some(order => order.supplier_invoice?.status === 'uploaded')) return { title: 'Waiting for invoice verification', copy: 'An authorised invoice verifier must check the supplier invoice before you can record a delivery.' };
    if (data.status === 'ordered') return { title: internal ? 'Supplier orders are in progress' : 'Waiting for OHC verification', copy: internal ? 'Open each supplier order below to check the invoice verification status.' : 'The uploaded invoice remains editable until OHC staff verify it.' };
    return null;
  })();

  const pageAction = canRequest && ['draft', 'sent'].includes(data.status) ? <Button variant="secondary" onClick={() => setEditor({ type: data.status === 'sent' ? 'revise' : 'repeat', snapshot: data })}><RotateCcw size={16} />{data.status === 'sent' ? 'Revise indent' : 'Edit draft'}</Button> : canRequest ? <Button variant="secondary" onClick={() => setEditor({ type: 'repeat', snapshot: data })}><RotateCcw size={16} />Repeat indent</Button> : null;

  if (!internal) return <PharmacyRequestDetails key={`${data.request_revision}:${data.quotes[0]?.version || 0}:${data.status}`} data={data} action={action} completed={completed} busy={busy} refresh={resource.reload} backHref={indentUrl(null)} onQuote={() => setEditor({ type: 'quote', snapshot: data })} onPreview={quote => setEditor({ type: 'quotation-preview', quote })} onInvoice={order => setEditor({ type: 'supplier-invoice', order })} activity={<WorkflowActivity entries={data.activity} />} history={<IndentRevisionHistory indent={data} onViewQuote={(quote, revision) => setEditor({ type: 'history-quote', quote, revision })} />} editors={<>
    {editor?.type === 'quote' && <QuoteDialog api={api} indent={editor.snapshot} onClose={() => setEditor(null)} onSaved={saved} />}
    {editor?.type === 'quotation-preview' && <QuotationPrintDialog quote={editor.quote} indent={data} onClose={() => setEditor(null)} />}
    {editor?.type === 'history-quote' && <QuotationPrintDialog quote={editor.quote} indent={{ ...data, ...editor.revision }} onClose={() => setEditor(null)} />}
    {editor?.type === 'supplier-invoice' && <SupplierInvoiceDialog api={api} order={editor.order} internal={false} onClose={() => setEditor(null)} onSaved={resource.reload} />}
  </>} />;

  const recordHref = recordTab => { const params = new URLSearchParams(location.search); params.set('tab', recordTab); params.delete('task'); params.delete('order'); return `?${params}`; };
  return <><Notice>{error}</Notice><IndentWorkspace api={api} data={data} tab={tab} href={recordHref} backHref={indentUrl(null)} backLabel={backLabel} pageAction={pageAction} busy={busy} refresh={resource.reload} summary={<IndentContext data={data} />} action={action}
    onPreview={quote => setEditor({ type: 'quotation-preview', quote })} onCompare={() => setEditor({ type: 'compare', snapshot: data })} onIOC={() => setEditor({ type: 'ioc' })} onConfirmOrders={canConfirmOrders ? confirmApprovedOrders : null}
    onWithdraw={canRequest && ['draft', 'sent'].includes(data.status) ? () => setEditor({ type: 'withdraw', snapshot: data }) : null}
    activity={data.activity?.length ? <WorkflowActivity entries={data.activity} /> : null} history={<IndentRevisionHistory indent={data} onViewQuote={(quote, revision) => setEditor({ type: 'history-quote', quote, revision })} />}
    orders={<section className="surface-panel" style={{ minWidth: 0, maxWidth: '100%' }}><h2>Confirmed supplier orders</h2><p className="section-note">Each order contains only that supplier’s allocated quantities. The supplier uploads its original invoice; OHC verifies it before receipt.</p>{data.orders.map(order => <div className="pharmacy-confirmed-order" key={order.id}><div className="pharmacy-line-heading"><h3>{order.code} · {order.supplier_name}</h3><strong>{rupees(order.total)}</strong></div>{!['verified', 'partially_received', 'received'].includes(order.supplier_invoice?.status) && <ul>{order.lines.map(line => <li key={line.id}>{line.name}{line.brand ? ` · ${line.brand}` : ''}: <strong>{line.quantity} {line.unit}</strong><span className="cell-subtitle">{packageText(line.unit, line)}</span></li>)}</ul>}<GoodsReceiptSummary order={order} /><small>Goods {rupees(order.net)} · tax {rupees(order.tax)} · delivery {rupees(order.delivery_charge)} · {order.delivery_days} days</small><small className="cell-subtitle">Confirmed by {order.confirmed_by?.name || 'Unknown'} · {dateTime(order.confirmed_at)}</small><div className="pharmacy-detail-actions"><OrderPrintButton order={order} /><StatusBadge tone={order.supplier_invoice?.status === 'verified' || order.supplier_invoice?.status === 'received' ? 'success' : order.supplier_invoice?.status === 'rejected' ? 'warning' : 'neutral'}>{order.supplier_invoice ? ({ uploaded: 'Invoice awaiting verification', verified: 'Invoice verified — receipt needed', rejected: 'Invoice rejected', partially_received: 'Partially received', received: 'Received by OHC' })[order.supplier_invoice.status] : 'Invoice needed'}</StatusBadge>{(!internal || order.supplier_invoice) && <Button permission={order.supplier_invoice ? "" : "invoices:upload"} variant="secondary" onClick={() => setEditor({ type: 'supplier-invoice', order })}>{order.supplier_invoice ? 'View invoice' : 'Upload invoice'}</Button>}{canReceive && ['verified', 'partially_received'].includes(order.supplier_invoice?.status) && new Decimal(order.supplier_invoice.total).eq(order.total) && <Button permission="stock:receive" onClick={() => setEditor({ type: 'receipt', order })}>{order.supplier_invoice?.status === 'partially_received' ? 'Receive remaining items' : 'Record receipt'}</Button>}</div></div>)}</section>} />
    {editor?.type === 'ioc' && data.ioc && <IOCDialog api={api} indent={data} onClose={() => setEditor(null)} onSaved={saved} />}
    {editor?.type === 'history-quote' && <QuotationPrintDialog quote={editor.quote} indent={{ ...data, ...editor.revision }} onClose={() => setEditor(null)} />}

    {editor?.type === 'supplier-invoice' && <SupplierInvoiceDialog api={api} order={editor.order} internal={internal} readOnly={internal && !canVerifyInvoice} onClose={() => setEditor(null)} onSaved={resource.reload} onReceive={canReceive ? () => setEditor({ type: 'receipt', order: editor.order }) : undefined} />}{editor?.type === 'receipt' && <ReceiptDialog api={api} order={editor.order} onClose={() => setEditor(null)} onSaved={saved} />}{editor?.type === 'withdraw' && <WithdrawDialog api={api} indent={editor.snapshot} onClose={() => setEditor(null)} onSaved={saved} />}{editor?.type === 'quote' && <QuoteDialog api={api} indent={editor.snapshot} onClose={() => setEditor(null)} onSaved={saved} />}{editor?.type === 'compare' && <CompareDialog api={api} indent={editor.snapshot} onClose={() => setEditor(null)} onSaved={saved} />}{editor?.type === 'quotation-preview' && <QuotationPrintDialog quote={editor.quote} indent={data} onClose={() => setEditor(null)} />}{editor?.type === 'revise' && <NewIndentDialog api={api} seed={{ ...editor.snapshot, revision_mode: true }} onClose={() => setEditor(null)} onSaved={saved} />}{editor?.type === 'repeat' && <NewIndentDialog api={api} seed={editor.snapshot} onClose={() => setEditor(null)} onSaved={result => { setEditor(null); navigate(indentUrl(result.id)); }} />}
  </>;

}


function SupplyDeskOverview({ api }) {

  const resource = useResource(api, '/pharmacy/indents?page=1&search=');
  const rows = resource.data?.items || [];
  const awaitingQuote = rows.filter(row => row.status === 'sent' && !row.quote_count).length;
  const confirmed = rows.filter(row => row.status === 'ordered').length;
  return <><PageTitle title="Overview" description="Your OHC supply work, in one focused place." action={<a className="button button-primary" href="?view=pharmacy-indents">Open indents</a>} /><Notice>{resource.error}</Notice><section className="supply-desk-summary"><div><span>Need your quotation</span><strong>{awaitingQuote}</strong><a href="?view=pharmacy-indents&attention=1">Review indents</a></div><div><span>Confirmed orders</span><strong>{confirmed}</strong><a href="?view=pharmacy-orders">Open orders</a></div><div><span>How invoices work</span><strong>Upload</strong><p>Upload the original supplier invoice after an order is confirmed. OHC verifies it before receipt.</p></div></section></>;

}

function ProcurementPage({ api, mode, section = 'indents', canRequest = true, routeSearch = location.search, active = true, embedded = false, recordId, recordTab }) {

  const params = new URLSearchParams(routeSearch); const id = embedded ? recordId : params.get('indent');

  const requestedPage = Number(params.get('page')); const page = embedded ? Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1 : pageFromUrl(); const search = params.get('search') || '';
  const buyerId = params.get('buyer_id') || '';
  const createdFrom = params.get('created_from') || ''; const createdTo = params.get('created_to') || '';

  const desk = params.get('desk') || section || 'indents';
  const filters = new URLSearchParams({ page: String(page), search, desk });
  if (buyerId) filters.set('buyer_id', buyerId);
  if (createdFrom) filters.set('created_from', createdFrom);
  if (createdTo) filters.set('created_to', createdTo);
  if (params.get('attention') === '1') filters.set('attention', 'true');
  const resource = useResource(api, `/pharmacy/indents?${filters}`);

  const reload = resource.reload;

  const [creating, setCreating] = useState(false);

  useEffect(() => {

    if (!active || id || creating) return;

    const refresh = () => { if (document.visibilityState !== 'hidden') reload(); };

    const timer = setInterval(refresh, 30000); window.addEventListener('focus', refresh);

    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };

  }, [active, id, creating, reload]);

  const internal = mode === 'internal';

  const currentTab = recordTab || params.get('tab') || 'indent';
  const [records, setRecords] = useState({});
  if (internal && id && records[id] !== currentTab) setRecords(previous => ({ ...previous, [id]: currentTab }));
  if (!internal && id) return <IndentDetails api={api} id={id} internal={false} active={active} />;

  const allRows = resource.data?.items || [];
  const visibleRows = allRows;
  const copy = {
    indents: internal ? ['Indents', 'Create requests and revise them before confirming supplier orders.'] : ['Indents', 'New and revised OHC requests that need your quotation.'],
    quotations: internal ? ['Quotations', 'Review current supplier quotations and their cover letters.'] : ['Quotations', 'Your sent quotations and any requests requiring a revision.'],
    orders: ['Orders', 'Confirmed supply orders.'],
    invoices: ['Invoice documents', 'Original supplier invoices and their OHC verification status.'],
  }[desk] || ['Supply desk', 'Follow each OHC request from indent to verified invoice.'];
  const stateCopy = row => {
    if (row.invoice_status === 'partially_received') return 'Partially received - balance pending';
    if (internal && row.ioc_status) return row.ioc_status;
    if (internal && desk === 'indents') return row.status === 'draft' ? 'Draft — not sent' : row.status === 'cancelled' ? 'Withdrawn' : row.status === 'ordered' ? 'Orders confirmed' : `${row.quote_count} of ${row.supplier_count} quotations received`;
    if (desk === 'indents') return row.request_revision > 1 ? `Revision ${row.request_revision} · quotation needed` : 'Quotation needed';
    if (desk === 'quotations') return internal ? `${row.quote_count} quotation${row.quote_count === 1 ? '' : 's'} ready` : `Quotation sent · revision ${row.request_revision}`;
    if (desk === 'orders') return row.invoice_status ? `Invoice ${row.invoice_status}` : 'Invoice needed';
    return row.invoice_status ? ({ uploaded: 'Awaiting OHC verification', verified: 'Verified by OHC', rejected: 'Rejected — replacement needed', received: 'Received by OHC' })[row.invoice_status] : 'Invoice document needed';
  };
  const actionCopy = row => {
    if (internal && row.ioc_status) return 'Open indent';
    if (internal && desk === 'indents') return row.status === 'draft' ? 'Continue draft' : row.quote_count > 0 && row.status === 'sent' ? 'Review quotations' : 'Open indent';
    if (desk === 'indents') return internal ? 'Open indent' : row.request_revision > 1 ? 'Create revised quote' : 'Create quotation';
    if (desk === 'quotations') return internal ? 'Review quotations' : 'View quotation';
    if (desk === 'orders') return 'Open order';
    return row.invoice_status ? 'View invoice' : internal ? 'Awaiting upload' : 'Upload invoice';
  };
  const taskFor = row => !internal && desk === 'indents' ? 'quote' : !internal && desk === 'invoices' && (!row.invoice_status || row.invoice_status === 'rejected') ? 'invoice' : null;
  const compact = internal && desk === 'indents';
  const columns = [
    { id: 'code', header: desk === 'orders' ? 'Order source' : 'Indent', cell: row => compact ? <strong>{row.code}</strong> : <div className="pharmacy-request-identity"><strong>{row.code}</strong><span className="cell-subtitle">{row.buyer_name}</span><span className="pharmacy-request-site">{row.buyer_site || 'Site not recorded'}</span></div> },
    ...(compact ? [{ id: 'company', header: 'OHC / site', cell: row => <><span>{row.buyer_name}</span><span className="cell-subtitle">{row.buyer_site || 'Site not recorded'}</span></> }] : []),
    { id: 'items', header: 'Items', cell: row => <>{row.item_count}<span className="cell-subtitle">Revision {row.request_revision || 1}</span></> },
    { id: 'received', header: 'Received', cell: row => <div className="pharmacy-request-received"><time dateTime={row.created_at}>{dateTime(row.created_at)}</time>{Date.now() - new Date(row.created_at).getTime() < 72 * 60 * 60 * 1000 && <StatusBadge tone="warning">New</StatusBadge>}</div> },
    { id: 'stage', header: desk === 'invoices' ? 'Document status' : 'Current step', cell: row => <StatusBadge tone={['rejected', 'partially_received'].includes(row.invoice_status) ? 'warning' : row.status === 'ordered' || row.quote_count ? 'success' : 'neutral'}>{stateCopy(row)}</StatusBadge> },
    { id: 'action', header: 'Action', cell: row => <a className="button button-secondary" href={indentUrl(row.id, taskFor(row))}>{actionCopy(row)}</a> },
  ].map(column => ({ ...column, ...(compact ? { className: `indent-register-${column.id}` } : {}) }));
  const attention = allRows.filter(row => row.status === 'sent' && (internal ? row.quote_count > 0 : row.quote_count === 0)).length || 0;
  if (!internal) return <PharmacyRequestQueue resource={resource} desk={desk} copy={copy} page={page} search={search} buyerId={buyerId} createdFrom={createdFrom} createdTo={createdTo} attentionOnly={params.get('attention') === '1'} actionCopy={actionCopy} stateCopy={stateCopy} rowHref={row => indentUrl(row.id, taskFor(row))} />;


  return <>{Object.entries(records).map(([record, tab]) => <div key={record} hidden={id !== record}><IndentDetails api={api} id={record} internal tab={tab} active={active && id === record} /></div>)}<div hidden={!!id} className={compact ? 'ohc-indents-register' : undefined}>{compact ? <PageHeader className="indent-register-header" title="Indents" icon={<ClipboardList size={22} aria-hidden="true" />} actions={canRequest && <Button onClick={() => setCreating(true)}><Plus size={17} aria-hidden="true" />New indent</Button>} /> : !embedded ? <PageTitle title={copy[0]} description={`${copy[1]} Latest requests appear first.`} action={internal && canRequest && desk === 'indents' && <Button onClick={() => setCreating(true)}><Plus size={17} />New indent</Button>} /> : canRequest && desk === 'indents' && <div className="dispensary-list-actions"><Button onClick={() => setCreating(true)}><Plus size={17} />New indent</Button></div>}
    {!internal && params.get('attention') === '1' && <p className="section-note">Showing requests needing a quotation. <a href="?view=pharmacy-indents">View all indents</a></p>}{attention > 0 && <p className="pharmacy-inbox" role="status">{attention} {internal ? 'indents have quotations ready to review.' : 'indents are awaiting your quotation.'}</p>}
    <DataTable title={compact ? undefined : copy[0]} tableClassName={compact ? 'ohc-indent-table' : undefined} caption="Supply desk records" columns={columns} rows={visibleRows} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle={`No ${copy[0].toLowerCase()} right now`} emptyDescription={desk === 'indents' ? internal ? 'Create a new indent when items are needed.' : 'New or revised OHC requests will appear here.' : copy[1]} toolbar={<form method="get" className="pharmacy-request-filters"><input type="hidden" name="view" value={embedded ? 'dispensary' : internal ? 'pharmacy' : `pharmacy-${desk}`} />{embedded && <input type="hidden" name="section" value={section} />}<input type="hidden" name="desk" value={desk} />{params.get('attention') === '1' && <input type="hidden" name="attention" value="1" />}<Field label="Find request" name="search" type="search" defaultValue={search} placeholder="Indent number or OHC" />{!internal && <Field label="OHC / site" name="buyer_id" defaultValue={buyerId}><option value="">All connected OHCs</option>{(resource.data?.buyer_options || []).map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.name} — {buyer.site || 'Site not recorded'}</option>)}</Field>}<Field label="From" name="created_from" type="date" defaultValue={createdFrom} /><Field label="To" name="created_to" type="date" defaultValue={createdTo} /><Button type="submit" variant="secondary">Apply</Button></form>} pagination={{ page, total: resource.data?.total || 0, pageSize: 20, onPage: goToPage }} />

    {creating && <NewIndentDialog api={api} onClose={() => setCreating(false)} onSaved={result => { setCreating(false); navigate(indentUrl(result.id)); }} />}

  </div></>;

}



export function PharmacyPage({ api, session, section, routeSearch, active = true, embedded = false }) {
  if (!session.permissions.some(permission => ['procurement:read', 'procurement:manage', 'procurement:request', 'procurement:recommend', 'procurement:approve'].includes(permission))) return <><PageTitle title="Pharmacy" description="Routine procurement is handled by designated staff." /><p className="section-note">Your administrator can give Employee accounts procurement access.</p></>;

  if (isStandalonePharmacy(session)) {
    const page = section || (new URLSearchParams(location.search).has('indent') ? 'pharmacy-indents' : 'pharmacy-overview');
    const desk = { 'pharmacy-indents': 'indents', 'pharmacy-quotations': 'quotations', 'pharmacy-orders': 'orders', 'pharmacy-invoices': 'invoices', 'pharmacy-requests': 'indents' }[page];
    if (desk) return <ProcurementPage api={api} mode="commercial" section={desk} />;

    return <SupplyDeskOverview api={api} />;
  }
  const workspaceRoute = embedded ? parseDispensaryRoute(routeSearch, session) : null;
  if (session.organisation.pharmacy_mode === 'internal' && (workspaceRoute?.section || section) === 'orders' && !workspaceRoute?.indentId && !new URLSearchParams(routeSearch || location.search).get('indent')) return <DeliveryDesk api={api} active={active} />;
  return <ProcurementPage api={api} mode={session.organisation.pharmacy_mode} section={workspaceRoute?.section || section} recordId={workspaceRoute?.indentId} recordTab={workspaceRoute?.tab} routeSearch={routeSearch} active={active} embedded={embedded} canRequest={canAccess(session, 'procurement:request', session.permissions.some(permission => ['procurement:request', 'procurement:manage'].includes(permission)))} />;

}

