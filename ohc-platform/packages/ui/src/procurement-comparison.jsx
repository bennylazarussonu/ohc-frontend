import { useState } from 'react';
import { MobileComparison } from './procurement-comparison-mobile.jsx';
import './procurement-comparison-mobile.css';
import Decimal from 'decimal.js';
import { Button, Field, Notice, StatusBadge, TableScroll, dateTime } from './components.jsx';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { ProcurementPrintButton, ProcurementDocumentHeader } from './procurement-print.jsx';

const amount = (value, digits = 2) => {
  const [whole, fraction] = new Decimal(String(value || 0)).toFixed(digits).split('.');
  return `₹${BigInt(whole).toLocaleString('en-IN')}.${fraction}`;
};
export const iocStatus = ioc => !ioc ? 'Doctor recommendation needed' : ioc.stale ? 'Changed — fresh recommendation needed' : ({ pending: 'Awaiting approval', approved: 'IOC approved', returned: 'Returned to Doctor' })[ioc.status];

export function ComparisonExport({ api, indent, ioc = null, disabled = false }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const rows = (ioc ? ioc.comparison : indent.comparison) || [];
  const totals = (ioc ? ioc.comparison_totals : indent.comparison_totals) || [];
  return <div className="comparison-export"><Button permission="procurement:export" variant="secondary" busy={busy} disabled={busy || disabled} onClick={async () => {
    setBusy(true); setError('');
    try {
      const query = new URLSearchParams({ version: String(indent.version) });
      if (ioc) query.set('ioc_id', ioc.id);
      const blob = await api.request(`/pharmacy/indents/${indent.id}/comparison.xlsx?${query}`, { responseType: 'blob' });
      const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = `${indent.code}-${ioc?.code || 'comparative'}-r${ioc?.request_revision || indent.request_revision || 1}.xlsx`;
      document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }}>{busy ? 'Preparing Excel…' : 'Download Excel'}</Button><ProcurementPrintButton title={`Comparative statement ${indent.code}${ioc ? ` · ${ioc.code}` : ''}`} label="Print comparison / PDF" landscape disabled={disabled || busy || !rows.length}>
    <ProcurementDocumentHeader title="Comparative statement" reference={`${indent.code} · revision ${ioc?.request_revision || indent.request_revision || 1}${ioc ? ` · ${ioc.code}` : ''}`} buyer={indent.buyer_name} site={indent.buyer_site} />
    <p>{ioc ? 'Saved comparison used for this IOC recommendation.' : 'Current quotations for this indent revision.'}</p><ComparativeTable rows={rows} totals={totals} printable />
    {ioc && <section><h2>Doctor recommendation & IOC</h2><p>Recommended by {ioc.recommended_by?.name || 'Not recorded'} · {ioc.recommended_at ? dateTime(ioc.recommended_at) : 'Not recorded'}</p><p>{ioc.reason || 'No additional recommendation note recorded.'}</p><p>Status: {iocStatus(ioc)}</p>{ioc.decided_at && <p>Decision by {ioc.decided_by?.name || 'Not recorded'} · {dateTime(ioc.decided_at)} · {ioc.decision_reason || 'No additional decision note'}</p>}{ioc.preview?.orders?.map(order => <p key={order.supplier_id}>{order.supplier_name}: {amount(order.total)} · {order.lines.map(line => `${line.name}: ${line.quantity} ${line.unit}`).join('; ')}</p>)}</section>}
  </ProcurementPrintButton><Notice>{error}</Notice></div>;
}

export function ComparativeTable({ rows = [], totals = [], printable = false }) {
  if (printable) return <DesktopComparativeTable rows={rows} totals={totals} printable />;
  return <div className="responsive-comparison"><MobileComparison rows={rows} totals={totals} /><div className="comparison-desktop"><DesktopComparativeTable rows={rows} totals={totals} /></div></div>;
}

function DesktopComparativeTable({ rows = [], totals = [], printable = false }) {
  const suppliers = totals.length ? totals : [...new Map(rows.flatMap(row => row.offers.map(offer => [offer.supplier_id, { supplier_id: offer.supplier_id, supplier_name: offer.supplier_name }]))).values()];
  return <div className="comparative-statement comparison-sheet"><p className="section-note">Overall L1/L2/L3 compares the complete indent after discount, GST and delivery. Partial or ineligible offers are not ranked. Small labels beside rates show item-wise ranks.</p><p className="comparison-scroll-hint">Scroll sideways to compare suppliers.</p><TableScroll><table style={{ minWidth: 570 + suppliers.length * 210 }}><caption className="sr-only">Comparative statement</caption><thead><tr><th scope="col" rowSpan={2} className="sheet-serial">S.No.</th><th scope="col" rowSpan={2} className="sheet-item">Item description</th><th scope="col" rowSpan={2} className="sheet-unit">UOM</th><th scope="col" rowSpan={2} className="sheet-quantity">Qty</th>{suppliers.map(supplier => <th scope="colgroup" colSpan={2} key={supplier.supplier_id}>{supplier.supplier_name}</th>)}<th scope="col" rowSpan={2}>Remarks</th></tr><tr>{suppliers.map(supplier => <SupplierColumns key={supplier.supplier_id} />)}</tr></thead><tbody>{rows.map((row, index) => <tr key={row.item_id}><td>{index + 1}</td><th scope="row">{row.name}</th><td>{row.unit}</td><td className="sheet-number">{row.quantity}</td>{suppliers.map(supplier => { const offer = row.offers.find(offer => offer.supplier_id === supplier.supplier_id); return <SupplierCells key={supplier.supplier_id} offer={offer} required={row.quantity} />; })}<td>{row.brand ? `Requested: ${row.brand}` : '—'}</td></tr>)}</tbody><tfoot>{[['Goods after discount', 'net'], ['GST', 'tax'], ['Delivery', 'delivery_charge'], ['TOTAL COST', 'total']].map(([label, key]) => <tr key={key} className={key === 'total' ? 'sheet-grand-total' : ''}><th scope="row" colSpan={4}>{label}</th>{suppliers.map(supplier => <td key={supplier.supplier_id} colSpan={2} className="sheet-number">{supplier[key] == null ? '—' : amount(supplier[key])}</td>)}<td>{key === 'total' ? 'GST + delivery included' : ''}</td></tr>)}<tr className="sheet-overall-rank"><th scope="row" colSpan={4}>OVERALL RANKING</th>{suppliers.map(supplier => <td key={supplier.supplier_id} colSpan={2} className={supplier.rank === 1 ? 'sheet-best' : ''}>{supplier.rank ? <strong>L{supplier.rank}</strong> : 'Not ranked'}</td>)}<td>Equal totals share a rank</td></tr><tr><th scope="row" colSpan={4}>Response</th>{suppliers.map(supplier => <td key={supplier.supplier_id} colSpan={2}>{supplier.status || '—'}</td>)}<td /></tr></tfoot></table></TableScroll>
    <details className="comparison-details" open={printable}><summary>Brands, packs, discounts and delivery terms</summary><TableScroll><table><caption className="sr-only">Quotation details</caption><thead><tr>{['Item', 'Supplier', 'Brand / package', 'Offered qty', 'Discount', 'GST', 'Delivery / validity'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{rows.flatMap(row => row.offers.map(offer => <tr key={`${row.item_id}-${offer.supplier_id}`}><th scope="row">{row.name}</th><td>{offer.supplier_name}</td><td>{offer.brand || 'Not specified'} · {offer.pack_size} {row.unit} / {offer.pack_type}{offer.measure_value ? ` · ${offer.measure_value} ${offer.measure_unit}` : ''}</td><td>{offer.quantity} {row.unit} · {offer.availability}</td><td>{offer.discount_percent}%</td><td>{offer.tax_percent}%</td><td>{amount(offer.delivery_charge)} · {offer.delivery_days} days · valid {offer.valid_until} · minimum goods {amount(offer.minimum_goods_value)}</td></tr>))}</tbody></table></TableScroll></details>
  </div>;
}

function SupplierColumns() { return <><th scope="col">Rate incl. GST</th><th scope="col">Value incl. GST</th></>; }
function SupplierCells({ offer, required }) {
  return <><td className="sheet-number">{offer?.eligible ? <>{amount(offer.comparable_rate, 4)}{offer.rank && <span className={`sheet-item-rank${offer.rank === 1 ? ' sheet-best' : ''}`}>L{offer.rank}</span>}</> : '—'}</td><td className="sheet-number">{offer?.eligible ? offer.value_for_requirement != null ? amount(offer.value_for_requirement) : `Partial ${offer.quantity}/${required}` : offer?.availability || 'No quotation'}</td></>;
}

export function SupplierTotals({ preview }) {
  if (!preview) return null;
  return <section className="ioc-totals" aria-label="Recommended order totals"><h3>Selected suppliers</h3>{preview.orders.map(order => <div className="ioc-order" key={order.supplier_id}><div><strong>{order.supplier_name}</strong>{order.lines.map(line => <small key={line.id}>{line.name}{line.brand ? ` · ${line.brand}` : ''} — {line.quantity} {line.unit}</small>)}<small>Goods {amount(order.net)} + GST {amount(order.tax)} + delivery {amount(order.delivery_charge)}</small></div><strong>{amount(order.total)}</strong></div>)}<div className="ioc-grand-total"><span>Total for approval</span><strong>{amount(preview.total)}</strong></div></section>;
}

export function IOCSummary({ ioc, history = [], onOpen }) {
  if (!ioc) return null;
  return <section className="surface-panel ioc-summary"><div className="pharmacy-line-heading"><div><h2>{ioc.code} · Inter Office Correspondence</h2><p>{iocStatus(ioc)}</p></div><Button variant="secondary" onClick={onOpen}>View IOC</Button></div><p className="section-note">Recommended by {ioc.recommended_by?.name} · {dateTime(ioc.recommended_at)} · {amount(ioc.preview.total)}</p>{ioc.reason && <p>{ioc.reason}</p>}{ioc.decided_at && <p className="section-note">{ioc.status === 'approved' ? 'Approved' : 'Returned'} by {ioc.decided_by?.name} · {dateTime(ioc.decided_at)}</p>}{ioc.decision_reason && <p><strong>Approver’s note:</strong> {ioc.decision_reason}</p>}{ioc.stale && <Notice>The indent or quotations changed. This IOC cannot authorise an order; the Doctor must recommend again.</Notice>}{history.length > 0 && <details><summary>Previous IOCs ({history.length})</summary>{history.map(record => <p key={record.id}>{record.code} · {record.status} · {amount(record.preview.total)} · {record.recommended_by?.name} · {dateTime(record.recommended_at)}{record.decision_reason ? ` · ${record.decision_reason}` : ''}</p>)}</details>}</section>;
}

export function IOCDialog({ api, indent, onClose, onSaved }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [saved, setSaved] = useState(null);
  const ioc = indent.ioc;
  const canDecide = indent.status === 'sent' && !ioc.stale && ioc.status === 'pending' && indent.approval_access?.approve;
  const canConfirm = indent.status === 'sent' && !ioc.stale && ioc.status === 'approved' && (indent.approval_access?.confirm ?? indent.approval_access?.manage);
  const submit = async decision => {
    if (busy || (decision === 'return' && !reason.trim())) return;
    setBusy(true); setError('');
    try { setSaved(await api.post(decision === 'confirm' ? `/pharmacy/indents/${indent.id}/confirm` : `/pharmacy/indents/${indent.id}/iocs/${ioc.id}/decision`, decision === 'confirm' ? { version: indent.version, allocations: ioc.allocations } : { version: ioc.version, decision, reason: reason.trim() })); window.dispatchEvent(new Event('procurement-approval-changed')); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <FormDialog className="procurement-comparison-dialog" title={`${ioc.code} · IOC approval`} description={`${indent.buyer_name}${indent.buyer_site ? ` · ${indent.buyer_site}` : ''} · ${indent.code} · revision ${ioc.request_revision}`} busy={busy} finished={!!saved} onClose={saved ? onSaved : onClose} footer={close => <><Button variant="secondary" disabled={busy} onClick={close}>Close</Button>{canDecide && <><Button permission="procurement:approve" variant="secondary" disabled={busy || !reason.trim()} onClick={() => submit('return')}>Return to Doctor</Button><Button permission="procurement:approve" busy={busy} disabled={busy} onClick={() => submit('approve')}>Approve IOC</Button></>}{canConfirm && <Button permission="orders:confirm" busy={busy} disabled={busy} onClick={() => submit('confirm')}>Confirm approved orders</Button>}</>}>
    <div className="ioc-document-heading"><StatusBadge tone={ioc.status === 'approved' && !ioc.stale ? 'success' : 'warning'}>{iocStatus(ioc)}</StatusBadge><p>From: {ioc.recommended_by?.name} (Doctor) · To: Doctor / Project Manager</p><p>Subject: Approval for procurement against {indent.code}</p><p className="section-note">Recommended {dateTime(ioc.recommended_at)}. This record fixes the selected quantities, quotation versions and totals.</p></div>
    {ioc.stale && <Notice>A fresh Doctor recommendation is needed because the indent or quotations changed.</Notice>}
    <SupplierTotals preview={ioc.preview} />{ioc.reason && <section><h3>Doctor’s recommendation</h3><p>{ioc.reason}</p></section>}
    <details className="ioc-comparison-details"><summary>View comparative statement used for this IOC</summary><ComparisonExport api={api} indent={indent} ioc={ioc} disabled={busy} /><ComparativeTable rows={ioc.comparison} totals={ioc.comparison_totals} /></details>
    {ioc.decided_at && <p>{ioc.status === 'approved' ? 'Approved' : 'Returned'} by {ioc.decided_by?.name} · {dateTime(ioc.decided_at)}{ioc.decision_reason ? ` · ${ioc.decision_reason}` : ''}</p>}
    {canDecide && <Field label="Approver’s note" hint="Required when returning to the Doctor." value={reason} onChange={event => setReason(event.target.value)} multiline maxLength={2000} disabled={busy} />}
    {canConfirm && <p className="section-note">Confirmation creates each supplier order once, using only the quantities and prices approved here.</p>}<Notice>{error}</Notice>
  </FormDialog>;
}
