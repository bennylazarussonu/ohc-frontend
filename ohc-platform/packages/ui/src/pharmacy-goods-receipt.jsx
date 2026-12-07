import { useId, useRef, useState } from 'react';
import Decimal from 'decimal.js';
import { Button, Field, Notice, TableScroll, dateTime } from './components.jsx';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { ReceiptPrintButton } from './procurement-print.jsx';
import { receiptDraftRows } from './invoice-receipt-rows.js';
import './invoice-capture.css';

export function receiptLines(order) {
  const saved = order.supplier_invoice?.receipt_summary?.lines;
  return saved || order.lines.map(line => ({ item_id: line.id, name: line.name, unit: line.unit,
    ordered_quantity: line.quantity, received_quantity: order.supplier_invoice?.status === 'received' ? line.quantity : 0,
    pending_quantity: order.supplier_invoice?.status === 'received' ? 0 : line.quantity }));
}

export function GoodsReceiptSummary({ order, showBalances = true }) {
  const invoice = order.supplier_invoice;
  if (!invoice || !['verified', 'partially_received', 'received'].includes(invoice.status)) return null;
  return <section className="form-dialog-section" aria-label="Delivery progress">
    {showBalances && <TableScroll><table className="receipt-progress-table"><caption className="sr-only">Goods receipt progress</caption><thead><tr><th>Item</th><th>Ordered</th><th>Received</th><th>Pending</th></tr></thead><tbody>
      {receiptLines(order).map(line => <tr key={line.item_id}><th scope="row">{line.name}<span className="cell-subtitle">{line.unit}</span></th><td>{line.ordered_quantity}</td><td>{line.received_quantity}</td><td><strong>{line.pending_quantity}</strong></td></tr>)}
    </tbody></table></TableScroll>}
    {!!invoice.receipts?.length && <details><summary>Delivery history ({invoice.receipts.length})</summary><ul>{invoice.receipts.map(receipt => <li key={receipt.id}>
      <strong>{receipt.number}</strong> · {dateTime(receipt.created_at)} · {receipt.received_by?.name || 'OHC staff'}
      <ReceiptPrintButton order={order} receipt={receipt} />
      <span className="cell-subtitle">{receipt.items.map(item => `${item.name}: ${item.quantity} ${item.unit}`).join(' · ')}</span>
    </li>)}</ul></details>}
  </section>;
}

