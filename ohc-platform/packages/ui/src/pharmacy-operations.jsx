import { useEffect, useState } from 'react';

import Decimal from 'decimal.js';

import { Button, Field, Notice, PageTitle, StatusBadge } from './components.jsx';

import { DataTable } from './components/ui/animate-table-motion';

import { AppPage, ActionGroup, Button as OHCButton, CellMeta, DataTable as OHCDataTable, FilterBar, PageHeader, SelectField, StatusBadge as OHCStatusBadge, TextField } from './components/ui/ohc';

import { FormDialog } from './components/ui/form-dialog.jsx';

import { useResource } from './hooks.js';

import { RecordForm } from './components/ui/record-form.jsx';

import { PurchaseDialog, PurchasesPage } from './pharmacy-purchases.jsx';
import { productFields } from './pharmacy-product-fields.js';



const cash = (value, places = 2) => `₹${new Decimal(String(value || 0)).toFixed(places)}`;



export function BillingDetails({ api, session }) {

  const resource = useResource(api, '/pharmacy/business-profile'); const [editing, setEditing] = useState(false);

  const commercial = session.organisation.pharmacy_mode === 'commercial'; const data = resource.data;

  const fields = [{ name: 'legal_name', label: 'Legal business name', maxLength: 160 }, { name: 'address', label: 'Billing address', multiline: true, maxLength: 500 }, { name: 'state_code', label: 'State code', pattern: '(0[1-9]|[12][0-9]|3[0-8])', hint: 'Two-digit GST state code, e.g. 24 for Gujarat.' }, { name: 'gstin', label: 'GSTIN', required: commercial, maxLength: 15 }, ...(commercial ? [{ name: 'drug_licence', label: 'Drug sale licence number', maxLength: 120 }, { name: 'signatory', label: 'Authorised signatory', maxLength: 120 }, { name: 'einvoice', label: 'E-invoice requirement', defaultValue: 'unknown', options: [{ value: 'unknown', label: 'Not confirmed yet' }, { value: 'required', label: 'Required — use your billing system' }, { value: 'not_required', label: 'Not required for this business' }] }] : [])];

  return <><PageTitle title="Billing details" description="Save your business details once to reuse them on invoices." action={session.user.role === 'ADMIN' && <Button disabled={resource.loading || !!resource.error} onClick={() => setEditing(true)}>{data ? 'Edit details' : 'Set up billing'}</Button>} /><Notice>{resource.error}</Notice>

    <section className="surface-panel">{resource.loading ? <p role="status">Loading billing details…</p> : data ? <><h2>{data.legal_name}</h2><p>{data.address}</p><p>State {data.state_code} · {data.gstin || 'No GSTIN supplied'}</p>{commercial && <><p>Drug licence: {data.drug_licence || 'Not supplied'}</p><StatusBadge tone={data.einvoice === 'not_required' ? 'success' : 'warning'}>{data.einvoice === 'not_required' ? 'E-invoice not required' : 'E-invoice requirement needs attention'}</StatusBadge></>}</> : <p>An Administrator must complete billing details before invoicing.</p>}</section>

    {editing && <RecordForm title="Billing details" fields={fields} initial={data || { legal_name: session.organisation.name }} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); resource.reload(); }} onSave={values => api.patch('/pharmacy/business-profile', { ...values, version: data?.version || 0 })}><p className="section-note">Creating e-invoices is not available here. If your business needs an IRN, use your billing system and upload its original invoice. Confirm the requirement with your accounts team.</p></RecordForm>}

  </>;

}



