import { documentWording } from './wording-library.js';
import { lazy, Suspense, useState } from 'react';
import Decimal from 'decimal.js';
import { Printer } from 'lucide-react';
import { Button, Loading } from './components.jsx';
import { useOrganisationContext } from './access-context.jsx';
import { ReportLetterhead } from './organisation-letterhead.jsx';

const PrintDialog = lazy(() => import('./clinical-print.jsx').then(module => ({ default: module.ClinicalPrintDialog })));
const when = value => value ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', ...(value.includes('T') ? { timeStyle: 'short' } : {}) }).format(new Date(value.includes('T') ? value : value + 'T12:00:00+05:30')) : 'Not recorded';
export const printMoney = value => value == null ? 'Not recorded' : `₹${new Decimal(value).toFixed(2)}`;
const printStyles = `
@page { size: A4; margin: 12mm; }
.procurement-paper { color:#111; font:9pt/1.4 Arial,sans-serif; overflow-wrap:anywhere; }
.procurement-paper header { border-bottom:2px solid #222; margin-bottom:5mm; padding-bottom:3mm; }
.procurement-paper h1 { font-size:17pt; margin:0 0 2mm; } .procurement-paper h2 { font-size:12pt; margin:4mm 0 2mm; }
.procurement-paper p { margin:1mm 0 2mm; white-space:pre-wrap; }
.procurement-paper dl { display:grid; grid-template-columns:1fr 1fr; gap:2mm 6mm; margin:4mm 0; }
.procurement-paper dl>div { break-inside:avoid; } .procurement-paper dt { font-weight:bold; } .procurement-paper dd { margin:0; }
.procurement-paper table { width:100%!important; min-width:0!important; border-collapse:collapse; table-layout:fixed; font-size:8pt; }
.procurement-paper th,.procurement-paper td { border:1px solid #aaa; padding:2mm; vertical-align:top; text-align:left; overflow-wrap:anywhere; white-space:normal; }
.procurement-paper th { background:#eee; } .procurement-paper th:first-child { width:25%; }
.procurement-paper tr { break-inside:avoid; } .procurement-paper thead { display:table-header-group; }
.procurement-paper tfoot { display:table-row-group; } .procurement-paper small { display:block; font-size:7pt; }
.procurement-paper .table-scroll { overflow:visible; } .procurement-paper .sr-only { position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%); }
.procurement-paper .paper-totals { margin:5mm 0 5mm auto; width:75mm; break-inside:avoid; page-break-inside:avoid; }
.procurement-paper .paper-totals p { display:flex; justify-content:space-between; gap:3mm; }
.procurement-paper .paper-totals p:last-child { border-top:1px solid #333; padding-top:2mm; font-weight:bold; }
.procurement-paper .paper-signatures { display:flex; justify-content:space-between; gap:12mm; margin-top:12mm; break-inside:avoid; }
.procurement-paper .paper-signatures p { border-top:1px solid #555; padding-top:2mm; width:45%; }
.procurement-paper .paper-balance { break-inside:avoid; page-break-inside:avoid; }
.procurement-paper .comparison-scroll-hint,.procurement-paper summary { display:none; }
.procurement-paper .table-hint { display:none; }
.procurement-paper .comparative-statement>p { font-size:8pt; } .procurement-paper .comparison-sheet table { font-size:7pt; }
.procurement-paper .comparison-sheet th:first-child { width:4%; } .procurement-paper .comparison-sheet .sheet-item { width:19%; }
.procurement-paper .comparison-sheet .sheet-unit { width:6%; } .procurement-paper .comparison-sheet .sheet-quantity { width:5%; }
.procurement-paper .comparison-sheet td,.procurement-paper .comparison-sheet th { padding:1.5mm; }
.procurement-paper .comparison-details { margin-top:5mm; } .procurement-paper .sheet-item-rank { display:block; font-size:6pt; }
.procurement-paper .comparison-details th:first-child { width:20%; }
.procurement-paper .comparison-details summary { display:block; font-weight:bold; margin:3mm 0; list-style:none; }
.procurement-paper .sheet-best { background:#edf4ed; } .procurement-paper .section-note { margin:2mm 0; }
`;

export function ProcurementPrintButton({ title, children, landscape = false, label = 'Print / PDF', disabled = false }) {
  const [open, setOpen] = useState(false);
  const { api, session } = useOrganisationContext();
  return <><Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}><Printer size={15} aria-hidden="true" />{label}</Button>{open && <Suspense fallback={<Loading />}><PrintDialog api={api} organisation={session?.organisation} className="opd-print-dialog" title={title} styles={printStyles + (landscape ? '\n@page { size: A4 landscape; margin: 10mm; }' : '')} onClose={() => setOpen(false)}>{letterhead => <article className="procurement-paper">{session?.organisation && <ReportLetterhead organisation={session.organisation} letterhead={letterhead} />}{children}</article>}</PrintDialog></Suspense>}</>;
}

export function ProcurementDocumentHeader({ title, buyer, supplier, reference, date, site }) {
  return <><header><h1>{title}</h1><p><strong>{reference}</strong>{date ? ` · ${when(date)}` : ''}</p></header><dl><div><dt>OHC / buyer</dt><dd>{buyer || 'Not recorded'}{site && <small>{site}</small>}</dd></div>{supplier && <div><dt>Supplier</dt><dd>{supplier}</dd></div>}</dl></>;
}

