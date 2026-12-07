import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardCheck, FileText, PackageCheck, RefreshCw, Search } from 'lucide-react';
import { Button, Field, Loading, Notice, StatusBadge, dateTime } from '../components.jsx';
import { useResource } from '../hooks.js';
import { GoodsReceiptDialog, GoodsReceiptSummary } from '../pharmacy-goods-receipt.jsx';
import { SupplierInvoiceDialog } from '../pharmacy-supplier-invoice.jsx';
import { OrderPrintButton } from '../procurement-print.jsx';
import { dispensaryHref } from './navigation.js';
import './deliveries.css';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value));

const filters = [['open', 'Pending deliveries'], ['partial', 'Part received'], ['ready', 'Ready to receive'],
  ['verification', 'Invoices to check'], ['waiting', 'Waiting for invoice'], ['correction', 'Invoice corrections'],
  ['attention', 'Needs review'], ['completed', 'Completed'], ['all', 'All orders']];
const actionLabel = row => row.action === 'receive' ? row.stage === 'partial' ? 'Receive remaining items' : 'Receive delivery'
  : row.action === 'verify' ? 'Check invoice' : 'View delivery';
const tone = stage => stage === 'completed' ? 'success' : ['partial', 'correction', 'attention'].includes(stage) ? 'warning' : 'neutral';

function OrderBalance({ row }) {
  return <div className="delivery-line-balances" aria-label="Ordered, received and remaining quantities">
    <div className="delivery-balance-head" aria-hidden="true"><span>Item</span><span>Ordered</span><span>Received</span><span>Remaining</span></div>
    {row.progress.lines.map(line => <div className="delivery-balance-line" key={line.item_id}>
      <strong>{line.name}<small>{line.unit}</small></strong>
      <span><small>Ordered</small>{line.ordered_quantity}</span><span><small>Received</small>{line.received_quantity}</span>
      <span><small>Remaining</small><b>{line.pending_quantity}</b></span>
    </div>)}
  </div>;
}

function DeliveryDetail({ api, id, onBack, onChanged }) {
  const resource = useResource(api, `/pharmacy/deliveries/${id}`);
  const [editor, setEditor] = useState(null), [notice, setNotice] = useState('');
  const row = resource.data;
  const reload = message => { setEditor(null); setNotice(message); resource.reload(); onChanged(); };
  if (resource.loading) return <Loading />;
  if (resource.error) return <section className="delivery-detail"><Button variant="ghost" onClick={onBack}><ArrowLeft size={16} />Back to deliveries</Button><Notice>{resource.error}</Notice><Button onClick={resource.reload}>Try again</Button></section>;
  const order = row.order, invoice = order.supplier_invoice;
  return <section className="delivery-detail" aria-label={`Delivery ${order.code}`}>
    <header className="delivery-detail-heading"><Button variant="ghost" onClick={onBack}><ArrowLeft size={16} />Back to deliveries</Button><Button variant="secondary" onClick={resource.reload}><RefreshCw size={15} />Refresh delivery</Button></header>
    {notice && <div className="delivery-saved" role="status"><CheckCircle2 size={18} /><div><strong>{notice}</strong><span>{row.progress.complete ? 'All ordered items have been received.' : `${row.pending_item_count} item${row.pending_item_count === 1 ? '' : 's'} still have a remaining balance.`}</span></div></div>}
    <div className="delivery-summary"><div><h2>{order.code}</h2><p>{order.supplier_name}</p><span>Ordered {dateTime(order.confirmed_at)}</span></div>
      <div><StatusBadge tone={tone(row.stage)}>{row.label}</StatusBadge><strong>{money(order.total)}</strong><span>{invoice ? `Invoice ${invoice.invoice_number}` : 'Invoice not uploaded'}</span></div></div>
    <div className="delivery-next-action"><div><strong>{row.waiting_on}</strong>{row.problem && <p role="alert">{row.problem}</p>}</div><div>
      {row.action === 'receive' && <Button permission="stock:receive" onClick={() => setEditor('receipt')}><PackageCheck size={16} />{actionLabel(row)}</Button>}
      {invoice && <Button variant={row.action === 'verify' ? 'primary' : 'secondary'} onClick={() => setEditor('invoice')}><FileText size={16} />{row.access.verify_invoice && ['uploaded', 'verified'].includes(invoice.status) ? 'Check invoice' : 'View invoice'}</Button>}
      <OrderPrintButton order={order} />
    </div></div>
    <OrderBalance row={row} />
    {invoice && <GoodsReceiptSummary order={order} showBalances={false} />}
    <a className="delivery-source-link" href={dispensaryHref({ section: 'orders', indentId: row.indent_id, tab: 'orders' })}>View {row.indent_code || 'source indent'} and approval <ArrowRight size={14} /></a>
    {editor === 'invoice' && <SupplierInvoiceDialog api={api} order={order} internal readOnly={!row.access.verify_invoice} onClose={() => setEditor(null)} onSaved={() => reload('Invoice updated.')} onReceive={row.action === 'receive' ? () => setEditor('receipt') : undefined} />}
    {editor === 'receipt' && <GoodsReceiptDialog api={api} order={order} onClose={() => setEditor(null)} onSaved={() => reload('Delivery saved. Stock updated.')} />}
  </section>;
}

