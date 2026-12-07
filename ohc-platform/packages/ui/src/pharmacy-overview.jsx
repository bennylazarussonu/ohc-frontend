import { useEffect } from 'react';
import { Button, Notice, PageTitle, StatusBadge } from './components.jsx';
import { DataTable } from './components/ui/animate-table-motion';
import { useResource } from './hooks.js';

export function PharmacyOverview({ api }) {
  const resource = useResource(api, '/pharmacy/overview'); const reload = resource.reload;
  useEffect(() => { const refresh = () => { if (document.visibilityState !== 'hidden') reload(); }; const timer = setInterval(refresh, 30000); window.addEventListener('focus', refresh); return () => { clearInterval(timer); window.removeEventListener('focus', refresh); }; }, [reload]);
  const data = resource.data;
  const actions = data ? [
    [data.requests_needing_quote, data.requests_needing_quote === 1 ? 'OHC request needs a quotation' : 'OHC requests need a quotation', 'Review requests', 'pharmacy-requests&attention=1'],
    [data.orders_needing_invoice, data.orders_needing_invoice === 1 ? 'order needs an invoice' : 'orders need an invoice', 'Open orders', 'pharmacy-orders&status=needs_invoice'],
    [data.awaiting_ohc_receipt, data.awaiting_ohc_receipt === 1 ? 'invoice is awaiting OHC receipt' : 'invoices are awaiting OHC receipt', 'Check deliveries', 'pharmacy-orders&status=awaiting_receipt'],
    [data.expiring_batches, 'stock batches expire within 30 days', 'Check batches', 'pharmacy-stock&expiry=expiring'],
    [data.expired_batches, 'expired stock batches must not be supplied', 'Check expired stock', 'pharmacy-stock&expiry=expired'],
  ].filter(([count]) => count > 0) : [];
  return <><PageTitle title="Overview" description="Your pharmacy’s work, in one place." /><Notice>{resource.error}</Notice>{resource.error && <Button onClick={reload}>Try again</Button>}{resource.loading && !data ? <p role="status">Loading your pharmacy…</p> : data && <><section className="surface-panel pharmacy-attention"><h2>Needs your attention</h2>{actions.length ? actions.map(([count, label, action, view]) => <div className="pharmacy-attention-row" key={label}><div><strong>{count}</strong><span>{label}</span></div><a className="button button-secondary" href={`?view=${view}`}>{action}</a></div>) : <p>Nothing needs attention right now. New OHC requests and stock alerts will appear here.</p>}</section><div className="pharmacy-summary-grid"><section className="surface-panel"><span>Items in your catalogue</span><strong>{data.catalogue_items}</strong><a href="?view=pharmacy-stock">View stock</a></section><section className="surface-panel"><span>Active vendors</span><strong>{data.active_vendors}</strong><a href="?view=pharmacy-vendors">View vendors</a></section></div><section className="surface-panel"><h2>Goods arriving from a vendor?</h2><p>Select the vendor and item, record its invoice and receive the stock.</p><a className="button button-primary" href="?view=pharmacy-purchases">Receive stock</a></section></>}</>;
}

export function ConnectedOHCs({ api }) {
  const resource = useResource(api, '/pharmacy/partners');
  return <><PageTitle title="Connected OHCs" description="Approved organisations your pharmacy can supply. Superadmin manages these connections." /><DataTable title="Your OHC customers" caption="Connected OHCs" rows={resource.data?.items || []} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} columns={[{ id: 'name', header: 'Organisation', cell: row => row.name }, { id: 'status', header: 'Connection', cell: () => <StatusBadge tone="success">Approved</StatusBadge> }, { id: 'action', header: 'Action', cell: row => <a className="button button-secondary" href={`?view=pharmacy-requests&search=${encodeURIComponent(row.name)}`}>View requests</a> }]} emptyTitle="No OHCs connected yet" emptyDescription="Ask Superadmin to connect an approved OHC. Its requests will then appear here." /></>;
}
