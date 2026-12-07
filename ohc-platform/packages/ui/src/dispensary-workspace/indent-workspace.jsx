import { ArrowLeft, ClipboardList, FileCheck2, FileText, GitCompareArrows, MapPin, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button, StatusBadge, dateTime } from '../components.jsx';
import { DataTable } from '../components/ui/animate-table-motion';
import { PageHeader, SectionNavigation } from '../components/ui/ohc';
import { ComparativeTable, ComparisonExport, IOCSummary } from '../procurement-comparison.jsx';
import { IndentResponseTracker } from '../indent-tracking.jsx';
import './indent-detail-compact.css';

const money = value => Number(value || 0).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });
const when = value => value ? dateTime(value) : 'Not recorded';
const sections = [['indent', 'Indent', ClipboardList], ['quotations', 'Quotations', FileText], ['comparison', 'Comparison', GitCompareArrows], ['approval', 'Approval', ShieldCheck], ['orders', 'Orders & receipts', FileCheck2]];

function QuotationList({ data, onPreview }) {
  const rows = data.suppliers.map(supplier => ({ ...supplier, quote: data.quotes.find(quote => quote.supplier_id === supplier.id) }));
  return <DataTable title="Pharmacy quotations" caption="Current pharmacy quotations" tableClassName="indent-quotation-grid" rows={rows} rowKey={row => row.id} columns={[
    { id: 'supplier', header: 'Pharmacy', cell: row => <><strong>{row.name}</strong>{row.quote && <span className="cell-subtitle">Prepared by {row.quote.updated_by?.name || row.quote.created_by?.name || 'Not recorded'} · {when(row.quote.quoted_at)}</span>}</> },
    { id: 'response', header: 'Response', cell: ({ quote }) => <StatusBadge tone={!quote || quote.expired || quote.eligible === false ? 'warning' : 'success'}>{!quote ? data.status === 'draft' ? 'Not sent' : 'Awaiting quotation' : quote.expired ? 'Expired' : quote.eligible === false ? 'Unavailable' : data.items.some(item => (quote.lines.find(line => line.item_id === item.id)?.quantity || 0) < item.quantity) ? 'Partial offer' : 'Complete offer'}</StatusBadge> },
    { id: 'terms', header: 'Delivery / validity', cell: ({ quote }) => quote ? <>{quote.delivery_days} days<span className="cell-subtitle">Valid until {quote.valid_until}</span></> : '—' },
    { id: 'total', header: 'Quoted total', cell: ({ quote }) => quote ? <strong>{money(quote.total)}</strong> : '—' },
    { id: 'action', header: 'Document', cell: row => row.quote ? <Button variant="secondary" aria-label={`View quotation ${row.name}`} onClick={() => onPreview(row.quote)}><FileText size={16} />View quotation</Button> : 'Not received' },
  ].map(column => ({ ...column, className: `indent-quote-${column.id}` }))} emptyTitle="No pharmacies selected" emptyDescription="Add approved pharmacies to this indent before sending it." />;
}