export function PurchasingMaster({ api }) {

  const [search, setSearch] = useState(''); const [kind, setKind] = useState('all'); const [adding, setAdding] = useState(false); const [editing, setEditing] = useState(null);

  const resource = useResource(api, `/pharmacy/catalogue?search=${encodeURIComponent(search)}&kind=${kind}`);

  return <><PageTitle title="Item master" description="Medicines use the same medicine list as prescriptions. Manage devices and consumables here." action={<Button onClick={() => setAdding(true)}>Add device or consumable</Button>} />

    <DataTable rowKey={row => row.id} title="Items and purchasing defaults" caption="Pharmacy item master" toolbar={<div className="form-grid"><Field label="Find item" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search catalogue" /><Field label="Item type" value={kind} onChange={event => setKind(event.target.value)}><option value="all">All items</option><option value="medicine">Medicines</option><option value="consumable">Medical consumables</option><option value="device">Medical devices</option></Field></div>} columns={[{ id: 'name', header: 'Item', cell: row => <>{row.name}<small className="cell-subtitle">{row.kind || 'medicine'}</small></> }, { id: 'unit', header: 'Quantity unit', cell: row => row.defaults?.unit || 'Not set' }, { id: 'usual', header: 'Usual quantity', cell: row => row.defaults?.usual_quantity || '—' }, { id: 'pack', header: 'Units per pack', cell: row => row.defaults?.pack_size || '—' }, { id: 'action', header: 'Action', cell: row => !row.kind || row.kind === 'medicine' ? <Button variant="secondary" onClick={() => setEditing(row)}>{row.defaults ? 'Edit defaults' : 'Set defaults'}</Button> : <span className="section-note">Ready for indents</span> }]} rows={resource.data?.items || []} loading={resource.loading} error={resource.error} emptyTitle="No matching items" emptyDescription="Add medicines through Medicines. Use Add device or consumable for other supplies." />

    {adding && <RecordForm title="Add device or consumable" fields={[{ name: 'kind', label: 'Item type', options: [{ value: 'consumable', label: 'Medical consumable' }, { value: 'device', label: 'Medical device' }] }, { name: 'name', label: 'Item name / specification', maxLength: 300 }, { name: 'brand', label: 'Brand', required: false, maxLength: 200 }, { name: 'unit', label: 'Quantity unit', maxLength: 30, hint: 'For example pieces, boxes or pairs. Use this same unit for orders and stock.' }, { name: 'usual_quantity', label: 'Usual order quantity', type: 'number', min: 1, max: 1000000, step: 1, defaultValue: 1 }]} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); resource.reload(); }} onSave={values => api.post('/pharmacy/supplies', values)} />}

    {editing && <RecordForm title="Purchasing defaults" description={editing.name} initial={editing.defaults || { unit: 'tablets', usual_quantity: 1, pack_size: 1 }} fields={[{ name: 'unit', label: 'Quantity unit', maxLength: 30, hint: 'Use the same unit for indents and stock. Existing stock quantities are never converted.' }, { name: 'usual_quantity', label: 'Usual order quantity', type: 'number', min: 1, max: 1000000, step: 1 }, { name: 'pack_size', label: 'Units per purchasing pack', type: 'number', min: 1, max: 100000, step: 1 }]} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); resource.reload(); }} onSave={values => api.patch(`/pharmacy/catalogue/${editing.id}/defaults`, { ...values, version: editing.defaults?.version || 0 })} />}

  </>;

}







export function StockReceiptDialog({ api, product, onClose, onSaved }) {
  return <PurchaseDialog api={api} initialProduct={product} onClose={onClose} onSaved={onSaved} />;
}

export function CommercialStock({ api, purchases = false }) {
  return purchases ? <PurchasesPage api={api} /> : <StockBatches api={api} />;
}

