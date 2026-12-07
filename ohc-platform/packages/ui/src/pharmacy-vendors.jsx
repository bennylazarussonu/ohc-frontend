import { useState } from 'react';
import Decimal from 'decimal.js';
import { Button, Field, Notice, PageTitle, StatusBadge } from './components.jsx';
import { DataTable } from './components/ui/animate-table-motion';
import { RecordForm } from './components/ui/record-form.jsx';
import { PurchaseSummary } from './pharmacy-purchase-summary.jsx';
import { FormDialog } from './components/ui/form-dialog.jsx';
import { useResource } from './hooks.js';

const vendorFields = [{ name: 'name', label: 'Vendor name', maxLength: 160 }, { name: 'contact_name', label: 'Contact person', maxLength: 120, required: false }, { name: 'phone', label: 'Phone', type: 'tel', maxLength: 30, required: false }, { name: 'email', label: 'Email', type: 'email', maxLength: 160, required: false }, { name: 'address', label: 'Address', multiline: true, maxLength: 500, required: false }, { name: 'gstin', label: 'GSTIN', maxLength: 15, required: false }, { name: 'drug_licence', label: 'Drug licence', maxLength: 120, required: false }, { name: 'notes', label: 'Notes', multiline: true, maxLength: 1000, required: false }, { name: 'active', label: 'Vendor status', defaultValue: 'true', options: [{ value: 'true', label: 'Active â€” available for new receipts' }, { value: 'false', label: 'Inactive â€” retain history' }] }];

export function VendorPicker({ api, value, onChange }) {
  const [search, setSearch] = useState(''); const [selected, setSelected] = useState(null);
  const vendors = useResource(api, `/pharmacy/vendors?active=active&search=${encodeURIComponent(search)}`);
  const options = vendors.data?.items || [];
  const choose = event => { setSelected(options.find(vendor => vendor.id === event.target.value) || null); onChange?.(event); };
  const retained = selected && selected.id === value && !options.some(vendor => vendor.id === value);
  return <section className="form-dialog-section"><h3>Vendor</h3><Field label="Find vendor" type="search" placeholder="Search vendor name, phone or GSTIN" value={search} onChange={event => setSearch(event.target.value)} /><Field label="Vendor" name="vendor_id" required {...(value === undefined ? { defaultValue: '' } : { value, onChange: choose })}><option value="">Choose an active vendor</option>{retained && <option value={selected.id}>{selected.name} · {selected.number}</option>}{options.map(vendor => <option key={vendor.id} value={vendor.id}>{vendor.name} · {vendor.number}</option>)}</Field><Notice>{vendors.error}</Notice>{!vendors.loading && !vendors.error && !options.length && <p className="section-note">No active vendors match this search. Clear the search or add a vendor in the Vendors section.</p>}</section>;
}

function VendorReceipts({ api, vendor, onClose }) {
  const [page, setPage] = useState(1); const [selected, setSelected] = useState(null);
  const resource = useResource(api, `/pharmacy/purchases?vendor_id=${vendor.id}&page=${page}`);
  const legacy = useResource(api, `/pharmacy/batches?vendor_id=${vendor.id}&page=1&legacy_only=true`);
  return <section><PageTitle title={`${vendor.name} - purchase history`} description="Each invoice is one purchase. Saved vendor details and stock lines stay unchanged." action={<Button variant="secondary" onClick={onClose}>Close history</Button>} /><DataTable title="Vendor purchases" caption="Vendor purchase invoices" rows={resource.data?.items || []} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} pagination={{ page, total: resource.data?.total || 0, pageSize: 20, onPage: setPage }} columns={[{ id: 'number', header: 'Receipt', cell: row => row.number }, { id: 'invoice', header: 'Vendor invoice', cell: row => row.invoice_number }, { id: 'date', header: 'Invoice date', cell: row => row.invoice_date }, { id: 'items', header: 'Item / batch rows', cell: row => row.items.length }, { id: 'total', header: 'Value (INR)', cell: row => new Decimal(row.total).toFixed(2) }, { id: 'view', header: 'Action', cell: row => <Button variant="secondary" onClick={() => setSelected(row)}>View purchase</Button> }]} emptyTitle="No invoice purchases received" />
    {legacy.data?.total > 0 && <p className="section-note">{legacy.data.total} earlier single-item receipts remain in <a href="?view=pharmacy-stock">Stock</a>.</p>}
    {selected && <FormDialog title={selected.number} onClose={() => setSelected(null)} footer={close => <Button variant="secondary" onClick={close}>Close</Button>}><PurchaseSummary purchase={selected} /></FormDialog>}
  </section>;
}

export function PharmacyVendors({ api }) {
  const [search, setSearch] = useState(''); const [active, setActive] = useState('all'); const [page, setPage] = useState(1); const [editor, setEditor] = useState(null); const [history, setHistory] = useState(null);
  const resource = useResource(api, `/pharmacy/vendors?page=${page}&search=${encodeURIComponent(search)}&active=${active}`);
  return <><PageTitle title="Vendors" description="Your distributors and purchase sources. These are separate from the OHC partners you supply." action={<Button onClick={() => setEditor({})}>Add vendor</Button>} />
    <DataTable title="All vendors" caption="Pharmacy vendors" rows={resource.data?.items || []} rowKey={row => row.id} loading={resource.loading} error={resource.error} onRetry={resource.reload} pagination={{ page, total: resource.data?.total || 0, pageSize: 20, onPage: setPage }} toolbar={<div className="form-grid"><Field label="Find vendor" type="search" placeholder="Name, phone or GSTIN" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} /><Field label="Status" value={active} onChange={event => { setActive(event.target.value); setPage(1); }}><option value="all">All vendors</option><option value="active">Active</option><option value="inactive">Inactive</option></Field></div>} columns={[{ id: 'name', header: 'Vendor', cell: row => <><strong>{row.name}</strong><small className="cell-subtitle">{row.number}</small></> }, { id: 'contact', header: 'Contact', cell: row => <>{row.contact_name || 'â€”'}<small className="cell-subtitle">{row.phone || row.email || 'No contact supplied'}</small></> }, { id: 'gstin', header: 'GSTIN', cell: row => row.gstin || 'Not supplied' }, { id: 'status', header: 'Status', cell: row => <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</StatusBadge> }, { id: 'receipts', header: 'Receipts', cell: row => row.receipt_count }, { id: 'value', header: 'Stock purchases (INR)', cell: row => new Decimal(String(row.purchase_value || 0)).toFixed(2) }, { id: 'action', header: 'Action', cell: row => <div className="pharmacy-detail-actions"><Button variant="secondary" onClick={() => setEditor(row)}>Edit</Button><Button variant="ghost" onClick={() => setHistory(row)}>View receipts</Button></div> }]} emptyTitle="No vendors found" emptyDescription="Add your first purchase source, then select it whenever stock arrives." />
    {history && <VendorReceipts key={history.id} api={api} vendor={history} onClose={() => setHistory(null)} />}
    {editor && <RecordForm title={editor.id ? 'Edit vendor' : 'Add vendor'} description="Inactive vendors are hidden from new receipts. Existing purchase records stay unchanged." fields={vendorFields} initial={editor.id ? { ...editor, active: String(editor.active) } : {}} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); resource.reload(); }} onSave={values => { const data = { ...values, active: values.active === 'true' }; return editor.id ? api.patch(`/pharmacy/vendors/${editor.id}`, { ...data, version: editor.version }) : api.post('/pharmacy/vendors', data); }} />}
  </>;
}