export function IndentWorkspace({ api, data, tab = 'indent', href, backHref, backLabel, pageAction, busy, refresh, summary, action, orders, history, activity, onPreview, onCompare, onIOC, onWithdraw, onConfirmOrders }) {
  const canRecommend = !!data.approval_access?.recommend && data.status === 'sent' && data.quotes.length > 0;
  const approvedForOrders = data.status === 'sent' && data.ioc?.status === 'approved' && !data.ioc.stale;
  const validIOC = data.ioc && !data.ioc.stale && ['pending', 'approved'].includes(data.ioc.status);
  const recommendation = <Button onClick={onCompare} disabled={busy}>Prepare recommendation</Button>;
  return <div className="dispensary-indent-record">
    <header className="indent-record-heading">
    <a className="back-link" href={backHref}><ArrowLeft size={16} />{backLabel}</a>
    <PageHeader title={data.code} description={`${data.buyer_name} · Revision ${data.request_revision || 1}`} icon={<ClipboardList size={22} />} actions={<div className="indent-record-actions">{pageAction}<Button variant="secondary" onClick={refresh} disabled={busy} aria-label="Refresh indent"><RefreshCw size={16} />Refresh</Button></div>} />
    <div className="indent-record-identity"><StatusBadge tone={data.status === 'ordered' || approvedForOrders ? 'success' : 'neutral'}>{data.status === 'ordered' && data.orders.length > 0 && data.orders.every(order => order.supplier_invoice?.status === 'received' && order.supplier_invoice.received_at) ? 'Completed' : data.status === 'ordered' ? 'Orders confirmed' : approvedForOrders ? 'Approved \u00b7 awaiting PO confirmation' : data.status === 'sent' ? 'Open for quotations' : data.status === 'cancelled' ? 'Withdrawn' : 'Draft'}</StatusBadge>{data.buyer_site && <span><MapPin size={15} aria-hidden="true" />{data.buyer_site}</span>}<span>Created by <strong>{data.created_by?.name || 'Not recorded'}</strong> · {when(data.created_at)}</span>{data.sent_at && <span>Sent by <strong>{data.sent_by?.name || data.created_by?.name || 'Not recorded'}</strong> · {when(data.sent_at)}</span>}</div>
    </header>
    {summary}
    <SectionNavigation label="Indent sections" currentId={tab} items={sections.map(([id, label, Icon]) => ({ id, label, href: href(id), icon: <Icon size={17} aria-hidden="true" /> }))} />
    {approvedForOrders && <section className="indent-record-note" aria-label="Approved purchase order confirmation"><h2>Approved: ready to create purchase orders</h2><p>{money(data.ioc.preview.total)} / {data.ioc.preview.orders.length} supplier{data.ioc.preview.orders.length === 1 ? '' : 's'}. Confirm to create POs using the approved quantities and prices.</p>{onConfirmOrders ? <Button permission="orders:confirm" disabled={busy} onClick={onConfirmOrders}>{busy ? 'Creating purchase orders...' : 'Confirm approved orders'}</Button> : <p className="section-note">An OHC user with order confirmation access must create the purchase orders.</p>}</section>}
    {tab === 'indent' && <>
      <DataTable title="Requested items" caption="Requested items" rows={data.items} rowKey={item => item.id} columns={[{ id: 'name', header: 'Item', cell: item => <><strong>{item.name}</strong>{item.brand && <span className="cell-subtitle">{item.brand}</span>}</> }, { id: 'quantity', header: 'Requested quantity', cell: item => `${item.quantity} ${item.unit}` }]} />
      {data.notes && <section className="indent-record-note"><h2>Instructions</h2><p>{data.notes}</p></section>}
      <IndentResponseTracker indent={data} />
      {data.status === 'draft' && action?.run && <section className="indent-record-note"><h2>{action.title}</h2><p>{action.copy}</p><Button permission={action.permission} onClick={action.run} disabled={busy}>{action.label}</Button></section>}
      {history}{onWithdraw && <Button variant="ghost" disabled={busy} onClick={onWithdraw}>Withdraw indent</Button>}
    </>}
    {tab === 'quotations' && <><IndentResponseTracker indent={data} /><QuotationList data={data} onPreview={onPreview} /><div className="indent-record-footer"><p>Only responses for revision {data.request_revision || 1} appear here. Open a quotation to read its cover letter and item details.</p><a className="button button-primary" href={href('comparison')}>Compare quotations</a></div>{history}</>}
    {tab === 'comparison' && <><div className="indent-record-toolbar"><p>Review the complete offers below, then recommend the suppliers for IOC approval.</p><ComparisonExport api={api} indent={data} /></div><ComparativeTable rows={data.comparison || []} totals={data.comparison_totals || []} /><div className="indent-record-footer"><p>Check offered brands and quantities. Exceptions to item-wise L1 need a reason.</p>{canRecommend ? recommendation : <a className="button button-secondary" href={href('approval')}>View approval</a>}</div></>}
    {tab === 'approval' && <>
      <section className="indent-record-note"><h2>{validIOC ? 'Doctor recommendation & IOC' : 'Doctor recommendation needed'}</h2><p>{validIOC ? 'An authorised Doctor or Project Manager approves or returns the Doctor’s recommendation. Only the approved quantities and prices can become orders.' : data.ioc ? 'The indent or quotations changed. Review the current comparison and submit a fresh recommendation.' : 'The Doctor reviews the quotations and recommends suppliers. An authorised Doctor or Project Manager then approves through IOC.'}</p>{canRecommend && !validIOC && recommendation}</section>
      <IOCSummary ioc={data.ioc} history={data.ioc_history} onOpen={onIOC} />
    </>}
    {tab === 'orders' && <>{action && !approvedForOrders && <section className="indent-record-note"><h2>{action.title}</h2><p>{action.copy}</p>{action.run && <Button permission={action.permission} disabled={busy} onClick={action.run}>{action.label}</Button>}</section>}{data.orders.length ? orders : !approvedForOrders && <section className="indent-record-note"><h2>No orders confirmed yet</h2><p>After IOC approval, authorised OHC staff can confirm the approved supplier orders.</p><a className="button button-secondary" href={href('approval')}>View approval</a></section>}</>}
    <details className="indent-record-activity"><summary>Activity & audit trail</summary>{activity || <p>No activity recorded.</p>}</details>
  </div>;
}
