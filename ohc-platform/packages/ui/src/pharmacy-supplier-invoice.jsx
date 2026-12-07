import { useEffect, useId, useRef, useState } from 'react';
import { usePermission } from './access-context.jsx';
import Decimal from 'decimal.js';
import { CheckCircle2, ExternalLink, FileCheck2, FileText, FileUp, Paperclip, XCircle } from 'lucide-react';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { Button, InlineNotice, StatusBadge, TextField } from './components/ui/ohc';
import { Field, dateTime } from './components.jsx';
import { GoodsReceiptSummary } from './pharmacy-goods-receipt.jsx';
import { money } from './pharmacy-quotation-model.js';
import './delivery-invoice.css';
import { InvoiceReviewEditor } from './invoice-review-editor.jsx';
import { createInvoiceReader } from './invoice-file-reader.js';
import { invoiceReviewIssues, invoiceReviewPayload } from './invoice-capture-model.js';

const invoiceStates = { missing: ['Invoice not uploaded', 'neutral'], uploaded: ['Awaiting verification', 'warning'], rejected: ['Correction needed', 'warning'], verified: ['Verified', 'success'], partially_received: ['Part received', 'warning'], received: ['Delivery complete', 'success'] };

function OriginalInvoice({ api, invoice }) {
  const [preview, setPreview] = useState({ url: '', failed: false });
  useEffect(() => {
    if (typeof api.request !== 'function' || typeof URL.createObjectURL !== 'function') return;
    let active = true, objectUrl;
    api.request(`/pharmacy/supplier-invoices/${invoice.id}/file`, { responseType: 'blob' }).then(blob => {
      objectUrl = URL.createObjectURL(blob);
      if (active) setPreview({ url: objectUrl, failed: false });
      else URL.revokeObjectURL(objectUrl);
    }).catch(() => { if (active) setPreview({ url: '', failed: true }); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [api, invoice.id]);
  return <section className="invoice-original" aria-label="Original supplier document"><header><span><Paperclip size={15} aria-hidden="true" />{invoice.filename}</span><a className="button button-secondary" href={`/api/v1/organisation/pharmacy/supplier-invoices/${invoice.id}/file`} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" />Open uploaded invoice</a></header>{preview.url ? invoice.content_type?.startsWith('image/') ? <img src={preview.url} alt={`Original invoice ${invoice.invoice_number}`} /> : <iframe title={`Original invoice ${invoice.invoice_number}`} src={preview.url} tabIndex={-1} /> : <div className="invoice-preview-placeholder"><FileText size={26} aria-hidden="true" /><p>{preview.failed ? 'Preview unavailable. Open the uploaded invoice to review the original document.' : 'Use Open uploaded invoice if the document preview does not appear.'}</p></div>}</section>;
}

export function SupplierInvoiceDialog({ api, order, internal, readOnly = false, onClose, onSaved, onReceive }) {
  const [file, setFile] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false), [reason, setReason] = useState('');
  const formId = useId(), submitting = useRef(false), dirty = useRef(false);
  const invoice = order.supplier_invoice;
  const canVerify = usePermission('invoices:verify');
  const canReview = internal && !readOnly && canVerify && ['uploaded', 'verified'].includes(invoice?.status) && !invoice?.receipts?.length;
  const [draft, setDraft] = useState(() => ({source:'manual',header:{invoice_number:invoice?.invoice_number || '',invoice_date:invoice?.invoice_date || '',total:invoice?.total || '',gst_total:invoice?.gst_total ?? '',order_reference:'',delivery_charge:''},lines:[],notes:[]}));
  const [scanning, setScanning] = useState(false), [progress, setProgress] = useState(''), [scanError, setScanError] = useState('');
  const reader = useRef(null), scanEpoch = useRef(0);
  const scan = async selected => {
    const epoch=++scanEpoch.current;reader.current?.cancel();setScanning(true);setScanError('');
    const engine=createInvoiceReader(message=>{if(scanEpoch.current===epoch)setProgress(message);});reader.current=engine;
    if(selected){const form=document.getElementById(formId);for(const name of ['invoice_number','invoice_date','total','gst_total']){const input=form?.elements.namedItem(name);if(input)input.value='';}}
    try {
      const blob=selected || await api.request(`/pharmacy/supplier-invoices/${invoice.id}/file`,{responseType:'blob'});
      const result=await engine.read(blob,order);
      if(scanEpoch.current!==epoch)return;
      setDraft(result);dirty.current=true;
      if(!internal){const form=document.getElementById(formId);for(const [key,name] of [['invoice_number','invoice_number'],['invoice_date','invoice_date'],['total','total'],['gst_total','gst_total']]){const input=form?.elements.namedItem(name);if(input)input.value=result.header[key] || '';}}
    } catch(failure){if(scanEpoch.current===epoch)setScanError(['TypeError','SyntaxError'].includes(failure.name)?'The invoice could not be read automatically.':failure.message || 'The invoice could not be read.');}
    finally{if(scanEpoch.current===epoch){setScanning(false);reader.current=null;}}
  };
  useEffect(()=>()=>{scanEpoch.current++;reader.current?.cancel();},[]);
  const scanOnce=useRef(null);
  useEffect(()=>{if(canReview && !invoice.receipt_review && scanOnce.current!==invoice.id && typeof api.request==='function'){scanOnce.current=invoice.id;void scan();}},[canReview,invoice?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const difference = invoice ? new Decimal(invoice.total).minus(order.total) : new Decimal(0);
  const totalsMatch = difference.isZero();
  const canReject = invoice?.status === 'uploaded' || invoice?.status === 'verified' && !totalsMatch;
  const canUpload = usePermission('invoices:upload');
  const canReplace = canUpload && !internal && (!invoice || ['uploaded', 'rejected'].includes(invoice.status));
  const [status, tone] = invoiceStates[invoice?.status || 'missing'] || [invoice?.status, 'neutral'];
  const execute = async operation => {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try { await operation(); onSaved(); onClose(); } catch (failure) { setError(failure.message); } finally { submitting.current = false; setBusy(false); }
  };
  const upload = event => {
    event.preventDefault(); if (!file) return;
    const data = new FormData(event.currentTarget);
    const query = new URLSearchParams({ invoice_number: data.get('invoice_number'), invoice_date: data.get('invoice_date'), total: data.get('total'), filename: file.name });
    if (data.get('gst_total')) query.set('gst_total', data.get('gst_total'));
    execute(() => api.upload(`/pharmacy/orders/${order.id}/supplier-invoice?${query}`, file));
  };
  const decide = accept => {
    if ((!accept && !reason.trim()) || (accept && (!totalsMatch || scanning || canReview && invoiceReviewIssues(draft,order,invoice).length))) return;
    execute(() => api.post(`/pharmacy/supplier-invoices/${invoice.id}/${accept ? 'verify' : `reject?reason=${encodeURIComponent(reason.trim())}`}`, accept && canReview ? {review:invoiceReviewPayload(draft,invoice)} : {}));
  };
  return <FormDialog className={`supplier-invoice-workspace${invoice ? ' has-original' : ''}`} title={internal ? 'Supplier invoice' : invoice ? 'Supplier invoice document' : 'Upload supplier invoice'} description={`${order.code} · ${order.buyer_name}`} busy={busy} beforeClose={() => !dirty.current || window.confirm('Discard unsaved invoice details?')} onClose={onClose} footer={close => <div className="invoice-dialog-footer"><InlineNotice>{error}</InlineNotice><div><span><FileCheck2 size={15} aria-hidden="true" />{internal ? 'OHC verification is required before receipt.' : 'OHC reviews the original document before receipt.'}</span><div><Button variant="secondary" disabled={busy} onClick={close}>Close</Button>{canReplace && <Button permission="invoices:upload" type="submit" form={formId} busy={busy} disabled={!file || scanning}><FileUp size={15} aria-hidden="true" />{invoice ? 'Upload revised invoice' : 'Upload invoice'}</Button>}{internal && !readOnly && invoice?.status === 'uploaded' && !rejecting && <Button permission="invoices:verify" disabled={!totalsMatch || scanning || canReview && invoiceReviewIssues(draft,order,invoice).length > 0} busy={busy} onClick={() => decide(true)}><CheckCircle2 size={16} aria-hidden="true" />Verify invoice</Button>}{canReview && invoice?.status === 'verified' && !invoice.receipt_review && <Button permission="invoices:verify" disabled={scanning || invoiceReviewIssues(draft,order,invoice).length > 0} busy={busy} onClick={() => decide(true)}><CheckCircle2 size={16} aria-hidden="true" />Save details for receipt</Button>}{internal && !readOnly && canReject && rejecting && <Button permission="invoices:verify" disabled={!reason.trim()} busy={busy} onClick={() => decide(false)}>Send rejection</Button>}{internal && ['verified', 'partially_received'].includes(invoice?.status) && totalsMatch && onReceive && <Button permission="stock:receive" disabled={busy} onClick={onReceive}><CheckCircle2 size={16} aria-hidden="true" />{invoice.status === 'partially_received' ? 'Receive remaining items' : 'Record receipt'}</Button>}</div></div></div>}>
    <div className="invoice-context"><div><span>Approved purchase order</span><strong>{order.code} · {money(order.total)}</strong><small>{order.buyer_name}</small></div><StatusBadge tone={tone}>{status}</StatusBadge></div>
    {invoice && <section aria-label="Invoice and purchase order check" className="invoice-order-check"><div>{[['Approved PO total', order.total], ['Recorded invoice total', invoice.total], ['Difference', difference]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{money(value)}</strong></div>)}</div>{totalsMatch ? <p><CheckCircle2 size={14} aria-hidden="true" />Recorded totals match. Review the document details below before verifying.</p> : <InlineNotice>Invoice total does not match the approved purchase order. Return it to the pharmacy for correction before verification or goods receipt.</InlineNotice>}</section>}
    {canReview && !invoice.receipt_review && <InvoiceReviewEditor draft={draft} setDraft={value => { dirty.current=true;setDraft(value); }} invoice={invoice} order={order} scanning={scanning} progress={progress} scanError={scanError} onScan={() => { void scan(); }} disabled={busy} />}
    {invoice?.receipt_review && <div className="receipt-reviewed-context"><strong>Invoice details reviewed</strong>{invoice.receipt_review.reviewed_by?.name} · {dateTime(invoice.receipt_review.reviewed_at)} · {invoice.receipt_review.lines.length} item / batch rows. These details are ready for goods receipt.</div>}
    {invoice && <details className="invoice-original-details" open={!canReview}><summary>Original invoice &amp; document record</summary><div className="invoice-review-layout"><OriginalInvoice api={api} invoice={invoice} /><section className="invoice-record-details" aria-label="Invoice record"><h3><FileText size={16} aria-hidden="true" />Document details</h3><dl>{[['Invoice number', invoice.invoice_number], ['Invoice date', invoice.invoice_date], ['Document revision', invoice.revision], ...(invoice.gst_total != null ? [['GST total', money(invoice.gst_total)]] : []), ['Uploaded by', invoice.uploaded_by?.name || 'Unknown'], ['Uploaded on', dateTime(invoice.uploaded_at)], ...(invoice.verified_at ? [['Verified by', invoice.verified_by?.name || 'Unknown'], ['Verified on', dateTime(invoice.verified_at)]] : []), ...(invoice.received_at ? [['Received by', invoice.received_by?.name || 'OHC staff'], ['Received on', dateTime(invoice.received_at)]] : [])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>{invoice.status === 'rejected' && <InlineNotice>{invoice.rejection_reason}</InlineNotice>}{!internal && !canReplace && <p className="section-note">Verified invoices are kept as the approved original. Contact the OHC if a correction is needed.</p>}</section></div></details>}
    {canReplace && <form id={formId} className="invoice-upload-form" onSubmit={upload} onChange={() => { dirty.current = true; }}><fieldset className="form-dialog-fields" disabled={busy}><h3><FileUp size={16} aria-hidden="true" />{invoice ? 'Replace original document' : 'Upload original document'}</h3><p>Choose your invoice to read its number, date and totals. Review them against the original before uploading.</p><div className="invoice-upload-fields"><TextField label="Invoice number" name="invoice_number" maxLength={80} required defaultValue={invoice?.invoice_number || ''} data-autofocus={!invoice ? true : undefined} /><TextField label="Invoice date" name="invoice_date" type="date" required defaultValue={invoice?.invoice_date || ''} /><TextField label="Invoice total (₹)" name="total" type="number" min="0.01" max="9999999999.99" step="0.01" required defaultValue={invoice?.total || ''} /><TextField label="GST total (₹)" name="gst_total" type="number" min="0" max="9999999999.99" step="0.01" defaultValue={invoice?.gst_total ?? ''} /></div><label className="invoice-upload-file"><Paperclip size={20} aria-hidden="true" /><span>Invoice document (PDF, JPG or PNG; up to 10 MB)<input aria-required="true" name="invoice_document" type="file" accept="application/pdf,image/jpeg,image/png" onChange={event => { const selected = event.target.files?.[0]; setError(''); if (selected && (selected.size > 10 * 1024 * 1024 || !['application/pdf', 'image/jpeg', 'image/png'].includes(selected.type))) { setFile(null); event.target.value = ''; setError('Choose a PDF, JPG or PNG no larger than 10 MB.'); } else { setFile(selected || null); if(selected)void scan(selected); } }} />{file && <small>{file.name} · {(file.size / 1024).toFixed(0)} KB</small>}</span></label></fieldset></form>}
    {canReplace && scanning && <p role="status" className="invoice-capture-status">{progress}</p>}
    {canReplace && scanError && <p role="status" className="invoice-capture-error">{scanError} Enter the invoice details manually.</p>}
    {internal && !readOnly && canReject && <section className="invoice-correction">{!rejecting ? <Button permission="invoices:verify" variant="ghost" disabled={busy} onClick={() => setRejecting(true)}><XCircle size={15} aria-hidden="true" />Reject invoice</Button> : <><Field label="Reason for rejection" multiline maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="Explain what the pharmacy needs to correct" /><Button variant="ghost" disabled={busy} onClick={() => { setRejecting(false); setReason(''); }}>Cancel rejection</Button></>}</section>}
    <GoodsReceiptSummary order={order} />
  </FormDialog>;
}