export function GoodsReceiptDialog({ api, order, onClose, onSaved }) {
  const formId = useId();
  const invoice = order.supplier_invoice;
  const progress = receiptLines(order);
  const pending = progress.filter(line => line.pending_quantity > 0);
  const [rows] = useState(() => receiptDraftRows(order,progress));
  const [quantities, setQuantities] = useState(() => Object.fromEntries(rows.map(row => [row.key, String(row.quantity)])));
  const [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  const [error, setError] = useState(''), [uncertain, setUncertain] = useState(false);
  const attempt = useRef(null), lock = useRef(false), requestKey = useRef(crypto.randomUUID());
  const totalsMatch = new Decimal(invoice.total).eq(order.total);
  async function submit(event, retry = false) {
    event?.preventDefault();
    if (lock.current || saved || !totalsMatch) return;
    let payload = attempt.current;
    if (!retry) {
      const fields = new FormData(event.currentTarget);
      const items = [];
      for (const row of rows) {
        const quantity = Number(quantities[row.key]);
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > row.quantity) { setError('Enter whole delivered quantities within the pending balance.'); return; }
        if (!quantity) continue;
        items.push({ item_id: row.item.id, ...(row.review_line_id ? {review_line_id:row.review_line_id} : {}), quantity,
          manufacturer_batch: fields.get(`batch-${row.key}`) || '', expiry_date: fields.get(`expiry-${row.key}`) || null,
          mrp: fields.get(`mrp-${row.key}`) || null, pack_size: Number(fields.get(`pack-${row.key}`) || 1) });
      }
      if (!items.length) { setError('Enter at least one delivered quantity.'); return; }
      payload = { request_key: requestKey.current, ...(invoice.version ? { version: invoice.version } : {}), items };
      attempt.current = payload;
    }
    lock.current = true; setBusy(true); setError('');
    try { await api.post(`/pharmacy/supplier-invoices/${invoice.id}/receive`, payload); setUncertain(false); setSaved(true); }
    catch (failure) {
      setError(failure.message);
      const unknown = !failure.status || failure.status >= 500;
      setUncertain(unknown);
      if (!unknown) { attempt.current = null; requestKey.current = crypto.randomUUID(); }
    } finally { lock.current = false; setBusy(false); }
  }
  return <FormDialog className="goods-receipt-dialog" title="Record goods receipt" description={`${order.code} · verified invoice ${invoice.invoice_number}`}
    busy={busy || uncertain} finished={saved} onClose={saved ? onSaved : onClose}
    footer={close => <><Button variant="secondary" disabled={busy || uncertain} onClick={saved ? onSaved : close}>{saved ? 'Done' : 'Cancel'}</Button>
      {!saved && (uncertain ? <Button permission="stock:receive" disabled={busy} busy={busy} onClick={() => submit(null, true)}>Confirm receipt save</Button>
        : <Button permission="stock:receive" type="submit" form={formId} disabled={!totalsMatch || !pending.length} busy={busy}>Add to dispensary stock</Button>)}</>}>
    <div className="receipt-balance"><strong>{pending.length} items with a pending balance</strong><span>Invoice verified · {order.code}</span></div>
    {invoice.receipt_review && <div className="receipt-reviewed-context"><strong>Filled from the reviewed invoice</strong>{invoice.receipt_review.reviewed_by?.name} · {dateTime(invoice.receipt_review.reviewed_at)}. Check actual delivered quantities and packs before adding stock.</div>}
    <details className="receipt-reference"><summary>Order quantities &amp; delivery history</summary><GoodsReceiptSummary order={order} /></details>
    <form id={formId} onSubmit={submit}>
      {!totalsMatch && <Notice>Invoice total does not match the approved purchase order. Return the invoice for correction before receiving stock.</Notice>}
      <p className="section-note">Select the batches delivered today and confirm their quantities. Unreceived quantities stay open for the next delivery.</p>
      <fieldset className="form-dialog-fields" disabled={busy || saved || uncertain || !totalsMatch}>
        {rows.map(row => {
          const line = row.item, balance=progress.find(item=>item.item_id===line.id);
          const delivered = Number(quantities[row.key]) > 0;
          const medicine = (line.kind || 'medicine') === 'medicine';
          return <section className="form-dialog-section pharmacy-receipt-item" key={row.key}>
            <div className="receipt-batch-header"><div><h3>{line.name}{row.manufacturer_batch ? ` · Batch ${row.manufacturer_batch}` : ''}</h3><p className="section-note">{balance.received_quantity} received · {balance.pending_quantity} {line.unit} pending</p></div><label className="receipt-batch-select"><input type="checkbox" aria-label={`Delivered ${line.name}${row.manufacturer_batch ? ` batch ${row.manufacturer_batch}` : ''}`} checked={delivered} onChange={e=>setQuantities(current=>({...current,[row.key]:e.target.checked?String(row.quantity):'0'}))}/>Delivered today</label></div>
            {row.note && <p className="section-note">{row.note}</p>}
            <Field label={`Receive now (${line.unit})`} aria-label={`Receive now for ${line.name}${row.manufacturer_batch ? ` batch ${row.manufacturer_batch}` : ''}`} name={`quantity-${row.key}`} type="number" min="0" max={row.quantity} step="1" required
              value={quantities[row.key]} onChange={event => setQuantities(current => ({ ...current, [row.key]: event.target.value }))} />
            <fieldset className="worker-fieldset" disabled={!delivered}><legend className="sr-only">Delivery details for {line.name}</legend><div className="form-grid">
              <Field label={medicine ? 'Batch number' : 'Batch / serial (optional)'} name={`batch-${row.key}`} defaultValue={row.manufacturer_batch || ''} required={medicine && delivered} maxLength="80" />
              <Field label={medicine ? 'Expiry date' : 'Expiry date (if applicable)'} name={`expiry-${row.key}`} defaultValue={row.expiry_date || ''} type="date" required={medicine && delivered} />
              <Field label="Pack MRP (optional)" name={`mrp-${row.key}`} defaultValue={row.mrp ?? ''} type="number" min="0.01" step="0.01" />
              <Field label="Units per pack" name={`pack-${row.key}`} type="number" min="1" step="1" defaultValue={row.pack_size || 1} required={delivered} />
            </div></fieldset>
          </section>;
        })}
      </fieldset><Notice>{error}</Notice>
      {uncertain && <p className="section-note">We couldn’t confirm the receipt was saved. Select Confirm receipt save before recording another delivery. Your quantities are kept.</p>}
    </form>
  </FormDialog>;
}