function StockBatches({ api }) {

  const [search, setSearch] = useState(''); const [kind, setKind] = useState('all'); const [expiry, setExpiry] = useState(() => new URLSearchParams(location.search).get('expiry') || 'all'); const [editor, setEditor] = useState(null); const [page, setPage] = useState(1);

  const batches = useResource(api, `/pharmacy/batches?page=${page}&search=${encodeURIComponent(search)}&kind=${kind}&expiry=${expiry}`);
  const reloadBatches = batches.reload;

  const done = () => { setEditor(null); reloadBatches(); };

  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== 'hidden') reloadBatches(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [reloadBatches]);


  return <AppPage><PageHeader title="Stock" description="Find your medicines, consumables, devices and stock batches." actions={<ActionGroup><OHCButton variant="secondary" disabled={batches.loading} onClick={reloadBatches}>Refresh stock</OHCButton><OHCButton variant="secondary" onClick={() => setEditor({ type: 'product' })}>Add item</OHCButton><OHCButton onClick={() => setEditor({ type: 'choose' })}>Receive stock</OHCButton></ActionGroup>} />

    <OHCDataTable rowKey={row => row.id} title="Stock batches" toolbar={<FilterBar density="compact"><TextField label="Find item or batch" type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /><SelectField label="Item type" value={kind} onChange={event => { setKind(event.target.value); setPage(1); }}><option value="all">All items</option><option value="medicine">Medicines</option><option value="consumable">Medical consumables</option><option value="device">Medical devices</option></SelectField><SelectField label="Expiry" value={expiry} onChange={event => { setExpiry(event.target.value); setPage(1); }}><option value="all">All batches</option><option value="expiring">Expiring within 30 days</option><option value="expired">Expired stock</option></SelectField></FilterBar>} caption="Commercial pharmacy batches" columns={[{ id: 'medicine', header: 'Item', cell: row => <>{row.product.name}<CellMeta>{({ medicine: 'Medicine', consumable: 'Medical consumable', device: 'Medical device' })[row.product.kind || 'medicine']}</CellMeta></> }, { id: 'batch', header: 'Batch / lot', cell: row => row.manufacturer_batch || 'Not applicable' }, { id: 'expiry', header: 'Expiry', cell: row => <>{row.expiry_date || 'Not applicable'}{row.expired && <OHCStatusBadge tone="warning">Expired</OHCStatusBadge>}</> }, { id: 'quantity', header: 'Available', cell: row => <><strong>{`${row.expired ? 0 : row.remaining} ${row.product.unit}`}</strong><CellMeta>Received {row.quantity} {row.product.unit}</CellMeta>{row.expired && <CellMeta>On hand: {row.remaining} {row.product.unit} · Not usable</CellMeta>}</> }, { id: 'vendor', header: 'Vendor / invoice', cell: row => <>{row.vendor}<CellMeta>{row.vendor_invoice}</CellMeta></> }, { id: 'cost', header: 'Unit purchase cost', cell: row => cash(row.unit_cost, 4) }, { id: 'mrp', header: 'Pack MRP', cell: row => <>{row.mrp === null ? 'Not applicable' : cash(row.mrp)}{row.mrp !== null && <CellMeta>For {row.pack_size} {row.product.unit}</CellMeta>}</> }]} rows={batches.data?.items || []} loading={batches.loading} error={batches.error} onRetry={reloadBatches} pagination={{ page, total: batches.data?.total || 0, pageSize: 20, onPage: setPage }} emptyTitle="No batches received" emptyDescription="Receive a vendor invoice to add medicines, consumables or devices." />

    {editor?.type === 'choose' && <PurchaseDialog api={api} onClose={() => setEditor(null)} onSaved={done} />}
    {editor?.type === 'product' && <RecordForm title="Add stock item" fields={productFields} onClose={() => setEditor(null)} onSaved={product => { setEditor({ type: 'receipt', product }); }} onSave={values => api.post('/pharmacy/products', values)} />}

    {editor?.type === 'receipt' && <StockReceiptDialog api={api} product={editor.product} onClose={() => setEditor(null)} onSaved={done} />}

  </AppPage>;

}