export function OrderPrintButton({ order }) {
  const { session } = useOrganisationContext();
  const org = session?.organisation;
  const buyerName = org?.id && org.id === order.buyer_id ? org.name : order.buyer_name;
  const supplierName = org?.id && org.id === order.supplier_id ? org.name : order.supplier_name;
  return <ProcurementPrintButton title={`Purchase order ${order.code}`} label="Print order / PDF"><ProcurementDocumentHeader title={documentWording(order, 'report.order.title')} reference={order.code} buyer={buyerName} supplier={supplierName} date={order.confirmed_at} />
    <p>Confirmed by {order.confirmed_by?.name || 'Not recorded'} · Delivery estimate: {order.delivery_days ?? 'Not recorded'} days</p>
    <table><thead><tr>{['Item / brand', 'Quantity / package', 'Rate / pack', 'Discount', 'GST', 'Amount incl. GST'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{order.lines.map(line => <tr key={line.id}><td><strong>{line.name}</strong><small>{line.brand || 'Brand not specified'}</small></td><td>{line.quantity} {line.unit}<small>{line.pack_size || 1} {line.unit} / {line.pack_type || 'pack'}{line.measure_value ? ` · ${line.measure_value} ${line.measure_unit || ''}` : ''}</small></td><td>{line.unit_price == null ? 'Not recorded' : printMoney(new Decimal(line.unit_price).times(line.pack_size || 1))}</td><td>{line.discount_percent ?? 'Not recorded'}%<small>{printMoney(line.discount_value)}</small></td><td>{line.tax_percent ?? 'Not recorded'}%<small>{printMoney(line.tax)}</small></td><td>{line.net == null || line.tax == null ? 'Not recorded' : printMoney(new Decimal(line.net).plus(line.tax))}</td></tr>)}</tbody></table>
    <section className="paper-totals">{[['Goods after discount',order.net],['GST',order.tax],['Delivery',order.delivery_charge],['Approved order total',order.total]].map(([label,value]) => <p key={label}><span>{label}</span><strong>{printMoney(value)}</strong></p>)}</section><p>{documentWording(order, 'report.order.note')}</p><div className="paper-signatures"><p>{documentWording(order, 'report.order.buyer_signature')}</p><p>{documentWording(order, 'report.order.supplier_signature')}</p></div>
  </ProcurementPrintButton>;
}

export function ReceiptPrintButton({ order, receipt }) {
  const { session } = useOrganisationContext();
  const org = session?.organisation;
  const buyerName = org?.id && org.id === order.buyer_id ? org.name : order.buyer_name;
  const supplierName = org?.id && org.id === order.supplier_id ? org.name : order.supplier_name;
  const invoice = order.supplier_invoice;
  return <ProcurementPrintButton title={`Goods receipt ${receipt.number}`} label={`Print ${receipt.number} / PDF`}><ProcurementDocumentHeader title={documentWording(receipt, 'report.receipt.title')} reference={receipt.number} buyer={buyerName} supplier={supplierName} date={receipt.created_at} />
    <p>Order {order.code} · Supplier invoice {invoice.invoice_number} · Invoice date {when(invoice.invoice_date)}</p><p>Received by {receipt.received_by?.name || 'Not recorded'} · Invoice verified by {invoice.verified_by?.name || 'Not recorded'}{invoice.verified_at ? ` · ${when(invoice.verified_at)}` : ''}</p>
    <table><thead><tr>{['Item / brand','Received quantity','Batch / serial','Expiry','Pack MRP','Receipt value'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{receipt.items.map((item,index) => { const line = order.lines.find(line => line.id === item.item_id); return <tr key={item.receipt_line_id || index}><td><strong>{item.name}</strong><small>{item.brand || line?.brand || 'Brand not specified'}</small></td><td>{item.quantity} {item.unit}<small>{item.pack_size || 1} {item.unit} / pack</small></td><td>{item.manufacturer_batch || 'Not recorded'}</td><td>{item.expiry_date ? when(item.expiry_date) : item.kind === 'medicine' ? 'Not recorded' : 'Not applicable'}</td><td>{printMoney(item.mrp)}</td><td>{printMoney(item.value)}</td></tr>; })}</tbody></table>
    <section className="paper-totals">{receipt.goods_total != null && <p><span>Received goods value</span><strong>{printMoney(receipt.goods_total)}</strong></p>}{receipt.delivery_charge != null && <p><span>Delivery allocated to this receipt</span><strong>{printMoney(receipt.delivery_charge)}</strong></p>}<p><span>Recorded receipt total</span><strong>{printMoney(receipt.total)}</strong></p></section>
    <section className="paper-balance"><h2>Current order balance</h2><p>These balances reflect all deliveries recorded so far, rather than the balance at this receipt’s date.</p><table><thead><tr><th>Item</th><th>Ordered</th><th>Received to date</th><th>Pending</th></tr></thead><tbody>{(invoice.receipt_summary?.lines || []).map(line => <tr key={line.item_id}><td>{line.name}</td><td>{line.ordered_quantity} {line.unit}</td><td>{line.received_quantity}</td><td>{line.pending_quantity}</td></tr>)}</tbody></table></section><div className="paper-signatures"><p>{documentWording(receipt, 'report.receipt.receiver_signature')}</p><p>{documentWording(receipt, 'report.receipt.supplier_signature')}</p></div>
  </ProcurementPrintButton>;
}
