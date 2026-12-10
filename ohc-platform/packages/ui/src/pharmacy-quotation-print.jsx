import { documentWording, renderWording } from './wording-library.js';
import { useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { quotationLineAmounts } from './quotation-calculation.js';
import { itroshPrintStyle } from './itrosh-print.js';
import { useOrganisationContext } from './access-context.jsx';
import { ReportLetterhead, useLetterhead } from './organisation-letterhead.jsx';

const money = value => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const packText = (unit, line) => {
  const contents = Number(line.pack_size || 1);
  const quantity = Number(line.package_quantity ?? Math.ceil(Number(line.quantity || 0) / contents));
  const pack = line.pack_type || ({ tablets: 'strip', capsules: 'strip', bottles: 'bottle', tubes: 'tube', vials: 'vial', ampoules: 'ampoule', sachets: 'sachet' })[unit] || 'pack';
  const measure = line.measure_value ? ` · ${line.measure_value} ${line.measure_unit || ''}`.trim() : '';
  return `${quantity} ${pack}${quantity === 1 ? '' : 's'} × ${contents} ${unit}${measure}`;
};
const lineTotal = line => Number(quotationLineAmounts(line).total);
const lineAmounts = line => {
  const amounts = quotationLineAmounts(line);
  return { base: Number(amounts.base), discount: Number(amounts.discountValue), taxable: Number(amounts.taxableValue),
    gst: Number(amounts.gstValue), total: Number(amounts.total) };
};
const dateTime = value => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Not recorded';

export const quotationPrintStyle = `
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; background: white; color: #172534; font-family: 'IBM Plex Sans', Arial, sans-serif; font-size: 10pt; line-height: 1.4; }
.quotation-paper { max-width: 186mm; margin: 0 auto; }
.quotation-paper header { display: flex; justify-content: space-between; gap: 18mm; padding: 0 0 5mm; border-bottom: 2px solid #0a1f44; }
.quotation-paper h1 { margin: 0; font-size: 22pt; letter-spacing: -.02em; }
.quotation-paper h2 { margin: 0 0 2mm; font-size: 11pt; text-transform: uppercase; letter-spacing: .08em; }
.quotation-paper p { margin: 1mm 0; }
.quotation-paper .muted { color: #596879; }
.quotation-paper .reference { text-align: right; }
.quotation-paper .reference strong { display: block; font-size: 15pt; }
.quotation-paper .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; margin: 5mm 0; }
.quotation-paper .party { padding: 4mm; border: 1px solid #dce2e9; border-radius: 6px; break-inside: avoid; }
.quotation-paper .cover { margin: 4mm 0; padding: 3mm; border-left: 3px solid #1554c0; background: #e8eff9; white-space: pre-wrap; }
.quotation-paper table { width: 100%; border-collapse: collapse; margin: 4mm 0; font-size: 8.5pt; }
.quotation-paper th { padding: 2.5mm 2mm; background: #0a1f44; color: #fff; text-align: left; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .04em; }
.quotation-paper td { padding: 2mm; border-bottom: 1px solid #dce2e9; vertical-align: top; }
.quotation-paper .numeric { text-align: right; white-space: nowrap; }
.quotation-paper .totals { width: 78mm; margin-left: auto; border-top: 2px solid #0a1f44; break-inside: avoid; page-break-inside: avoid; }
.quotation-paper tr { break-inside: avoid; } .quotation-paper thead { display: table-header-group; }
.quotation-paper .totals div { display: flex; justify-content: space-between; gap: 8mm; padding: 1.5mm 0; }
.quotation-paper .totals .grand { padding-top: 3mm; font-size: 12pt; font-weight: bold; }
.quotation-paper footer { display: flex; justify-content: space-between; gap: 8mm; margin-top: 5mm; padding-top: 2mm; border-top: 1px solid #dce2e9; color: #596879; font-size: 8.5pt; break-inside: avoid; }
@media print { .quotation-paper { max-width: none; } }
${itroshPrintStyle}
`;

export function QuotationDocument({ quote, indent, organisation, letterhead }) {
  const buyerName = organisation?.id && organisation.id === indent.buyer_id ? organisation.name : indent.buyer_name;
  const supplierName = organisation?.id && organisation.id === quote.supplier_id ? organisation.name : quote.supplier_name;
  const items = new Map(indent.items.map(item => [item.id, item]));
  const totals = quote.lines.reduce((sum, line) => { const amount = lineAmounts(line); return { base: sum.base + amount.base, discount: sum.discount + amount.discount, taxable: sum.taxable + amount.taxable, gst: sum.gst + amount.gst, total: sum.total + amount.total }; }, { base: 0, discount: 0, taxable: 0, gst: 0, total: 0 });
  const delivery = Number(quote.delivery_charge || 0);
  return <main className="quotation-paper">{organisation && <ReportLetterhead organisation={organisation} letterhead={letterhead} />}<header><div><p className="muted">ITROSH</p><h1>{documentWording(quote, 'report.quotation.title')}</h1><p className="muted">Prepared for {buyerName}</p></div><div className="reference"><strong>{indent.code}</strong><p>Quoted {dateTime(quote.quoted_at || quote.created_at)}</p><p>Valid until {quote.valid_until}</p></div></header>
    <section className="parties"><div className="party"><h2>Supplier</h2><p><strong>{supplierName}</strong></p><p className="muted">Prepared by {quote.updated_by?.name || quote.created_by?.name || 'Not recorded'}</p></div><div className="party"><h2>Buyer</h2><p><strong>{buyerName}</strong></p><p className="muted">Request revision {indent.request_revision || 1} · {indent.code}</p></div></section>
    {quote.cover_letter && <section className="cover"><h2>Cover letter</h2>{quote.cover_letter}</section>}
    <table><thead><tr><th>Item</th><th>Brand / package</th><th className="numeric">Quantity</th><th className="numeric">Rate / pack</th><th className="numeric">Discount</th><th className="numeric">GST</th><th className="numeric">Line total</th></tr></thead><tbody>{quote.lines.map(line => { const item = items.get(line.item_id) || {}; const discount = Number(line.discount_value ?? Number(line.quantity || 0) * Number(line.unit_price || 0) * Number(line.discount_percent || 0) / 100); return <tr key={line.item_id}><td><strong>{item.name || 'Item'}</strong><br /><span className="muted">Requested: {item.quantity || 0} {item.unit || ''}</span></td><td>{line.not_applicable ? 'Not supplied' : <>{line.brand || item.brand || 'Brand not specified'}<br /><span className="muted">{packText(item.unit, line)}</span></>}</td><td className="numeric">{line.not_applicable ? '—' : `${line.quantity} ${item.unit || ''}`}</td><td className="numeric">{line.not_applicable ? '—' : `${money(Number(line.unit_price || 0) * Number(line.pack_size || 1))} / ${line.pack_type || 'pack'}`}</td><td className="numeric">{line.not_applicable ? '—' : line.discount_type === 'value' ? money(discount) : line.discount_type === 'percent' ? `${line.discount_percent || 0}%` : `${money(discount)} · ${line.discount_percent || 0}%`}</td><td className="numeric">{line.not_applicable ? '—' : `${line.tax_percent || 0}%`}</td><td className="numeric">{line.not_applicable ? '—' : money(lineTotal(line))}</td></tr>; })}</tbody></table>
    <section className="totals"><div><span>Item value</span><strong>{money(totals.base)}</strong></div><div><span>Line discounts</span><strong>−{money(totals.discount)}</strong></div><div><span>Taxable value</span><strong>{money(totals.taxable)}</strong></div><div><span>GST</span><strong>{money(totals.gst)}</strong></div><div><span>Delivery</span><strong>{money(delivery)}</strong></div><div className="grand"><span>Final quotation total</span><strong>{money(quote.total ?? totals.total + delivery)}</strong></div></section>
    <footer><span>Delivery estimate: {quote.delivery_days} day{Number(quote.delivery_days) === 1 ? '' : 's'}</span><span>{renderWording(documentWording(quote, 'report.quotation.note'), { indent_code: indent.code })}</span></footer>
  </main>;
}

export function QuotationPrintDialog({ quote, indent, onClose }) {
  const { api, session } = useOrganisationContext();
  const header = useLetterhead(api, session?.organisation?.id || '');
  const frame = useRef(null);
  const [ready, setReady] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = `Quotation ${indent.code}`;
  const html = '<!doctype html>' + renderToStaticMarkup(<html><head><meta charSet="utf-8" /><title>{title}</title><style>{quotationPrintStyle}</style></head><body><QuotationDocument quote={quote} indent={indent} organisation={session?.organisation} letterhead={header.value} /></body></html>);
  return <RecordDialog title="Quotation preview" description="Review the print-ready quotation, then save it as a PDF if needed." wide busy={busy} onClose={onClose} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Close</Button><Button disabled={busy || header.loading || ready !== html} busy={busy} onClick={async () => { setBusy(true); setError(''); try { const win = frame.current.contentWindow; await win.document.fonts.ready; await Promise.all([...win.document.images].map(image => image.decode())); win.focus(); win.print(); } catch { setError('Unable to open the print dialogue. Please try again.'); } finally { setBusy(false); } }}>Print / Save as PDF</Button></>}><Notice>{error || header.error}</Notice>{header.error && <Button variant="secondary" onClick={header.reload}>Reload letterhead</Button>}{header.loading ? <p role="status">Loading organisation letterhead...</p> : <iframe ref={frame} className="certificate-preview quotation-preview" title={title} srcDoc={html} onLoad={() => setReady(html)} />}</RecordDialog>;
}
