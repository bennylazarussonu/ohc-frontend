import { pharmacyAwardStatus, pharmacyQuotationHref } from './pharmacy-award-state.js';
import './pharmacy-density.css';
import { useState } from 'react';
import { ArrowRight, ClipboardList, FileText, FileUp, Filter, Pencil, RotateCcw, Search } from 'lucide-react';
import { Button, DataTable, FilterBar, InlineNotice, SelectField, StatusBadge, TextField, WorkspacePage } from './components/ui/ohc';
import { goToPage } from './hooks.js';
import { money } from './pharmacy-quotation-model.js';
const workspaceLink = (href, changes) => { const url = new URL(href, location.href); for (const [key, value] of Object.entries(changes)) { if (value == null) url.searchParams.delete(key); else url.searchParams.set(key, value); } return `?${url.searchParams}`; };

export function PharmacyRequestQueue({ resource, desk, copy, page, search, buyerId, createdFrom, createdTo, attentionOnly, actionCopy, stateCopy, rowHref }) {
  const [filterError, setFilterError] = useState('');
  const dateParts = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? ['Date not recorded', ''] : [date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }), date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })];
  };
  const link = (row, changes) => workspaceLink(desk === 'quotations' ? pharmacyQuotationHref(rowHref(row)) : rowHref(row), changes);
  const orderLink = (row, order, task) => {
    const url = new URL(rowHref(row), location.href);
    url.searchParams.set('view', 'pharmacy-orders');
    url.searchParams.set('indent', row.id);
    url.searchParams.set('panel', 'orders');
    if (order?.id) url.searchParams.set('order', order.id);
    else url.searchParams.delete('order');
    if (task) url.searchParams.set('task', task);
    else url.searchParams.delete('task');
    return `?${url.searchParams}`;
  };
  const buyerColumn = { id: 'buyer', header: 'OHC organisation / site', cell: row => <div className="queue-buyer"><strong>{row.buyer_name}</strong><small>{row.buyer_site || 'Site not recorded'}</small></div> };
  const stamp = value => { const [date, time] = dateParts(value); return <time className="queue-date" dateTime={value}><span>{date}</span><small>{time}</small></time>; };
  const quotationOutcome = row => {
    const award = pharmacyAwardStatus(row);
    const invoice = row.workspace?.order?.invoice;
    if (award === 'not_awarded') return ['Not awarded', 'neutral'];
    if (award === 'awarded') {
      const states = {
        missing: ['Awarded · invoice needed', 'warning'],
        rejected: ['Invoice correction needed', 'error'],
        uploaded: ['Invoice awaiting OHC review', 'warning'],
        verified: ['Invoice verified · delivery pending', 'success'],
        partially_received: ['Partly received · balance pending', 'warning'],
        received: ['Received by OHC', 'success'],
      };
      return states[invoice?.status || 'missing'] || ['Order awarded · check order', 'warning'];
    }
    if (row.workspace?.approval_status === 'approved') return ['Approved \u00b7 awaiting PO confirmation', 'success'];
    if (row.workspace?.approval_status === 'awaiting_order_confirmation') return ['Awaiting OHC order confirmation', 'neutral'];
    if (row.workspace?.quotation?.expired) return ['Expired · revise offer', 'warning'];
    return ['Awaiting OHC decision', 'neutral'];
  };
  const quotationAction = row => {
    const award = pharmacyAwardStatus(row);
    const order = row.workspace?.order;
    const invoiceState = order?.invoice?.status || 'missing';
    if (award === 'awarded' && order) {
      const needsInvoice = ['missing', 'rejected'].includes(invoiceState);
      const label = invoiceState === 'rejected' ? 'Replace invoice' : invoiceState === 'missing' ? 'Upload invoice' : 'View order & invoice';
      return <a className={`button queue-next-action button-${needsInvoice ? 'primary' : 'secondary'}`} href={orderLink(row, order, needsInvoice ? 'invoice' : null)}>{needsInvoice ? <FileUp size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}{label}<ArrowRight size={14} aria-hidden="true" /></a>;
    }
    const revise = award === 'pending' && row.status === 'sent' && !row.workspace?.approval_status;
    const expired = Boolean(row.workspace?.quotation?.expired);
    return <div className="queue-row-actions">
      <a className={`button queue-next-action button-${expired ? 'primary' : 'secondary'}`} href={link(row, { task: 'preview', panel: 'quotation' })}><FileText size={14} aria-hidden="true" />View quotation<ArrowRight size={14} aria-hidden="true" /></a>
      {revise && <a className="button button-icon" aria-label={`${expired ? 'Revise' : 'Edit'} quotation for ${row.code}`} title={expired ? 'Revise quotation' : 'Edit quotation'} href={link(row, { task: 'quote', panel: 'quotation' })}><Pencil size={15} aria-hidden="true" /></a>}
    </div>;
  };
  const awardLabel = row => desk === 'quotations' && pharmacyAwardStatus(row) !== 'pending' ? pharmacyAwardStatus(row) === 'not_awarded' ? 'Not awarded' : 'Order awarded' : stateCopy(row);
  const defaultColumns = [
    { id: 'code', header: 'Indent', cell: row => <div className="queue-identity"><a href={desk === 'quotations' ? pharmacyQuotationHref(rowHref(row)) : rowHref(row)}>{row.code}</a>{row.request_revision > 1 ? <StatusBadge tone="warning"><RotateCcw size={11} aria-hidden="true" />Revision {row.request_revision}</StatusBadge> : <small>Original request</small>}</div> },
    { id: 'buyer', header: 'OHC organisation / site', cell: row => <div className="queue-buyer"><strong>{row.buyer_name}</strong><small>{row.buyer_site || 'Site not recorded'}</small></div> },
    { id: 'items', header: 'Items', cell: row => row.item_count },
    { id: 'received', header: 'Received', cell: row => { const [date, time] = dateParts(row.sent_at || row.created_at); return <time className="queue-date" dateTime={row.sent_at || row.created_at}><span>{date}</span><small>{time}</small></time>; } },
    { id: 'stage', header: desk === 'invoices' ? 'Document status' : 'Next step', cell: row => <StatusBadge className="queue-stage" tone={pharmacyAwardStatus(row) === 'not_awarded' ? 'neutral' : ['rejected', 'partially_received'].includes(row.invoice_status) || (desk === 'indents' && row.request_revision > 1) ? 'warning' : row.status === 'ordered' || row.quote_count ? 'success' : 'neutral'}>{desk === 'indents' && <FileText size={12} aria-hidden="true" />}{awardLabel(row)}</StatusBadge> },
    { id: 'action', header: 'Action', cell: row => <a className={`button queue-next-action button-${desk === 'indents' ? 'primary' : 'secondary'}`} href={desk === 'quotations' ? pharmacyQuotationHref(rowHref(row)) : rowHref(row)}>{actionCopy(row)}<ArrowRight size={14} aria-hidden="true" /></a> },
  ];
  const columns = desk === 'quotations' ? [
    { id: 'code', header: 'Request / order', cell: row => <div className="queue-identity"><a href={link(row, { task: 'preview', panel: 'quotation' })}>{row.workspace?.order?.code || row.code}</a><small>{row.code} · revision {row.request_revision || 1}{row.workspace?.quotation ? ` · quote v${row.workspace.quotation.version}` : ''}</small></div> }, buyerColumn,
    { id: 'items', header: 'Items', cell: row => row.item_count },
    { id: 'offer', header: 'Your quotation', cell: row => { const quote = row.workspace?.quotation; return quote ? <div className="queue-identity queue-offer"><strong>{money(quote.total)}</strong><small>Sent {stamp(quote.quoted_at)}</small><small>{quote.delivery_days ?? '—'} days · valid until {quote.valid_until || 'not recorded'}</small></div> : 'No current offer'; } },
    { id: 'outcome', header: 'Outcome / next step', cell: row => { const [label, tone] = quotationOutcome(row); const order = row.workspace?.order; return <div className="queue-outcome"><StatusBadge className="queue-stage" tone={tone}>{label}</StatusBadge>{order && <small>{order.code} · {money(order.total)}</small>}</div>; } },
    { id: 'action', header: 'Action', cell: quotationAction },
  ] : defaultColumns;
  return <WorkspacePage className={`pharmacy-queue pharmacy-queue-${desk}`} wide title={copy[0]} description={desk === 'quotations' ? 'Track each offer, award and invoice task from one list.' : copy[1]} icon={<ClipboardList size={23} />}>
    <DataTable title={desk === 'indents' ? 'Received indents' : copy[0]} caption="Supply desk records" meta={resource.loading ? 'Loading…' : `${resource.data?.total || 0} ${desk === 'indents' ? 'requests' : 'records'} · latest first`} rows={resource.data?.items || []} columns={columns} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyTitle={`No ${copy[0].toLowerCase()} right now`} emptyDescription={desk === 'indents' ? 'New or revised OHC requests will appear here when a connected OHC sends an indent.' : copy[1]} toolbar={<><form method="get" onSubmit={event => { const data = new FormData(event.currentTarget); if (data.get('created_from') && data.get('created_to') && data.get('created_from') > data.get('created_to')) { event.preventDefault(); setFilterError('The From date must be on or before the To date.'); } else setFilterError(''); }}><input type="hidden" name="view" value={`pharmacy-${desk}`} /><input type="hidden" name="desk" value={desk} />{attentionOnly && <input type="hidden" name="attention" value="1" />}<FilterBar density="compact" className="pharmacy-queue-filters"><TextField label="Find request" name="search" type="search" defaultValue={search} placeholder="Indent number, OHC or site" /><SelectField label="OHC / site" name="buyer_id" defaultValue={buyerId}><option value="">All connected OHCs</option>{(resource.data?.buyer_options || []).map(buyer => <option key={buyer.id} value={buyer.id}>{buyer.name}{buyer.site ? ` · ${buyer.site}` : ''}</option>)}</SelectField><TextField label="From" name="created_from" type="date" defaultValue={createdFrom} /><TextField label="To" name="created_to" type="date" defaultValue={createdTo} /><Button type="submit" variant="secondary"><Search size={14} aria-hidden="true" />Apply</Button><a className="button button-ghost" href={`?view=pharmacy-${desk}`}><RotateCcw size={13} aria-hidden="true" />Clear</a></FilterBar></form><InlineNotice>{filterError}</InlineNotice>{attentionOnly && <p className="section-note"><Filter size={13} aria-hidden="true" /> Showing requests needing attention. <a href={`?view=pharmacy-${desk}`}>Clear filter</a></p>}</>} pagination={{ page, pageSize: 20, total: resource.data?.total || 0, onPage: goToPage }} />
  </WorkspacePage>;
}