export function InvoiceContents({ invoice }) {

  return <article className="pharmacy-invoice"><header><h2>{invoice.number ? 'Tax invoice' : 'Invoice preview'}</h2><p>{invoice.number || 'Draft — not issued'} · {invoice.invoice_date || 'Date assigned on issue'}</p><p>Order {invoice.order_code}</p></header><div className="form-grid">{[['Supplier', invoice.seller], ['Bill to', invoice.buyer]].map(([label, party]) => <section key={label}><h3>{label}</h3><strong>{party.legal_name}</strong><p>{party.address}</p><p>State {party.state_code} · GSTIN {party.gstin || 'Unregistered'}</p>{label === 'Supplier' && <p>Drug licence: {party.drug_licence}</p>}</section>)}</div><p>Place of supply: {invoice.place_of_supply} · Reverse charge: No</p>

    <div className="table-scroll"><table><thead><tr>{['Item / manufacturer', 'Batch / expiry', 'Qty / unit', 'Pack MRP', 'Rate', 'Taxable', 'GST %', 'CGST', 'SGST', 'IGST'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{invoice.lines.map((line, index) => <tr key={index}><td>{line.name}{line.brand && ` · ${line.brand}`}<small className="cell-subtitle">{line.product.manufacturer} · HSN {line.product.hsn}</small></td><td>{line.manufacturer_batch || 'Not applicable'}<small className="cell-subtitle">{line.expiry_date || 'No expiry'}</small></td><td>{line.quantity} {line.unit}<small className="cell-subtitle">{line.product.uqc}</small></td><td>{line.mrp === null ? 'Not applicable' : cash(line.mrp)}<small className="cell-subtitle">For {line.pack_size} {line.unit}</small></td><td>{cash(line.unit_price, 4)}</td><td>{cash(line.net)}</td><td>{line.tax_percent}%</td><td>{cash(line.cgst)}</td><td>{cash(line.sgst)}</td><td>{cash(line.igst)}</td></tr>)}</tbody></table></div><p className="table-hint">Scroll horizontally to see all invoice columns.</p>

    <p>Goods: {cash(invoice.net)} · GST: {cash(invoice.tax)}</p><p>Delivery (tax included): {cash(invoice.delivery_charge)} · freight GST {invoice.freight.tax_percent}% — CGST {cash(invoice.freight.cgst)}, SGST {cash(invoice.freight.sgst)}, IGST {cash(invoice.freight.igst)}</p><p>Rounding adjustment: {cash(invoice.round_off)}</p><h3>Total {cash(invoice.total)}</h3><p>Authorised signatory: {invoice.seller.signatory}</p><p>Signature: ____________________</p>{invoice.received_at && <p>Received by OHC on {new Date(invoice.received_at).toLocaleDateString()}</p>}</article>;

}



export function InvoiceDialog({ api, order, internal, onClose, onSaved }) {

  const [invoice, setInvoice] = useState(order.invoice); const [preview, setPreview] = useState(null); const [freight, setFreight] = useState('0'); const [key] = useState(() => crypto.randomUUID()); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);

  const payload = { request_key: key, order_id: order.id, freight_tax_percent: freight };

  const run = async callback => { if (busy) return; setBusy(true); setError(''); try { await callback(); } catch (failure) { setError(failure.message); setPreview(null); } finally { setBusy(false); } };

  return <FormDialog title={invoice ? invoice.number : 'Prepare invoice'} description={`${order.code} · ${order.buyer_name}`} busy={busy} onClose={onClose} footer={close => <><span className="pharmacy-confirm-total">Total {cash((invoice || preview || order).total)}</span><Button variant="secondary" disabled={busy} onClick={() => { close(); onSaved(); }}>Close</Button>{invoice ? <>{internal && !invoice.received_at && <Button disabled={busy} onClick={() => run(async () => { setInvoice(await api.post(`/pharmacy/invoices/${invoice.id}/receive`, {})); onSaved(); })}>Confirm stock received</Button>}<Button variant="secondary" onClick={() => window.print()}>Print invoice</Button></> : preview ? <Button disabled={busy || !!preview.issues.length} onClick={() => run(async () => { setInvoice(await api.post('/pharmacy/invoices', { ...payload, preview_token: preview.preview_token })); onSaved(); })}>Issue invoice</Button> : <Button disabled={busy} onClick={() => run(async () => setPreview(await api.post('/pharmacy/invoices/preview', payload)))}>Prepare from stock</Button>}</>}>

    {!invoice && <><p className="section-note">The complete confirmed order will be invoiced. Expiring stock is selected first; non-expiring stock follows in receipt order. Review before issuing; issued invoices cannot be edited.</p>{Number(order.delivery_charge) > 0 && <Field label="Freight GST rate (%)" type="number" min="0" max="100" step="0.01" value={freight} onChange={event => { setFreight(event.target.value); setPreview(null); }} hint="Use the applicable freight tax treatment confirmed by your accounts team. The agreed tax-inclusive delivery total stays the same." />}{preview?.issues.map(issue => <Notice key={issue}>{issue}</Notice>)}</>}

    {(invoice || preview) && <InvoiceContents invoice={invoice || preview} />}<Notice>{error}</Notice>{internal && invoice && !invoice.received_at && <p className="section-note">Confirm only when all listed quantities and batches have physically arrived and match the invoice. This adds stock to your OHC once.</p>}

  </FormDialog>;

}



export function PharmacyOrders({ api, internal }) {

  const [page, setPage] = useState(1); const [status, setStatus] = useState(() => new URLSearchParams(location.search).get('status') || 'all'); const [editor, setEditor] = useState(null); const resource = useResource(api, `/pharmacy/orders?page=${page}&status=${status}`);

  return <><PageTitle title={internal ? 'Orders and receipts' : 'Orders and invoices'} description={internal ? 'Review supplier invoices and confirm stock when it arrives.' : 'Prepare invoices from confirmed OHC orders using your batch stock.'} />

    <DataTable rowKey={row => row.id} title="Confirmed orders" toolbar={!internal && <Field label="Order status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">All orders</option><option value="needs_invoice">Needs invoice</option><option value="awaiting_receipt">Awaiting OHC receipt</option></Field>} caption="Pharmacy orders" rows={resource.data?.items || []} loading={resource.loading} error={resource.error} pagination={{ page, total: resource.data?.total || 0, pageSize: 20, onPage: setPage }} columns={[{ id: 'code', header: 'Order', cell: row => row.code }, { id: 'party', header: internal ? 'Pharmacy' : 'OHC', cell: row => internal ? row.supplier_name : row.buyer_name }, { id: 'total', header: 'Total', cell: row => cash(row.total) }, { id: 'status', header: 'Status', cell: row => <StatusBadge tone={row.invoice?.received_at ? 'success' : 'neutral'}>{row.invoice?.received_at ? 'Received' : row.invoice ? 'Invoiced · awaiting receipt' : 'Awaiting invoice'}</StatusBadge> }, { id: 'action', header: 'Action', cell: row => <Button variant="secondary" disabled={internal && !row.invoice} onClick={() => setEditor({ type: 'invoice', order: row })}>{row.invoice ? 'View invoice' : internal ? 'Awaiting supplier' : 'Prepare invoice'}</Button> }, ...(!internal ? [{ id: 'stock', header: 'Stock setup', cell: row => <details><summary>Add requested item</summary>{row.lines.map(line => <Button key={line.id} variant="secondary" onClick={() => setEditor({ type: 'product', line })}>{line.name}</Button>)}</details> }] : [])]} emptyTitle="No confirmed orders" />

    {editor?.type === 'invoice' && <InvoiceDialog api={api} order={editor.order} internal={internal} onClose={() => setEditor(null)} onSaved={resource.reload} />}

    {editor?.type === 'product' && <RecordForm title="Add requested item" description="Item type, name, brand and unit are copied from the confirmed order. Confirm the manufacturer and tax codes." fields={productFields} initial={editor.line} onClose={() => setEditor(null)} onSaved={product => setEditor({ type: 'receipt', product })} onSave={values => api.post('/pharmacy/products', values)} />}

    {editor?.type === 'receipt' && <StockReceiptDialog api={api} product={editor.product} onClose={() => setEditor(null)} onSaved={() => setEditor(null)} />}

  </>;

}



export function SupplyStock({ api }) {

  const [page, setPage] = useState(1); const resource = useResource(api, `/pharmacy/supplies/stock?page=${page}`);

  return <><PageTitle title="Supply stock" description="Devices and consumables received against supplier invoices. These items never enter prescription stock." /><DataTable title="Received supplies" caption="OHC supply stock" rowKey={row => row.id} rows={resource.data?.items || []} loading={resource.loading} error={resource.error} onRetry={resource.reload} pagination={{ page, total: resource.data?.total || 0, pageSize: 20, onPage: setPage }} columns={[{ id: 'name', header: 'Item', cell: row => <>{row.name}<small className="cell-subtitle">{row.kind}</small></> }, { id: 'quantity', header: 'Stock', cell: row => `${row.remaining} ${row.unit}` }, { id: 'batch', header: 'Batch / lot', cell: row => row.manufacturer_batch || 'Not applicable' }, { id: 'expiry', header: 'Expiry', cell: row => <>{row.expiry_date || 'Not applicable'}{row.expired && <StatusBadge tone="warning">Expired — do not use</StatusBadge>}</> }, { id: 'vendor', header: 'Supplied by', cell: row => row.supplier_name }]} emptyTitle="No supplies received" emptyDescription="Confirm a matching delivery in Orders and receipts to add its devices and consumables here." /></>;

}