export function DeliveryDesk({ api, active = true }) {
  const [stage, setStage] = useState('open'), [search, setSearch] = useState(''), [query, setQuery] = useState('');
  const [page, setPage] = useState(1), [selected, setSelected] = useState(null);
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  const resource = useResource(api, `/pharmacy/deliveries?${new URLSearchParams({ stage, search: query, page })}`);
  const { reload } = resource;
  useEffect(() => { if (active) reload(); }, [active, reload]);
  // Lock immediately while typing, including the debounce before a request starts.
  // useResource also keeps older responses from replacing the current request.
  const actionsReady = active && search.trim() === query && !resource.loading && !resource.error && !!resource.data;
  const counts = resource.data?.counts || {}, total = resource.data?.total || 0;
  if (!resource.loading && !resource.error && page > 1 && (page-1)*20 >= total) setPage(Math.max(1, Math.ceil(total/20)));
  const openCount = Object.entries(counts).reduce((sum, [key, count]) => sum + (key === 'completed' ? 0 : count), 0);
  return <div className="delivery-desk">
    <div hidden={!!selected}>
      <div className="delivery-toolbar"><Field label="Find an order, pharmacy, invoice or item" type="search" maxLength={120} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Order, pharmacy, invoice or item" /><Button variant="secondary" onClick={reload}><RefreshCw size={15} />Refresh deliveries</Button></div>
      <nav className="delivery-filters" aria-label="Delivery status">{filters.map(([key, label]) => <button type="button" key={key} aria-pressed={stage === key} onClick={() => { setStage(key); setPage(1); }}>{label}<span>{key === 'open' ? openCount : key === 'all' ? Object.values(counts).reduce((sum, x) => sum + x, 0) : counts[key] || 0}</span></button>)}</nav>
      <p className="delivery-queue-note">{stage === 'completed' ? 'Completed purchase orders · oldest first.' : 'Across all order dates · oldest first. Open an order to see quantities and delivery history.'}</p>
      {resource.data && !actionsReady && !resource.error && <p className="delivery-queue-note" role="status">Updating results…</p>}
      {resource.loading && !resource.data ? <Loading /> : resource.error ? <Notice>{resource.error}</Notice> : <>
        <div className="delivery-orders" aria-label="Purchase order deliveries" aria-busy={!actionsReady}>{resource.data.items.map(row => <article key={row.order.id} className="delivery-order">
          <div className="delivery-order-title"><strong>{row.order.code}</strong><span>{row.order.supplier_name}</span><small>Ordered {dateTime(row.order.confirmed_at)}</small></div>
          <div className="delivery-order-state"><StatusBadge tone={tone(row.stage)}>{row.label}</StatusBadge><span>{row.progress.complete ? 'Nothing remaining' : `${row.pending_item_count} of ${row.progress.lines.length} items remaining`}</span><small>{row.invoice_number ? `Invoice ${row.invoice_number}` : 'Invoice not uploaded'}</small></div>
          <div className="delivery-order-action"><strong>{money(row.order.total)}</strong><Button variant={row.action === 'view' ? 'secondary' : 'primary'} disabled={!actionsReady} onClick={() => { if (actionsReady) setSelected(row.order.id); }}>{row.action === 'receive' ? <PackageCheck size={16} /> : row.action === 'verify' ? <ClipboardCheck size={16} /> : <Search size={15} />}{actionLabel(row)}</Button><small>{row.waiting_on}</small></div>
        </article>)}</div>
        {!total && actionsReady && <div className="delivery-empty"><PackageCheck size={24} /><strong>{query ? 'No matching orders' : stage === 'open' ? 'No pending deliveries' : 'No orders in this stage'}</strong><p>{query ? 'Try an order number, pharmacy or item name.' : 'Confirmed purchase orders appear here. Use Indents to prepare and approve a new order.'}</p></div>}
        {total > 0 && <footer className="delivery-pagination"><span>{(page-1)*20+1}–{Math.min(page*20,total)} of {total} orders</span><div><Button variant="secondary" disabled={!actionsReady || page === 1} onClick={() => setPage(page-1)}>Previous</Button><Button variant="secondary" disabled={!actionsReady || page*20 >= total} onClick={() => setPage(page+1)}>Next</Button></div></footer>}
      </>}
    </div>
    {selected && <DeliveryDetail key={selected} api={api} id={selected} onBack={() => { setSelected(null); reload(); }} onChanged={reload} />}
  </div>;
}
